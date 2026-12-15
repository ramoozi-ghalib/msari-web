/**
 * Pure shared models, constants, formatters, and status helpers for the
 * Travel Agent Account (حساب وكيل السفر) feature in msari_web.
 *
 * Dependency-free (no server-only/Next/Firestore imports) so it can be used
 * safely across Server Components, Client Components, Server Actions, and unit tests.
 */

export type AgentTier = 'office' | 'independent';
export type AgentStatus =
  | 'draft'
  | 'pending_review'
  | 'approved'
  | 'rejected'
  | 'suspended'
  | 'reverted_to_user';

export interface TravelAgentOption {
  code: string;
  labelAr: string;
  labelEn: string;
}

export interface TravelAgentConfig {
  enabled: boolean;
  officeLicenseTypes: TravelAgentOption[];
  independentIdTypes: TravelAgentOption[];
  payoutMethods: TravelAgentOption[];
  termsVersion: string;
  slaHours: number;
  reapplyCooldownDays: number;
}

export interface TravelAgentApplyResult {
  ok: boolean;
  applicationId: string;
  uid: string;
  agentTier: AgentTier;
  status: string;
  slaHours: number;
  messageAr: string;
}

export type AgentBankAccountCurrency = 'yerNorth' | 'yerSouth' | 'usd' | 'sar';

export interface AgentBankAccount {
  id: string;
  bankName: string;
  accountNumber: string;
  currencyCode: AgentBankAccountCurrency | string;
  beneficiaryName: string;
  createdAt?: string | null;
  updatedAt?: string | null;
}

export const AGENT_BANK_CURRENCY_OPTIONS: Array<{
  code: AgentBankAccountCurrency;
  labelAr: string;
  labelEn: string;
}> = [
  { code: 'yerNorth', labelAr: 'يمني قديم', labelEn: 'Old YER' },
  { code: 'yerSouth', labelAr: 'يمني جديد', labelEn: 'New YER' },
  { code: 'usd', labelAr: 'دولار أمريكي', labelEn: 'USD' },
  { code: 'sar', labelAr: 'ريال سعودي', labelEn: 'SAR' },
];

export function getBankAccountCurrencyLabel(code?: string | null, locale = 'ar'): string {
  const isEn = locale === 'en';
  const normalized = (code || '').trim().toLowerCase();
  switch (normalized) {
    case 'yernorth':
    case 'yer_old':
      return isEn ? 'Old YER' : 'يمني قديم';
    case 'yersouth':
    case 'yer_new':
      return isEn ? 'New YER' : 'يمني جديد';
    case 'usd':
      return isEn ? 'USD' : 'دولار';
    case 'sar':
      return isEn ? 'SAR' : 'سعودي';
    default:
      return code || '—';
  }
}

export interface TravelAgentMe {
  isAgent: boolean;
  uid?: string;
  agentTier: AgentTier | null;
  status: AgentStatus | null;
  officeName?: string;
  fullName?: string;
  city?: string;
  address?: string;
  hasPayoutProfile?: boolean;
  bankAccountsCount?: number;
  rejectionReason?: string | null;
  reapplyEligibleAt?: string | null;
  activeApplicationId?: string | null;
  termsVersion?: string | null;
  updatedAt?: string | null;
}

export interface AgentCurrencyBalance {
  currencyCode: string;
  minorUnitScale: number;
  pendingMinor: number;
  eligibleMinor: number;
  approvedMinor: number;
  paidMinor: number;
  forfeitedCount: number;
  bookingsCount: number;
}

export interface AgentCommissionItem {
  bookingNumber: string;
  hotelId: string;
  hotelNameAr: string;
  checkInAdenDate: string;
  checkOutAdenDate: string;
  currencyCode: string;
  minorUnitScale: number;
  bookingTotalMinor: number;
  msariCommissionBps: number;
  agentShareBps: number;
  expectedAgentCommissionMinor: number;
  collectedMsariCommissionMinor: number;
  commissionAmountMinor: number;
  status: string;
  forfeitReason?: string | null;
  payoutId?: string | null;
  paidAt?: string | null;
  createdAt?: string | null;
}

export interface AgentPayoutItem {
  payoutId: string;
  periodMonth: string;
  currencyCode: string;
  minorUnitScale: number;
  totalAmountMinor: number;
  commissionsCount: number;
  transferReference: string;
  payoutMethodCode: string;
  paidAt?: string | null;
}

export interface AgentCommissionsSummary {
  uid: string;
  agentStatus: AgentStatus | string;
  agentTier: AgentTier | null;
  officeName: string;
  fullName: string;
  commissionShareBps: number;
  hasPayoutProfile: boolean;
  bankAccountsCount?: number;
  totalsByCurrency: Record<string, AgentCurrencyBalance>;
  items: AgentCommissionItem[];
  payouts: AgentPayoutItem[];
}

export const DUPLICATE_PHONE_MSG_AR =
  'هذا الرقم مسجّل مسبقاً. استخدم رقماً آخر، أو تواصل مع الدعم.';

