'use server';

import { z } from 'zod';
import { headers } from 'next/headers';
import { auth, getServerAuthTokens } from '@/auth';
import { apiClient, type ApiResponse } from '@/lib/api-client';
import {
  agentApplyLimiter,
  agentOtpLimiter,
  agentSignupLimiter,
  getClientIp,
  RATE_LIMIT_RESPONSE,
} from '@/lib/rate-limiter';
import { RegisterSchema } from '@/schemas/auth.schema';
import { normalizeArabicDigits, normalizePhoneE164 } from '@/lib/phone';
import { RECEIPT_MAX_BASE64_CHARS, validateReceiptDataUrl } from '@/lib/receipt-validation';
import {
  DEFAULT_TRAVEL_AGENT_CONFIG,
  DUPLICATE_PHONE_MSG_AR,
  type AgentBankAccount,
  type AgentCommissionsSummary,
  type TravelAgentApplyResult,
  type TravelAgentConfig,
  type TravelAgentMe,
} from '@/lib/travel-agents';

function isAuthFailure<T>(res: ApiResponse<T>): boolean {
  const code = res.error?.code || '';
  return code === 'unauthenticated' || code === 'HTTP_401';
}

async function callAgentApiWithRefresh<T>(
  fn: (idToken: string) => Promise<ApiResponse<T>>
): Promise<{ authenticated: boolean; res: ApiResponse<T> }> {
  const session = await auth();
  if (!session?.user) {
    return {
      authenticated: false,
      res: {
        success: false,
        error: { code: 'unauthenticated', message: 'يرجى تسجيل الدخول أولاً.' },
      },
    };
  }

  const serverTokens = await getServerAuthTokens();
  let idToken = serverTokens?.idToken || '';
  const refreshToken = serverTokens?.refreshToken || '';

  if (!idToken && refreshToken) {
    try {
      const ref = await apiClient.refreshFirebaseToken(refreshToken);
      if (ref.success && ref.data?.token) {
        idToken = ref.data.token;
      }
    } catch {
      // fall through
    }
  }

  if (!idToken) {
    return {
      authenticated: true,
      res: {
        success: false,
        error: { code: 'unauthenticated', message: 'انتهت الجلسة. يرجى تسجيل الدخول مجدداً.' },
      },
    };
  }

  const first = await fn(idToken);
  if (first.success) {
    return { authenticated: true, res: first };
  }

  if (isAuthFailure(first) && refreshToken) {
    try {
      const ref = await apiClient.refreshFirebaseToken(refreshToken);
      if (ref.success && ref.data?.token) {
        const retry = await fn(ref.data.token);
        return { authenticated: true, res: retry };
      }
    } catch {
      // fall through
    }
  }

  return { authenticated: true, res: first };
}

/**
 * Public safe Travel Agents config & Feature Flag (`GET /v1/agents/config`).
 * Always fails closed to `enabled: false` so regular user signup is never impacted.
 */
export async function getPublicTravelAgentsConfig(): Promise<TravelAgentConfig> {
  try {
    const res = await apiClient.getTravelAgentsConfig();
    if (res.success && res.data) {
      return {
        ...DEFAULT_TRAVEL_AGENT_CONFIG,
        ...res.data,
        enabled: res.data.enabled === true,
        officeLicenseTypes:
          Array.isArray(res.data.officeLicenseTypes) && res.data.officeLicenseTypes.length > 0
            ? res.data.officeLicenseTypes
            : DEFAULT_TRAVEL_AGENT_CONFIG.officeLicenseTypes,
        independentIdTypes:
          Array.isArray(res.data.independentIdTypes) && res.data.independentIdTypes.length > 0
            ? res.data.independentIdTypes
            : DEFAULT_TRAVEL_AGENT_CONFIG.independentIdTypes,
        payoutMethods:
          Array.isArray(res.data.payoutMethods) && res.data.payoutMethods.length > 0
            ? res.data.payoutMethods
            : DEFAULT_TRAVEL_AGENT_CONFIG.payoutMethods,
      };
    }
  } catch (err) {
    console.warn('[travel-agents] Failed to fetch public config:', err);
  }
  return DEFAULT_TRAVEL_AGENT_CONFIG;
}

/**
 * Registers the base account for Travel Agent onboarding ONLY after checking
 * feature flag + duplicate-phone uniqueness (`POST /v1/agents/check-phone`)
 * so no phantom account is created on a phone conflict.
 */
export async function registerTravelAgentBaseAccount(rawData: unknown) {
  // CRIT-07: Per-visitor-IP rate limit in Next.js BEFORE calling backend check-phone
  const reqHeaders = await headers();
  const visitorIp = getClientIp(reqHeaders);
  const signupGate = await agentSignupLimiter.limit(visitorIp);
  if (!signupGate.success) {
    return RATE_LIMIT_RESPONSE;
  }

  const parsed = RegisterSchema.safeParse(rawData);
  if (!parsed.success) {
    const fieldErrors = parsed.error.flatten().fieldErrors;
    const firstField = (Object.keys(fieldErrors) as Array<keyof typeof fieldErrors>)[0];
    const firstMsg = firstField ? fieldErrors[firstField]?.[0] : undefined;
    return {
      success: false as const,
      error: {
        code: 'VALIDATION_ERROR',
        message: firstMsg || 'بيانات غير صالحة',
        fieldErrors,
      },
    };
  }

  const { name, email, password, phone } = parsed.data;
  const phoneE164 = normalizePhoneE164(phone);
  if (!phoneE164) {
    return {
      success: false as const,
      error: {
        code: 'INVALID_PHONE',
        message: 'رقم الهاتف غير صالح — أدخله بالصيغة الدولية (مثال: +9677XXXXXXXX)',
      },
    };
  }

  try {
    const config = await getPublicTravelAgentsConfig();
    if (!config.enabled) {
      return {
        success: false as const,
        error: {
          code: 'FEATURE_DISABLED',
          message: 'خدمة تسجيل وكلاء السفر غير متاحة حالياً.',
        },
      };
    }

    // Preflight duplicate phone check before creating Auth/Firestore account
    // CRIT-07: Forward real visitor IP with server x-api-key so msari_web never shares 1 IP bucket.
    const phoneCheck = await apiClient.checkAgentPhone(phoneE164, undefined, visitorIp);
    if (!phoneCheck.success) {
      if (phoneCheck.error?.code === 'phone-already-registered') {
        return {
          success: false as const,
          error: {
            code: 'PHONE_ALREADY_REGISTERED',
            message: DUPLICATE_PHONE_MSG_AR,
          },
        };
      }
      return {
        success: false as const,
        error: {
          code: phoneCheck.error?.code || 'CHECK_PHONE_FAILED',
          message: phoneCheck.error?.message || 'تعذر التحقق من رقم الهاتف حالياً.',
        },
      };
    }

    const apiRes = await apiClient.registerUser({
      name,
      email,
      password,
      phone: phoneE164,
    });

    if (!apiRes.success) {
      if (apiRes.error?.code === 'DUPLICATE_EMAIL' || apiRes.error?.code === 'P2002') {
        return {
          success: false as const,
          error: {
            code: 'DUPLICATE_EMAIL',
            message: 'البريد الإلكتروني مستخدم بالفعل',
          },
        };
      }
      return {
        success: false as const,
        error: {
          code: apiRes.error?.code || 'SERVER_ERROR',
          message: apiRes.error?.message || 'حدث خطأ في الخادم، يرجى المحاولة لاحقاً',
        },
      };
    }

    return { success: true as const, phoneE164 };
  } catch (error) {
    console.error('[travel-agents] registerTravelAgentBaseAccount error:', error);
    return {
      success: false as const,
      error: {
        code: 'SERVER_ERROR',
        message: 'حدث خطأ في الاتصال بالخادم، يرجى المحاولة لاحقاً.',
      },
    };
  }
}

/**
 * Requests mandatory 6-digit WhatsApp OTP via `POST /v1/auth/whatsapp-otp/request`.
 */