export const DEFAULT_TRAVEL_AGENT_CONFIG: TravelAgentConfig = {
  enabled: false,
  officeLicenseTypes: [
    { code: 'commercial_register', labelAr: 'سجل تجاري', labelEn: 'Commercial Register' },
    { code: 'practice_license', labelAr: 'رخصة مزاولة مهنة', labelEn: 'Practice License' },
  ],
  independentIdTypes: [
    { code: 'national_id', labelAr: 'بطاقة شخصية', labelEn: 'National ID' },
    { code: 'passport', labelAr: 'جواز سفر', labelEn: 'Passport' },
  ],
  payoutMethods: [
    { code: 'kuraimi', labelAr: 'بنك الكريمي', labelEn: 'Al-Kuraimi Bank' },
    { code: 'exchange_transfer', labelAr: 'حوالة صرافة', labelEn: 'Exchange Transfer' },
    { code: 'e_wallet', labelAr: 'محفظة إلكترونية', labelEn: 'E-Wallet' },
    { code: 'bank_account', labelAr: 'حساب بنكي', labelEn: 'Bank Account' },
    { code: 'other', labelAr: 'أخرى', labelEn: 'Other' },
  ],
  termsVersion: '1.0.0',
  slaHours: 24,
  reapplyCooldownDays: 30,
};

export function isTravelAgentAccount(
  accountType?: string | null,
  agentStatus?: string | null
): boolean {
  return accountType === 'travel_agent' && agentStatus !== 'reverted_to_user';
}

export function isBookingBlockedAgentStatus(status?: string | null): boolean {
  return (
    status === 'draft' ||
    status === 'pending_review' ||
    status === 'rejected' ||
    status === 'suspended'
  );
}

export function canViewAgentCommissionsStatus(status?: string | null): boolean {
  return status === 'approved' || status === 'suspended';
}

export function canReapplyAgentNow(
  me?: Pick<TravelAgentMe, 'status' | 'reapplyEligibleAt'> | null,
  nowMs: number = Date.now()
): boolean {
  if (!me || me.status !== 'rejected') return false;
  if (!me.reapplyEligibleAt) return true;
  const eligibleMs = Date.parse(me.reapplyEligibleAt);
  if (!Number.isFinite(eligibleMs)) return true;
  return nowMs >= eligibleMs;
}

export function getAgentTierLabel(tier?: string | null, locale = 'ar'): string {
  const isEn = locale === 'en';
  if (tier === 'office') {
    return isEn ? 'Travel Agent (Travel Agency)' : 'وكيل سفر (مكتب سفريات)';
  }
  return isEn ? 'Travel Agent (Independent)' : 'وكيل سفر (مستقل فرد)';
}

export function getAgentCurrencyLabel(currencyCode: string, locale = 'ar'): string {
  const isEn = locale === 'en';
  switch ((currencyCode || '').trim()) {
    case 'usd':
    case 'USD':
      return isEn ? 'USD' : 'دولار';
    case 'sar':
    case 'SAR':
      return isEn ? 'SAR' : 'ر.س';
    case 'yerNorth':
      return isEn ? 'YER (North)' : 'ر.ي (شمال)';
    case 'yerSouth':
      return isEn ? 'YER (South)' : 'ر.ي (جنوب)';
    default:
      return currencyCode;
  }
}

export function formatAgentMinorAmount(
  amountMinor: number,
  currencyCode: string,
  locale = 'ar',
  minorUnitScale = 100
): string {
  const safeScale = minorUnitScale > 0 ? minorUnitScale : 100;
  const safeMinor = Number.isFinite(amountMinor) ? amountMinor : 0;
  const major = safeMinor / safeScale;
  const numText = Number.isInteger(major) ? String(major) : major.toFixed(2);
  return `${numText} ${getAgentCurrencyLabel(currencyCode, locale)}`;
}

export function formatIsoDateShort(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return d.toISOString().slice(0, 10);
}

/**
 * Distinct non-login Arabic/English booking block copy for pending/rejected/suspended
 * Travel Agents. NEVER prompts a signed-in agent to log in.
 */