export async function requestWhatsAppVerificationOtp(
  rawPhone: string,
  requireUnique = true
): Promise<
  | {
      success: true;
      data: { phoneNumber: string; cooldownSec: number; expiresAtMs?: number };
    }
  | {
      success: false;
      error: { code: string; message: string; retryAfterSec?: number };
    }
> {
  const session = await auth();
  const reqHeaders = await headers();
  const otpKey = session?.user?.id || getClientIp(reqHeaders);
  const otpGate = await agentOtpLimiter.limit(`req:${otpKey}`);
  if (!otpGate.success) {
    return RATE_LIMIT_RESPONSE;
  }

  const phoneE164 = normalizePhoneE164(rawPhone);
  if (!phoneE164) {
    return {
      success: false,
      error: {
        code: 'INVALID_PHONE',
        message: 'رقم الواتساب غير صالح — أدخله بالصيغة الدولية (مثال: +9677XXXXXXXX)',
      },
    };
  }

  try {
    const { res } = await callAgentApiWithRefresh((token) =>
      apiClient.requestWhatsAppOtp(token, phoneE164, requireUnique)
    );

    if (res.success && res.data) {
      return {
        success: true,
        data: {
          phoneNumber: res.data.phoneNumber || phoneE164,
          cooldownSec: typeof res.data.cooldownSec === 'number' ? res.data.cooldownSec : 60,
          expiresAtMs: res.data.expiresAtMs,
        },
      };
    }

    const code = res.error?.code || '';
    if (code === 'phone-already-registered') {
      return {
        success: false,
        error: { code: 'PHONE_ALREADY_REGISTERED', message: DUPLICATE_PHONE_MSG_AR },
      };
    }
    if (code === 'cooldown' || code === 'otp-cooldown') {
      const retryAfterSec = res.error?.retryAfterSec;
      return {
        success: false,
        error: {
          code: 'COOLDOWN',
          message: retryAfterSec
            ? `تم إرسال رمز عبر واتساب مسبقاً. يمكنك طلب رمز جديد بعد ${retryAfterSec} ثانية.`
            : 'تم إرسال رمز عبر واتساب مسبقاً. يرجى الانتظار قليلاً قبل إعادة الإرسال.',
          retryAfterSec,
        },
      };
    }
    if (code === 'limit' || code === 'otp-limit') {
      return {
        success: false,
        error: {
          code: 'DAILY_LIMIT',
          message: 'تجاوزت الحد المسموح لطلبات رمز واتساب. حاول لاحقاً.',
        },
      };
    }

    return {
      success: false,
      error: {
        code: code || 'WHATSAPP_SEND_FAILED',
        message: res.error?.message || 'تعذر إرسال رمز التحقق عبر واتساب. تحقق من الرقم وأعد المحاولة.',
      },
    };
  } catch (error) {
    console.error('[travel-agents] requestWhatsAppVerificationOtp error:', error);
    return {
      success: false,
      error: {
        code: 'SERVER_ERROR',
        message: 'حدث خطأ في الاتصال أثناء إرسال رمز واتساب.',
      },
    };
  }
}

/**
 * Verifies 6-digit WhatsApp OTP via `POST /v1/auth/whatsapp-otp/verify`.
 */
export async function verifyWhatsAppVerificationOtp(
  rawCode: string,
  rawPhone: string
): Promise<
  | { success: true; data: { verified: true; phoneNumber: string } }
  | { success: false; error: { code: string; message: string } }
> {
  const session = await auth();
  const reqHeaders = await headers();
  const otpKey = session?.user?.id || getClientIp(reqHeaders);
  const otpGate = await agentOtpLimiter.limit(`ver:${otpKey}`);
  if (!otpGate.success) {
    return RATE_LIMIT_RESPONSE;
  }

  const code = normalizeArabicDigits(String(rawCode || '')).replace(/\s+/g, '').trim();
  if (!/^\d{6}$/.test(code)) {
    return {
      success: false,
      error: { code: 'INVALID_CODE', message: 'يرجى إدخال رمز واتساب المكوّن من 6 أرقام.' },
    };
  }

  const phoneE164 = normalizePhoneE164(rawPhone);
  if (!phoneE164) {
    return {
      success: false,
      error: { code: 'INVALID_PHONE', message: 'رقم الواتساب غير صالح.' },
    };
  }

  try {
    const { res } = await callAgentApiWithRefresh((token) =>
      apiClient.verifyWhatsAppOtp(token, phoneE164, code)
    );

    if (res.success && res.data?.verified) {
      return {
        success: true,
        data: { verified: true, phoneNumber: res.data.phoneNumber || phoneE164 },
      };
    }

    const errCode = res.error?.code || '';
    if (errCode === 'invalid-verification-code') {
      return {
        success: false,
        error: { code: 'INVALID_CODE', message: 'رمز واتساب غير صحيح — تحقق وأعد المحاولة.' },
      };
    }
    if (errCode === 'otp-expired') {
      return {
        success: false,
        error: { code: 'OTP_EXPIRED', message: 'انتهت صلاحية رمز التحقق — اطلب رمزاً جديداً.' },
      };
    }

    return {
      success: false,
      error: {
        code: errCode || 'VERIFY_FAILED',
        message: res.error?.message || 'تعذر التحقق من رمز واتساب حالياً.',
      },
    };
  } catch (error) {
    console.error('[travel-agents] verifyWhatsAppVerificationOtp error:', error);
    return {
      success: false,
      error: { code: 'SERVER_ERROR', message: 'حدث خطأ في الاتصال بالخادم.' },
    };
  }
}

const AgentDraftSchema = z
  .object({
    officeName: z.string().min(2, 'اسم مكتب السفر والسياحة مطلوب').max(120).trim(),
    fullName: z.string().min(2, 'الاسم الكامل مطلوب').max(120).trim(),
    city: z.string().min(2, 'المدينة مطلوبة').max(80).trim(),
    address: z.string().min(2, 'العنوان مطلوب').max(160).trim(),
    termsVersion: z.string().max(32).optional().default('1.0.0'),
  })
  .strict();

/**
 * Saves initial Travel Agency signup details (`POST /v1/agents/draft`) after
 * WhatsApp OTP verification without creating an admin review queue entry yet.
 */
export async function saveTravelAgentDraft(rawData: unknown): Promise<
  | { success: true; data: { status: string; messageAr?: string } }
  | { success: false; error: { code: string; message: string } }
> {
  const parsed = AgentDraftSchema.safeParse(rawData);
  if (!parsed.success) {
    const errs = parsed.error.flatten().fieldErrors;
    const firstKey = (Object.keys(errs) as Array<keyof typeof errs>)[0];
    const firstMsg = firstKey ? errs[firstKey]?.[0] : undefined;
    return {
      success: false,
      error: { code: 'VALIDATION_ERROR', message: firstMsg || 'يرجى استكمال بيانات المكتب المطلوبة.' },
    };
  }

  try {
    const { res } = await callAgentApiWithRefresh((token) =>
      apiClient.registerAgentDraft(token, parsed.data)
    );
    if (res.success && res.data) {
      return {
        success: true,
        data: { status: res.data.status || 'draft', messageAr: res.data.messageAr },
      };
    }
    return {
      success: false,
      error: {
        code: res.error?.code || 'DRAFT_FAILED',
        message: res.error?.message || 'تعذر حفظ بيانات مكتب السفر حالياً.',
      },
    };
  } catch (error) {
    console.error('[travel-agents] saveTravelAgentDraft error:', error);
    return {
      success: false,
      error: { code: 'SERVER_ERROR', message: 'حدث خطأ في الاتصال بالخادم.' },
    };
  }
}

const AgentBankAccountSchema = z
  .object({
    otpCode: z.string().min(6, 'رمز التحقق مطلوب').max(10).trim(),
    methodCode: z.string().min(2, 'يرجى اختيار البنك أو وسيلة الاستلام').max(40).trim(),
    accountNumber: z.string().min(4, 'رقم الحساب البنكي غير صحيح').max(80).trim(),
    beneficiaryName: z.string().max(120).trim().optional().default(''),
    methodLabelCustom: z.string().max(80).trim().optional().default(''),
  })
  .strict();