export function getBlockedAgentBookingCopy(
  status: string,
  locale = 'ar',
  opts?: { rejectionReason?: string | null; reapplyEligibleAt?: string | null }
): { title: string; message: string; badge: string } {
  const isEn = locale === 'en';
  const normalized = (status || '').trim().toLowerCase();

  if (normalized === 'draft') {
    return {
      badge: isEn ? 'Verification Required' : 'بانتظار التوثيق',
      title: isEn ? 'Agency License Verification Required' : 'توثيق حساب مكتب السفر مطلوب',
      message: isEn
        ? 'Your travel agency account is set up, but booking requires attaching your agency license photo in your account page first.'
        : 'تم إنشاء حساب مكتب السفر بنجاح، لكن الحجز يتطلب توثيق الترخيص أولاً. انتقل إلى صفحة حساب الوكيل لإرفاق صورة الترخيص وتفعيل الحجز.',
    };
  }

  if (normalized === 'rejected') {
    const reason = (opts?.rejectionReason || '').trim();
    const eligible = opts?.reapplyEligibleAt ? formatIsoDateShort(opts.reapplyEligibleAt) : '';
    const extraAr = [
      reason ? `سبب الرفض: ${reason}.` : '',
      eligible ? `يمكنك إعادة التقديم ابتداءً من: ${eligible}.` : '',
    ]
      .filter(Boolean)
      .join(' ');
    const extraEn = [
      reason ? `Reason: ${reason}.` : '',
      eligible ? `You may reapply starting: ${eligible}.` : '',
    ]
      .filter(Boolean)
      .join(' ');

    return {
      badge: isEn ? 'Application Rejected' : 'الطلب مرفوض',
      title: isEn ? 'Travel Agent Application Rejected' : 'تم رفض طلب حساب وكيل السفر',
      message: isEn
        ? `Booking is currently unavailable because your Travel Agent application was rejected. You may browse hotels or check your status in your account. ${extraEn}`.trim()
        : `لا يمكن إنشاء حجوزات حالياً لأن طلب حساب وكيل السفر مرفوض. يمكنك متابعة التصفح أو مراجعة تفاصيل الطلب من صفحة حساب الوكيل. ${extraAr}`.trim(),
    };
  }

  if (normalized === 'suspended') {
    return {
      badge: isEn ? 'Account Suspended' : 'الحساب موقوف',
      title: isEn ? 'Travel Agent Account Suspended' : 'حساب وكيل السفر موقوف حالياً',
      message: isEn
        ? 'Your Travel Agent account is suspended and cannot create new bookings. You can still view your previous bookings and commissions or contact support.'
        : 'حساب وكيل السفر موقوف حالياً ولا يمكن إنشاء حجوزات جديدة. يمكنك مراجعة سجل حجوزاتك وعمولاتك السابقة أو التواصل مع الدعم.',
    };
  }

  return {
    badge: isEn ? 'Pending Review' : 'قيد المراجعة',
    title: isEn ? 'Travel Agent Account Pending Review' : 'طلب حساب وكيل السفر قيد المراجعة',
    message: isEn
      ? 'Your Travel Agent application is currently being reviewed (within 24 hours). You can browse hotels and rooms now, and booking will be unlocked once approved.'
      : 'طلبك للانضمام كوكيل سفر قيد المراجعة حالياً (خلال 24 ساعة). يمكنك تصفح الفنادق والغرف فقط، وسيُتاح الحجز فور اعتماد طلبك من الإدارة.',
  };
}

export function mapAgentBookingApiError(
  code: string,
  fallbackMessage: string,
  locale = 'ar'
): string {
  const isEn = locale === 'en';
  switch ((code || '').trim()) {
    case 'agent-documents-required':
      return isEn
        ? 'Please attach your travel agency license photo in your account page to activate booking.'
        : 'يرجى إرفاق صورة ترخيص مكتب السفر من ملفك الشخصي لتفعيل حساب الوكيل والبدء بالحجز.';
    case 'agent-pending-review':
      return isEn
        ? 'Your Travel Agent account is still pending review. Booking will be unlocked once approved.'
        : 'طلب حساب وكيل السفر قيد المراجعة حالياً. سيُتاح الحجز فور الموافقة.';
    case 'agent-rejected':
      return isEn
        ? 'Your Travel Agent application was rejected and booking is unavailable.'
        : 'تم رفض طلب حساب وكيل السفر ولا يمكن إنشاء حجوزات حالياً.';
    case 'agent-suspended':
      return isEn
        ? 'Your Travel Agent account is suspended and cannot create new bookings.'
        : 'حساب وكيل السفر موقوف حالياً ولا يمكن إنشاء حجوزات جديدة.';
    case 'app-update-required':
      return isEn
        ? 'Guest name and phone number are required for Travel Agent bookings.'
        : 'بيانات النزيل (الاسم الكامل ورقم الهاتف) إلزامية لإتمام حجوزات وكيل السفر.';
    case 'invalid-guest-name':
      return isEn ? 'Please enter a valid guest full name.' : 'يرجى إدخال اسم النزيل بشكل صحيح.';
    case 'invalid-guest-phone':
      return isEn
        ? 'Please enter a valid guest phone number (e.g. +9677XXXXXXXX).'
        : 'يرجى إدخال رقم هاتف النزيل بشكل صحيح (مثال: +9677XXXXXXXX).';
    case 'payment-method-not-allowed':
      return isEn
        ? 'This payment method is not available for Travel Agent bookings.'
        : 'طريقة الدفع المختارة غير متاحة لحجوزات وكلاء السفر (يُسمح بالتحويل البنكي أو الدفع نقداً عند الوصول فقط).';
    default:
      return fallbackMessage;
  }
}