/** Updates approved agent's isolated Bank Account profile via WhatsApp OTP (`PUT /v1/agent/payout-profile`). */
export async function updateMyTravelAgentBankAccount(rawData: unknown): Promise<
  | { success: true; data: { hasPayoutProfile: boolean; methodCode: string } }
  | { success: false; error: { code: string; message: string } }
> {
  const parsed = AgentBankAccountSchema.safeParse(rawData);
  if (!parsed.success) {
    const errs = parsed.error.flatten().fieldErrors;
    const firstKey = (Object.keys(errs) as Array<keyof typeof errs>)[0];
    const firstMsg = firstKey ? errs[firstKey]?.[0] : undefined;
    return {
      success: false,
      error: { code: 'VALIDATION_ERROR', message: firstMsg || 'يرجى التحقق من بيانات الحساب البنكي.' },
    };
  }

  try {
    const code = normalizeArabicDigits(parsed.data.otpCode).replace(/\s+/g, '').trim();
    const { res } = await callAgentApiWithRefresh((token) =>
      apiClient.updateAgentPayoutProfile(token, {
        ...parsed.data,
        otpCode: code,
      })
    );
    if (res.success && res.data) {
      return {
        success: true,
        data: { hasPayoutProfile: true, methodCode: res.data.methodCode || parsed.data.methodCode },
      };
    }
    return {
      success: false,
      error: {
        code: res.error?.code || 'PAYOUT_UPDATE_FAILED',
        message: res.error?.message || 'تعذر حفظ الحساب البنكي حالياً.',
      },
    };
  } catch (error) {
    console.error('[travel-agents] updateMyTravelAgentBankAccount error:', error);
    return {
      success: false,
      error: { code: 'SERVER_ERROR', message: 'حدث خطأ في الاتصال بالخادم.' },
    };
  }
}

const AgentApplySchema = z
  .object({
    agentTier: z.enum(['office', 'independent']),
    officeName: z.string().max(120).trim().optional().default(''),
    fullName: z.string().min(2, 'الاسم الكامل مطلوب').max(120).trim(),
    city: z.string().min(2, 'المدينة مطلوبة').max(80).trim(),
    address: z.string().max(160).trim().optional().default(''),
    phone: z.string().min(7, 'رقم الهاتف مطلوب').max(25).trim(),
    whatsapp: z.string().min(7, 'رقم الواتساب مطلوب').max(25).trim(),
    documentType: z.string().min(2, 'نوع الوثيقة مطلوب').max(40).trim(),
    documentNumber: z.string().max(60).trim().optional().default(''),
    documentDataUrl: z.string().max(RECEIPT_MAX_BASE64_CHARS, 'حجم صورة الوثيقة يتجاوز 5 ميجابايت'),
    documentFileName: z.string().max(160).optional().default('document.jpg'),
    termsAccepted: z.literal(true, { message: 'يجب الموافقة على شروط برنامج وكلاء السفر' }),
    termsVersion: z.string().max(32).optional().default('1.0.0'),
    payoutMethodCode: z.string().max(40).trim().optional().default(''),
    payoutMethodLabelCustom: z.string().max(80).trim().optional().default(''),
    payoutAccountNumber: z.string().max(80).trim().optional().default(''),
    payoutBeneficiaryName: z.string().max(120).trim().optional().default(''),
  })
  .strict();

/**
 * Submits the Travel Agent application (or re-application) with mandatory
 * KYC document validation (JPEG/PNG/WebP magic bytes + 5MB max) to `POST /v1/agents/apply`.
 */
export async function submitTravelAgentApplication(rawData: unknown): Promise<
  | { success: true; data: TravelAgentApplyResult }
  | { success: false; error: { code: string; message: string; reapplyEligibleAt?: string } }
> {
  const session = await auth();
  const reqHeaders = await headers();
  const applyKey = session?.user?.id || getClientIp(reqHeaders);
  const applyGate = await agentApplyLimiter.limit(applyKey);
  if (!applyGate.success) {
    return RATE_LIMIT_RESPONSE;
  }

  const parsed = AgentApplySchema.safeParse(rawData);
  if (!parsed.success) {
    const errs = parsed.error.flatten().fieldErrors;
    const firstKey = (Object.keys(errs) as Array<keyof typeof errs>)[0];
    const firstMsg = firstKey ? errs[firstKey]?.[0] : undefined;
    return {
      success: false,
      error: { code: 'VALIDATION_ERROR', message: firstMsg || 'يرجى استكمال جميع الحقول المطلوبة.' },
    };
  }

  const input = parsed.data;
  if (input.agentTier === 'office' && input.officeName.trim().length < 2) {
    return {
      success: false,
      error: {
        code: 'VALIDATION_ERROR',
        message: 'يرجى إدخال اسم مكتب السفر والسياحة (حرفين على الأقل).',
      },
    };
  }

  const phoneE164 = normalizePhoneE164(input.phone);
  const whatsappE164 = normalizePhoneE164(input.whatsapp);
  if (!phoneE164 || !whatsappE164) {
    return {
      success: false,
      error: {
        code: 'INVALID_PHONE',
        message: 'يرجى إدخال أرقام الهاتف والواتساب بالصيغة الدولية (مثال: +9677XXXXXXXX).',
      },
    };
  }

  const docValidation = validateReceiptDataUrl(input.documentDataUrl);
  if (!docValidation.ok) {
    return {
      success: false,
      error: {
        code: 'INVALID_DOCUMENT',
        message: 'صورة الوثيقة غير صالحة (يُسمح فقط بصور JPG أو PNG أو WebP حتى 5 ميجابايت).',
      },
    };
  }

  const fields: Record<string, string> = {
    agentTier: input.agentTier,
    officeName: input.agentTier === 'office' ? input.officeName : '',
    fullName: input.fullName,
    city: input.city,
    phone: phoneE164,
    whatsapp: whatsappE164,
    documentType: input.documentType,
    termsAccepted: 'true',
    termsVersion: input.termsVersion || '1.0.0',
  };
  if (input.address) {
    fields.address = input.address;
  }
  if (input.documentNumber) {
    fields.documentNumber = input.documentNumber;
  }

  if (input.payoutMethodCode || input.payoutAccountNumber) {
    fields.payoutMethodCode = input.payoutMethodCode;
    fields.payoutAccountNumber = input.payoutAccountNumber;
    if (input.payoutBeneficiaryName) fields.payoutBeneficiaryName = input.payoutBeneficiaryName;
    if (input.payoutMethodCode === 'other' && input.payoutMethodLabelCustom) {
      fields.payoutMethodLabelCustom = input.payoutMethodLabelCustom;
    }
  }

  try {
    const { res } = await callAgentApiWithRefresh((token) =>
      apiClient.applyAsTravelAgent(token, fields, {
        buffer: docValidation.buffer,
        contentType: docValidation.contentType,
        fileName: input.documentFileName || 'kyc_doc.jpg',
      })
    );

    if (res.success && res.data) {
      return { success: true, data: res.data };
    }

    if (res.error?.code === 'phone-already-registered') {
      return {
        success: false,
        error: { code: 'PHONE_ALREADY_REGISTERED', message: DUPLICATE_PHONE_MSG_AR },
      };
    }

    return {
      success: false,
      error: {
        code: res.error?.code || 'APPLY_FAILED',
        message: res.error?.message || 'تعذر إرسال طلب الوكالة حالياً. حاول مجدداً.',
        reapplyEligibleAt: res.error?.reapplyEligibleAt,
      },
    };
  } catch (error) {
    console.error('[travel-agents] submitTravelAgentApplication error:', error);
    return {
      success: false,
      error: { code: 'SERVER_ERROR', message: 'حدث خطأ في الاتصال بالخادم.' },
    };
  }
}

/** Fetches live Travel Agent status for the signed-in user (`GET /v1/agents/me`). */
export async function getMyTravelAgentStatus(): Promise<
  | { success: true; data: TravelAgentMe }
  | { success: false; error: { code: string; message: string } }
> {
  try {
    const { res } = await callAgentApiWithRefresh((token) =>
      apiClient.getMyAgentStatus(token)
    );
    if (res.success && res.data) {
      return { success: true, data: res.data };
    }
    return {
      success: false,
      error: {
        code: res.error?.code || 'AGENT_STATUS_FAILED',
        message: res.error?.message || 'تعذر جلب حالة حساب الوكيل.',
      },
    };
  } catch {
    return {
      success: false,
      error: { code: 'SERVER_ERROR', message: 'تعذر الاتصال بالخادم.' },
    };
  }
}

/** Fetches read-only commissions & payouts (`GET /v1/agent/commissions`). */
export async function getMyTravelAgentCommissions(filters?: {
  currency?: string;
  status?: string;
  month?: string;
}): Promise<
  | { success: true; data: AgentCommissionsSummary }
  | { success: false; error: { code: string; message: string } }
> {
  try {
    const { res } = await callAgentApiWithRefresh((token) =>
      apiClient.getMyAgentCommissions(token, filters)
    );
    if (res.success && res.data) {
      return { success: true, data: res.data };
    }
    return {
      success: false,
      error: {
        code: res.error?.code || 'COMMISSIONS_FAILED',
        message: res.error?.message || 'تعذر تحميل سجل الحجوزات والعمولات.',
      },
    };
  } catch {
    return {
      success: false,
      error: { code: 'SERVER_ERROR', message: 'تعذر الاتصال بالخادم.' },
    };
  }
}

const AgentBankAccountInputSchema = z
  .object({
    bankName: z.string().min(2, 'يرجى إدخال اسم البنك (حرفين على الأقل).').max(100).trim(),
    accountNumber: z.string().min(4, 'يرجى إدخال رقم الحساب البنكي بشكل صحيح.').max(80).trim(),
    currencyCode: z.enum(['yerNorth', 'yerSouth', 'usd', 'sar'], {
      message: 'يرجى اختيار نوع الحساب (يمني قديم، يمني جديد، دولار، أو سعودي).',
    }),
  })
  .strict();

/** Fetches all saved bank accounts for the signed-in Travel Agent (`GET /v1/agent/bank-accounts`). */
export async function getMyTravelAgentBankAccounts(): Promise<
  | { success: true; data: { officeName: string; canEdit: boolean; accounts: AgentBankAccount[] } }
  | { success: false; error: { code: string; message: string } }
> {
  try {
    const { res } = await callAgentApiWithRefresh((token) =>
      apiClient.getMyAgentBankAccounts(token)
    );
    if (res.success && res.data) {
      return {
        success: true,
        data: {
          officeName: res.data.officeName || '',
          canEdit: res.data.canEdit === true,
          accounts: Array.isArray(res.data.accounts) ? res.data.accounts : [],
        },
      };
    }
    return {
      success: false,
      error: {
        code: res.error?.code || 'BANK_ACCOUNTS_LOAD_FAILED',
        message: res.error?.message || 'تعذر تحميل الحسابات البنكية حالياً.',
      },
    };
  } catch {
    return {
      success: false,
      error: { code: 'SERVER_ERROR', message: 'تعذر الاتصال بالخادم.' },
    };
  }
}

/** Adds a new bank account without OTP; beneficiary name is locked server-side to officeName. */
export async function addMyTravelAgentBankAccount(rawData: unknown): Promise<
  | { success: true; data: { officeName: string; account: AgentBankAccount; accounts: AgentBankAccount[] } }
  | { success: false; error: { code: string; message: string } }
> {
  const parsed = AgentBankAccountInputSchema.safeParse(rawData);
  if (!parsed.success) {
    const errs = parsed.error.flatten().fieldErrors;
    const firstKey = (Object.keys(errs) as Array<keyof typeof errs>)[0];
    const firstMsg = firstKey ? errs[firstKey]?.[0] : undefined;
    return {
      success: false,
      error: { code: 'VALIDATION_ERROR', message: firstMsg || 'يرجى التحقق من بيانات الحساب البنكي.' },
    };
  }

  try {
    const { res } = await callAgentApiWithRefresh((token) =>
      apiClient.addMyAgentBankAccount(token, parsed.data)
    );
    if (res.success && res.data) {
      return {
        success: true,
        data: {
          officeName: res.data.officeName || '',
          account: res.data.account,
          accounts: Array.isArray(res.data.accounts) ? res.data.accounts : [],
        },
      };
    }
    return {
      success: false,
      error: {
        code: res.error?.code || 'BANK_ACCOUNT_ADD_FAILED',
        message: res.error?.message || 'تعذر إضافة الحساب البنكي حالياً.',
      },
    };
  } catch {
    return {
      success: false,
      error: { code: 'SERVER_ERROR', message: 'تعذر الاتصال بالخادم.' },
    };
  }
}

/** Edits an existing bank account without OTP; beneficiary name remains locked to officeName. */
export async function editMyTravelAgentBankAccount(
  accountId: string,
  rawData: unknown
): Promise<
  | { success: true; data: { officeName: string; account: AgentBankAccount; accounts: AgentBankAccount[] } }
  | { success: false; error: { code: string; message: string } }
> {
  const cleanId = String(accountId || '').trim();
  if (!cleanId) {
    return { success: false, error: { code: 'INVALID_ID', message: 'معرف الحساب البنكي غير صالح.' } };
  }
  const parsed = AgentBankAccountInputSchema.safeParse(rawData);
  if (!parsed.success) {
    const errs = parsed.error.flatten().fieldErrors;
    const firstKey = (Object.keys(errs) as Array<keyof typeof errs>)[0];
    const firstMsg = firstKey ? errs[firstKey]?.[0] : undefined;
    return {
      success: false,
      error: { code: 'VALIDATION_ERROR', message: firstMsg || 'يرجى التحقق من بيانات الحساب البنكي.' },
    };
  }

  try {
    const { res } = await callAgentApiWithRefresh((token) =>
      apiClient.updateMyAgentBankAccount(token, cleanId, parsed.data)
    );
    if (res.success && res.data) {
      return {
        success: true,
        data: {
          officeName: res.data.officeName || '',
          account: res.data.account,
          accounts: Array.isArray(res.data.accounts) ? res.data.accounts : [],
        },
      };
    }
    return {
      success: false,
      error: {
        code: res.error?.code || 'BANK_ACCOUNT_UPDATE_FAILED',
        message: res.error?.message || 'تعذر تعديل الحساب البنكي حالياً.',
      },
    };
  } catch {
    return {
      success: false,
      error: { code: 'SERVER_ERROR', message: 'تعذر الاتصال بالخادم.' },
    };
  }
}

/** Deletes an existing bank account without OTP (`DELETE /v1/agent/bank-accounts/:accountId`). */
export async function deleteMyTravelAgentBankAccount(
  accountId: string
): Promise<
  | { success: true; data: { officeName: string; accounts: AgentBankAccount[] } }
  | { success: false; error: { code: string; message: string } }
> {
  const cleanId = String(accountId || '').trim();
  if (!cleanId) {
    return { success: false, error: { code: 'INVALID_ID', message: 'معرف الحساب البنكي غير صالح.' } };
  }
  try {
    const { res } = await callAgentApiWithRefresh((token) =>
      apiClient.deleteMyAgentBankAccount(token, cleanId)
    );
    if (res.success && res.data) {
      return {
        success: true,
        data: {
          officeName: res.data.officeName || '',
          accounts: Array.isArray(res.data.accounts) ? res.data.accounts : [],
        },
      };
    }
    return {
      success: false,
      error: {
        code: res.error?.code || 'BANK_ACCOUNT_DELETE_FAILED',
        message: res.error?.message || 'تعذر حذف الحساب البنكي حالياً.',
      },
    };
  } catch {
    return {
      success: false,
      error: { code: 'SERVER_ERROR', message: 'تعذر الاتصال بالخادم.' },
    };
  }
}
