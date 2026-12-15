'use client';

import { useState, useRef } from 'react';
import Link from 'next/link';
import {
  Briefcase,
  Building2,
  User,
  BookOpen,
  Heart,
  Clock,
  CheckCircle2,
  XCircle,
  ShieldAlert,
  Upload,
  Trash2,
  RefreshCw,
  Calendar,
  Coins,
  AlertCircle,
  MessageCircle,
  RotateCcw,
  Hotel,
  Landmark,
  Info,
} from 'lucide-react';
import { useSession } from 'next-auth/react';
import {
  submitTravelAgentApplication,
  getMyTravelAgentStatus,
  getMyTravelAgentCommissions,
  requestWhatsAppVerificationOtp,
  updateMyTravelAgentBankAccount,
} from '@/actions/travel-agents';
import {
  canReapplyAgentNow,
  canViewAgentCommissionsStatus,
  formatAgentMinorAmount,
  formatIsoDateShort,
  getAgentCurrencyLabel,
  getAgentTierLabel,
  type AgentCommissionsSummary,
  type TravelAgentConfig,
  type TravelAgentMe,
} from '@/lib/travel-agents';
import { Button } from '@/components/ui/Button';

interface AgentAccountClientProps {
  locale: string;
  userFullName: string;
  userEmail: string;
  verifiedWhatsAppPhone: string;
  isWhatsAppVerified: boolean;
  config: TravelAgentConfig;
  initialAgentMe: TravelAgentMe | null;
  initialCommissions: AgentCommissionsSummary | null;
  initialCommissionsError?: string | null;
}

function getCommissionStatusBadge(status: string, isEn: boolean): { label: string; cls: string } {
  switch (status) {
    case 'pending_stay':
      return {
        label: isEn ? 'Pending Stay' : 'قيد الإقامة',
        cls: 'bg-indigo-50 text-indigo-700 border-indigo-200',
      };
    case 'awaiting_hotel_confirmation':
      return {
        label: isEn ? 'Awaiting Arrival' : 'بانتظار تأكيد الوصول',
        cls: 'bg-amber-50 text-amber-700 border-amber-200',
      };
    case 'awaiting_hotel_collection':
      return {
        label: isEn ? 'Awaiting Collection' : 'بانتظار تحصيل الفندق',
        cls: 'bg-amber-50 text-amber-700 border-amber-200',
      };
    case 'pending_approval':
      return {
        label: isEn ? 'Pending Approval' : 'بانتظار الاعتماد',
        cls: 'bg-blue-50 text-blue-700 border-blue-200',
      };
    case 'approved':
      return {
        label: isEn ? 'Approved for Payout' : 'معتمدة للصرف',
        cls: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      };
    case 'paid':
      return {
        label: isEn ? 'Paid' : 'مدفوعة',
        cls: 'bg-emerald-100 text-emerald-800 border-emerald-300',
      };
    case 'held_fraud_review':
      return {
        label: isEn ? 'Under Review' : 'قيد المراجعة',
        cls: 'bg-orange-50 text-orange-700 border-orange-200',
      };
    case 'forfeited':
      return {
        label: isEn ? 'Forfeited' : 'غير مستحقة / ملغاة',
        cls: 'bg-red-50 text-red-700 border-red-200',
      };
    default:
      return {
        label: status || '—',
        cls: 'bg-neutral-100 text-neutral-700 border-neutral-200',
      };
  }
}

function getForfeitReasonLabel(reason: string | null | undefined, isEn: boolean): string {
  switch (reason) {
    case 'cancelled':
      return isEn ? 'Booking cancelled' : 'الحجز ملغي';
    case 'no_show':
      return isEn ? 'Guest no-show' : 'عدم حضور النزيل';
    case 'self_booking':
      return isEn ? 'Self-booking' : 'حجز شخصي للوكيل';
    case 'fraud':
      return isEn ? 'Policy violation' : 'مخالفة سياسة الوكالة';
    default:
      return reason || '';
  }
}

export default function AgentAccountClient({
  locale,
  userFullName,
  userEmail,
  verifiedWhatsAppPhone,
  isWhatsAppVerified,
  config,
  initialAgentMe,
  initialCommissions,
  initialCommissionsError = null,
}: AgentAccountClientProps) {
  const isEn = locale === 'en';
  const safeLocale = isEn ? 'en' : 'ar';
  const { update } = useSession();

  const [agentMe, setAgentMe] = useState<TravelAgentMe | null>(initialAgentMe);
  const [commissions, setCommissions] = useState<AgentCommissionsSummary | null>(initialCommissions);
  const [commissionsError, setCommissionsError] = useState<string | null>(initialCommissionsError);
  const [refreshing, setRefreshing] = useState(false);
  const [activeLedgerTab, setActiveLedgerTab] = useState<'items' | 'payouts'>('items');
  const [showReapplyForm, setShowReapplyForm] = useState(false);

  // Deferred Profile KYC / Reapply Form state (unified Travel Agency only — no independent tier, no documentNumber, no bank account at KYC)
  const [officeName, setOfficeName] = useState(initialAgentMe?.officeName || '');
  const [fullName] = useState(initialAgentMe?.fullName || userFullName || '');
  const [city, setCity] = useState(initialAgentMe?.city || '');
  const [address, setAddress] = useState(initialAgentMe?.address || '');
  const [documentType, setDocumentType] = useState(
    config.officeLicenseTypes[0]?.code || 'commercial_register'
  );
  const [documentDataUrl, setDocumentDataUrl] = useState<string | null>(null);
  const [documentFileName, setDocumentFileName] = useState('');
  const [processingDoc, setProcessingDoc] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');
  const [submitSuccessMsg, setSubmitSuccessMsg] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Approved-only Bank Account ("الحساب البنكي") OTP-protected state
  const [bankFormOpen, setBankFormOpen] = useState(false);
  const [bankMethodCode, setBankMethodCode] = useState(
    config.payoutMethods[0]?.code || 'kuraimi'
  );
  const [bankMethodCustom, setBankMethodCustom] = useState('');
  const [bankAccountNumber, setBankAccountNumber] = useState('');
  const [bankBeneficiaryName, setBankBeneficiaryName] = useState(
    initialAgentMe?.officeName || initialAgentMe?.fullName || userFullName || ''
  );
  const [bankOtpSent, setBankOtpSent] = useState(false);
  const [bankOtpCode, setBankOtpCode] = useState('');
  const [bankBusy, setBankBusy] = useState(false);
  const [bankError, setBankError] = useState('');
  const [bankSuccess, setBankSuccess] = useState('');

  const currentDocOptions = config.officeLicenseTypes;

  const isAgent = Boolean(agentMe?.isAgent);
  const status = agentMe?.status || null;
  const showCommissionsView = isAgent && canViewAgentCommissionsStatus(status);
  const canReapply = canReapplyAgentNow(agentMe);
  const hasSavedDraftOffice =
    status === 'draft' &&
    Boolean((agentMe?.officeName || officeName).trim().length >= 2) &&
    Boolean((agentMe?.city || city).trim().length >= 2);
  const showApplicationForm =
    status === 'draft' ||
    (!isAgent && config.enabled) ||
    (status === 'rejected' && showReapplyForm);

  const handleDocumentChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFormError('');

    if (!file.type.startsWith('image/')) {
      setFormError('يرجى اختيار صورة صالحة (JPG أو PNG أو WebP).');
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      setFormError('حجم الصورة كبير جداً. يرجى اختيار صورة أصغر.');
      return;
    }

    setProcessingDoc(true);
    setDocumentFileName(file.name);

    try {
      const compressed = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = (ev) => {
          const img = new window.Image();
          img.onload = () => {
            try {
              const maxDim = 1600;
              let w = img.width;
              let h = img.height;
              if (w > maxDim || h > maxDim) {
                if (w > h) {
                  h = Math.round((h * maxDim) / w);
                  w = maxDim;
                } else {
                  w = Math.round((w * maxDim) / h);
                  h = maxDim;
                }
              }
              const canvas = document.createElement('canvas');
              canvas.width = w;
              canvas.height = h;
              const ctx = canvas.getContext('2d');
              if (!ctx) {
                resolve(ev.target?.result as string);
                return;
              }
              ctx.drawImage(img, 0, 0, w, h);
              resolve(canvas.toDataURL('image/jpeg', 0.85));
            } catch (err) {
              reject(err);
            }
          };
          img.onerror = () => reject(new Error('Image decode failed'));
          img.src = ev.target?.result as string;
        };
        reader.onerror = () => reject(new Error('File read failed'));
        reader.readAsDataURL(file);
      });
      setDocumentDataUrl(compressed);
    } catch {
      setFormError('تعذر معالجة صورة الوثيقة. يرجى اختيار صورة JPG أو PNG أخرى.');
      setDocumentDataUrl(null);
    } finally {
      setProcessingDoc(false);
    }
  };

  const handleRefreshAll = async () => {
    setRefreshing(true);
    setCommissionsError(null);
    try {
      const meRes = await getMyTravelAgentStatus();
      if (meRes.success) {
        setAgentMe(meRes.data);
        if (meRes.data.isAgent && canViewAgentCommissionsStatus(meRes.data.status)) {
          const commRes = await getMyTravelAgentCommissions();
          if (commRes.success) {
            setCommissions(commRes.data);
          } else {
            setCommissionsError(commRes.error.message);
          }
        }
      }
      await update({ refreshVerification: true }).catch(() => null);
    } finally {
      setRefreshing(false);
    }
  };

  const handleApplicationSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    setSubmitSuccessMsg('');

    if (!isWhatsAppVerified || !verifiedWhatsAppPhone) {
      setFormError('يجب توثيق رقم الواتساب أولاً عبر رمز التحقق (WhatsApp OTP).');
      return;
    }
    const finalOfficeName = (officeName || agentMe?.officeName || '').trim();
    const finalCity = (city || agentMe?.city || '').trim();
    const finalAddress = (address || agentMe?.address || '').trim();
    const finalFullName = (fullName || agentMe?.fullName || userFullName || '').trim();

    if (finalOfficeName.length < 2) {
      setFormError('يرجى إدخال اسم مكتب السفر والسياحة (حرفين على الأقل).');
      return;
    }
    if (finalCity.length < 2) {
      setFormError('يرجى إدخال اسم المدينة.');
      return;
    }
    if (!documentDataUrl) {
      setFormError('صورة ترخيص مكتب السفر إلزامية للتوثيق وتفعيل الحساب.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await submitTravelAgentApplication({
        agentTier: 'office',
        officeName: finalOfficeName,
        fullName: finalFullName || finalOfficeName,
        city: finalCity,
        address: finalAddress,
        phone: verifiedWhatsAppPhone,
        whatsapp: verifiedWhatsAppPhone,
        documentType,
        documentNumber: '',
        documentDataUrl,
        documentFileName: documentFileName || 'license.jpg',
        termsAccepted: true,
        termsVersion: config.termsVersion || '1.0.0',
      });

      if (!res.success) {
        setFormError(res.error.message);
        setSubmitting(false);
        return;
      }

      setSubmitSuccessMsg(
        res.data.messageAr ||
          `تم استلام طلب التوثيق بنجاح ورقمه ${res.data.applicationId}. ستتم المراجعة خلال ${res.data.slaHours} ساعة.`
      );
      setShowReapplyForm(false);
      await handleRefreshAll();
    } catch {
      setFormError('حدث خطأ أثناء إرسال طلب التوثيق. حاول مجدداً.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRequestBankOtp = async () => {
    setBankError('');
    setBankSuccess('');
    if (bankAccountNumber.trim().length < 4) {
      setBankError('يرجى إدخال رقم الحساب البنكي أو المحفظة بشكل صحيح.');
      return;
    }
    if (bankMethodCode === 'other' && bankMethodCustom.trim().length < 2) {
      setBankError('يرجى تحديد اسم البنك أو وسيلة الاستلام.');
      return;
    }
    if (!verifiedWhatsAppPhone) {
      setBankError('يرجى التحقق من رقم الواتساب أولاً.');
      return;
    }
    setBankBusy(true);
    try {
      const res = await requestWhatsAppVerificationOtp(verifiedWhatsAppPhone, false);
      if (res.success || res.error.code === 'COOLDOWN') {
        setBankOtpSent(true);
      } else {
        setBankError(res.error.message);
      }
    } finally {
      setBankBusy(false);
    }
  };

  const handleSaveBankAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setBankError('');
    setBankSuccess('');
    if (bankOtpCode.trim().length !== 6) {
      setBankError('أدخل رمز التحقق المكوّن من 6 أرقام المرسل عبر واتساب.');
      return;
    }
    setBankBusy(true);
    try {
      const res = await updateMyTravelAgentBankAccount({
        otpCode: bankOtpCode.trim(),
        methodCode: bankMethodCode,
        accountNumber: bankAccountNumber.trim(),
        beneficiaryName: bankBeneficiaryName.trim(),
        methodLabelCustom: bankMethodCode === 'other' ? bankMethodCustom.trim() : '',
      });
      if (!res.success) {
        setBankError(res.error.message);
        return;
      }
      setBankSuccess('تم حفظ بيانات الحساب البنكي بنجاح.');
      setBankOtpSent(false);
      setBankOtpCode('');
      setBankFormOpen(false);
      await handleRefreshAll();
    } finally {
      setBankBusy(false);
    }
  };

  const navItems = [
    { icon: User, label: 'الملف الشخصي', href: `/${safeLocale}/account/profile`, active: false },
    { icon: BookOpen, label: 'حجوزاتي', href: `/${safeLocale}/account/bookings`, active: false },
    {
      icon: Briefcase,
      label: showCommissionsView ? 'حجوزاتي وعمولاتي' : 'حساب وكيل السفر',
      href: `/${safeLocale}/account/agent`,
      active: true,
    },
    { icon: Heart, label: 'المفضلة', href: `/${safeLocale}/favorites`, active: false },
  ];

  const balancesList = commissions ? Object.values(commissions.totalsByCurrency || {}) : [];

  return (
    <div className="min-h-screen bg-[#F8F9FC]">
      {/* ── HERO HEADER ── */}
      <section className="bg-gradient-to-r from-[#1D065C] via-[#23096E] to-[#2E0D80] pt-24 pb-10 sm:pt-28 sm:pb-14 text-white border-b border-white/10">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="w-14 h-14 bg-white/15 border border-white/25 rounded-2xl flex items-center justify-center shrink-0">
              <Briefcase size={26} className="text-white" />
            </div>
            <div>
              <h1 className="text-lg sm:text-xl lg:text-2xl font-black text-white">
                {showCommissionsView
                  ? isEn
                    ? 'My Bookings & Commissions'
                    : 'حجوزاتي وعمولاتي'
                  : isEn
                    ? 'Travel Agent Account'
                    : 'حساب وكيل السفر'}
              </h1>
              <p className="text-white/80 text-xs sm:text-sm font-medium mt-0.5">
                {agentMe?.isAgent
                  ? getAgentTierLabel(agentMe.agentTier, safeLocale)
                  : userEmail}
              </p>
            </div>
          </div>

          {isAgent && (
            <button
              type="button"
              onClick={() => void handleRefreshAll()}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-white/15 hover:bg-white/25 border border-white/25 text-xs font-bold text-white transition-all cursor-pointer disabled:opacity-50"
            >
              <RefreshCw size={14} className={refreshing ? 'animate-spin' : ''} />
              <span>{refreshing ? 'جارٍ التحديث...' : 'تحديث الحالة'}</span>
            </button>
          )}
        </div>
      </section>

      {/* ── MOBILE TABS ── */}
      <div className="lg:hidden max-w-6xl mx-auto px-4 pt-4 mb-2">
        <div className="bg-white rounded-2xl p-1.5 shadow-sm border border-neutral-100 flex items-center gap-1 overflow-x-auto">
          {navItems.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className={`flex-1 min-w-fit flex items-center justify-center gap-1.5 py-2.5 px-2.5 rounded-xl text-xs font-bold transition-all text-center whitespace-nowrap ${
                item.active
                  ? 'bg-[#1D065C] text-white shadow-sm'
                  : 'text-neutral-600 hover:bg-neutral-50 hover:text-neutral-900'
              }`}
            >
              <item.icon size={15} />
              <span>{item.label}</span>
            </Link>
          ))}
        </div>
      </div>

      {/* ── MAIN LAYOUT ── */}
      <section className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-8">
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 sm:gap-8 items-start">
          {/* Desktop Sidebar */}
          <aside className="hidden lg:block space-y-4">
            <div className="bg-white rounded-2xl p-5 shadow-sm border border-neutral-100">
              <h2 className="font-black text-neutral-900 mb-3 text-sm px-2">القائمة الرئيسية</h2>
              <nav className="space-y-1.5">
                {navItems.map((item) => (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-bold transition-all ${
                      item.active
                        ? 'bg-[#1D065C] text-white shadow-sm'
                        : 'text-neutral-600 hover:bg-neutral-50 hover:text-neutral-900'
                    }`}
                  >
                    <item.icon size={18} />
                    <span>{item.label}</span>
                  </Link>
                ))}
              </nav>
            </div>
          </aside>

          {/* Content Column */}
          <div className="w-full lg:col-span-2 space-y-6">
            {submitSuccessMsg && (
              <div className="flex items-start gap-3 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-2xl p-4 text-sm font-semibold">
                <CheckCircle2 size={20} className="shrink-0 mt-0.5 text-emerald-600" />
                <div>{submitSuccessMsg}</div>
              </div>
            )}

            {/* ── CASE 1: PENDING REVIEW ── */}
            {status === 'pending_review' && (
              <div className="bg-white rounded-2xl p-6 sm:p-8 shadow-sm border border-amber-200/80 space-y-4">
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <div className="flex items-center gap-3">
                    <div className="w-12 h-12 rounded-2xl bg-amber-50 text-amber-600 border border-amber-200 flex items-center justify-center">
                      <Clock size={24} />
                    </div>
                    <div>
                      <h2 className="text-lg font-black text-neutral-900">
                        طلب حساب وكيل السفر قيد المراجعة
                      </h2>
                      <p className="text-xs text-neutral-500 font-medium">
                        {getAgentTierLabel(agentMe?.agentTier, safeLocale)}
                        {agentMe?.officeName ? ` • ${agentMe.officeName}` : ''}
                      </p>
                    </div>
                  </div>
                  <span className="px-3 py-1 rounded-full bg-amber-50 text-amber-700 border border-amber-200 text-xs font-black">
                    قيد المراجعة
                  </span>
                </div>

                <p className="text-sm text-neutral-600 leading-7">
                  تم استلام طلبك بنجاح وتجري مراجعته من فريق إدارة مساري خلال{' '}
                  <strong className="text-neutral-900">{config.slaHours} ساعة</strong>. يمكنك
                  تصفح الفنادق والغرف حالياً، وسيُتاح الحجز فور اعتماد الحساب.
                </p>

                {agentMe?.activeApplicationId && (
                  <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-neutral-50 border border-neutral-200 text-xs font-bold text-neutral-700">
                    <span>رقم الطلب:</span>
                    <span className="font-mono text-[#1D065C]">{agentMe.activeApplicationId}</span>
                  </div>
                )}

                <div className="pt-2 flex flex-wrap gap-3">
                  <Link href={`/${safeLocale}/hotels`}>
                    <Button variant="primary" icon={<Hotel size={16} />}>
                      متابعة تصفح الفنادق
                    </Button>
                  </Link>
                </div>
              </div>
            )}

            {/* ── CASE 2: REJECTED ── */}
            {status === 'rejected' && !showReapplyForm && (
              <div className="bg-white rounded-2xl p-6 sm:p-8 shadow-sm border border-red-200/80 space-y-4">
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <div className="flex items-center gap-3">
                    <div className="w-12 h-12 rounded-2xl bg-red-50 text-red-600 border border-red-200 flex items-center justify-center">
                      <XCircle size={24} />
                    </div>
                    <div>
                      <h2 className="text-lg font-black text-neutral-900">
                        تم رفض طلب حساب وكيل السفر
                      </h2>
                      <p className="text-xs text-neutral-500 font-medium">
                        {getAgentTierLabel(agentMe?.agentTier, safeLocale)}
                      </p>
                    </div>
                  </div>
                  <span className="px-3 py-1 rounded-full bg-red-50 text-red-700 border border-red-200 text-xs font-black">
                    مرفوض
                  </span>
                </div>

                {agentMe?.rejectionReason && (
                  <div className="rounded-xl bg-red-50/70 border border-red-200 p-4 text-sm text-red-800 font-semibold">
                    سبب الرفض: {agentMe.rejectionReason}
                  </div>
                )}

                {!canReapply && agentMe?.reapplyEligibleAt ? (
                  <p className="text-sm text-neutral-600 leading-relaxed">
                    يمكنك إعادة تقديم الطلب ابتداءً من تاريخ:{' '}
                    <strong className="font-mono text-neutral-900">
                      {formatIsoDateShort(agentMe.reapplyEligibleAt)}
                    </strong>
                  </p>
                ) : (
                  <div className="pt-2">
                    <Button
                      variant="primary"
                      icon={<RotateCcw size={16} />}
                      onClick={() => setShowReapplyForm(true)}
                    >
                      إعادة تقديم الطلب
                    </Button>
                  </div>
                )}
              </div>
            )}

            {/* ── CASE 3: DEFERRED PROFILE LICENSE VERIFICATION / REAPPLY FORM ── */}
            {showApplicationForm && (
              <div className="bg-white rounded-2xl p-6 sm:p-8 shadow-sm border border-neutral-100 space-y-6">
                <div className="flex items-start justify-between gap-3 flex-wrap">
                  <div>
                    <h2 className="text-xl font-black text-neutral-900">
                      {status === 'rejected'
                        ? 'إعادة توثيق حساب مكتب السفر'
                        : 'توثيق وتفعيل حساب المكتب'}
                    </h2>
                    <p className="text-xs sm:text-sm text-neutral-500 mt-1">
                      أرفق صورة الترخيص لتفعيل الحجز ومراجعة الطلب خلال {config.slaHours} ساعة.
                    </p>
                  </div>
                  {status === 'draft' && (
                    <span className="px-3 py-1 rounded-full bg-amber-50 text-amber-700 border border-amber-200 text-xs font-black">
                      بانتظار التوثيق
                    </span>
                  )}
                </div>

                {/* WhatsApp verification gate inside form */}
                {!isWhatsAppVerified || !verifiedWhatsAppPhone ? (
                  <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5 space-y-3">
                    <div className="flex items-start gap-2.5 text-amber-800 text-sm font-bold">
                      <MessageCircle size={18} className="shrink-0 mt-0.5 text-amber-600" />
                      <span>
                        يجب تأكيد رقم الواتساب عبر رمز التحقق (WhatsApp OTP) قبل توثيق حساب المكتب.
                      </span>
                    </div>
                    <Link
                      href={`/${safeLocale}/verify-account?mode=agent&redirect=${encodeURIComponent(
                        `/${safeLocale}/account/agent`
                      )}`}
                    >
                      <Button variant="primary" icon={<MessageCircle size={16} />}>
                        تأكيد رقم الواتساب الآن
                      </Button>
                    </Link>
                  </div>
                ) : (
                  <form onSubmit={handleApplicationSubmit} className="space-y-5">
                    {formError && (
                      <div
                        role="alert"
                        className="flex items-start gap-2.5 bg-red-50 border border-red-200 text-red-700 rounded-xl p-4 text-sm font-semibold"
                      >
                        <AlertCircle size={18} className="shrink-0 mt-0.5 text-red-600" />
                        <div>{formError}</div>
                      </div>
                    )}

                    {/* Read-only Verified Office Summary when coming from draft signup */}
                    {hasSavedDraftOffice ? (
                      <div className="rounded-2xl border border-neutral-200 bg-neutral-50/70 p-4 space-y-3">
                        <div className="flex items-center gap-3">
                          <div className="w-10 h-10 rounded-xl bg-[#1D065C]/10 text-[#1D065C] flex items-center justify-center shrink-0">
                            <Building2 size={20} />
                          </div>
                          <div>
                            <div className="text-sm font-black text-neutral-900">
                              {agentMe?.officeName || officeName}
                            </div>
                            <div className="text-xs text-neutral-500">
                              {[agentMe?.city || city, agentMe?.address || address]
                                .filter(Boolean)
                                .join(' — ')}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center justify-between pt-2.5 border-t border-neutral-200/70 text-xs">
                          <span className="inline-flex items-center gap-1 font-bold text-emerald-700">
                            <CheckCircle2 size={14} /> واتساب موثّق
                          </span>
                          <span dir="ltr" className="font-mono font-bold text-neutral-800">
                            {verifiedWhatsAppPhone}
                          </span>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="flex items-start gap-2.5 bg-[#1D065C]/5 border border-[#1D065C]/20 text-neutral-800 rounded-2xl p-3.5 text-xs font-bold leading-relaxed">
                          <Info size={16} className="shrink-0 mt-0.5 text-[#1D065C]" />
                          <span>
                            حساب الوكيل مخصّص لمكاتب السفر والسياحة وليس للاستخدام الشخصي.
                          </span>
                        </div>

                        <div>
                          <label className="block text-xs font-bold text-neutral-700 mb-1.5">
                            اسم مكتب السفر والسياحة *
                          </label>
                          <input
                            type="text"
                            value={officeName}
                            onChange={(e) => setOfficeName(e.target.value)}
                            placeholder="مثال: مكتب أفق للسفريات والسياحة"
                            required
                            className="w-full rounded-xl border border-neutral-200 bg-neutral-50/50 px-4 py-3 text-sm text-neutral-900 focus:bg-white focus:border-[#1D065C] outline-none"
                          />
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                          <div>
                            <label className="block text-xs font-bold text-neutral-700 mb-1.5">
                              المدينة *
                            </label>
                            <input
                              type="text"
                              value={city}
                              onChange={(e) => setCity(e.target.value)}
                              placeholder="مثال: عدن"
                              required
                              className="w-full rounded-xl border border-neutral-200 bg-neutral-50/50 px-4 py-3 text-sm text-neutral-900 focus:bg-white focus:border-[#1D065C] outline-none"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-bold text-neutral-700 mb-1.5">
                              العنوان *
                            </label>
                            <input
                              type="text"
                              value={address}
                              onChange={(e) => setAddress(e.target.value)}
                              placeholder="الشارع / الحي"
                              required
                              className="w-full rounded-xl border border-neutral-200 bg-neutral-50/50 px-4 py-3 text-sm text-neutral-900 focus:bg-white focus:border-[#1D065C] outline-none"
                            />
                          </div>
                        </div>
                      </>
                    )}

                    {/* Document Type ONLY (no documentNumber) */}
                    <div>
                      <label className="block text-xs font-bold text-neutral-700 mb-1.5">
                        نوع الوثيقة *
                      </label>
                      <select
                        value={documentType}
                        onChange={(e) => setDocumentType(e.target.value)}
                        className="w-full rounded-xl border border-neutral-200 bg-neutral-50/50 px-3.5 py-3 text-sm text-neutral-900 focus:bg-white focus:border-[#1D065C] outline-none"
                      >
                        {currentDocOptions.map((opt) => (
                          <option key={opt.code} value={opt.code}>
                            {isEn ? opt.labelEn : opt.labelAr}
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* Mandatory License Photo Upload */}
                    <div>
                      <label className="block text-xs font-bold text-neutral-700 mb-1.5">
                        صورة الترخيص *
                      </label>
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        onChange={handleDocumentChange}
                        className="hidden"
                      />
                      {!documentDataUrl ? (
                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          disabled={processingDoc}
                          className="w-full flex items-center gap-3 p-4 rounded-2xl border-2 border-dashed border-neutral-300 hover:border-[#1D065C] bg-neutral-50/60 transition-all text-start cursor-pointer"
                        >
                          <div className="w-11 h-11 rounded-xl bg-[#1D065C]/10 text-[#1D065C] flex items-center justify-center shrink-0">
                            <Upload size={20} />
                          </div>
                          <div>
                            <div className="text-sm font-bold text-neutral-900">
                              {processingDoc
                                ? 'جارٍ تجهيز الصورة...'
                                : 'اضغط لرفع صورة واضحة للترخيص'}
                            </div>
                            <div className="text-xs text-neutral-500">
                              JPG / PNG / WebP — الحد الأقصى 5 ميجابايت
                            </div>
                          </div>
                        </button>
                      ) : (
                        <div className="flex items-center justify-between gap-3 p-3.5 rounded-2xl border border-emerald-200 bg-emerald-50/60">
                          <div className="flex items-center gap-3 min-w-0">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={documentDataUrl}
                              alt="Document preview"
                              className="w-14 h-14 rounded-xl object-cover border border-emerald-200 shrink-0"
                            />
                            <div className="min-w-0">
                              <div className="text-sm font-bold text-emerald-800">
                                تم إرفاق صورة الترخيص
                              </div>
                              <div className="text-xs text-neutral-500 truncate">
                                {documentFileName}
                              </div>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setDocumentDataUrl(null);
                              setDocumentFileName('');
                              if (fileInputRef.current) fileInputRef.current.value = '';
                            }}
                            className="p-2 rounded-xl text-red-600 hover:bg-red-50 transition-colors cursor-pointer"
                            aria-label="حذف الصورة"
                          >
                            <Trash2 size={18} />
                          </button>
                        </div>
                      )}
                    </div>

                    <Button
                      type="submit"
                      variant="primary"
                      size="lg"
                      fullWidth
                      loading={submitting}
                      disabled={submitting || processingDoc}
                    >
                      {status === 'rejected'
                        ? 'إعادة إرسال التوثيق للمراجعة'
                        : 'إرسال للتوثيق والمراجعة'}
                    </Button>
                  </form>
                )}
              </div>
            )}

            {/* ── CASE 4: NOT AN AGENT & FEATURE DISABLED ── */}
            {!isAgent && !config.enabled && (
              <div className="bg-white rounded-2xl p-8 shadow-sm border border-neutral-100 text-center space-y-4">
                <div className="w-14 h-14 rounded-2xl bg-neutral-100 text-neutral-500 flex items-center justify-center mx-auto">
                  <Briefcase size={26} />
                </div>
                <h2 className="text-lg font-black text-neutral-900">
                  برنامج وكلاء السفر غير متاح حالياً
                </h2>
                <p className="text-sm text-neutral-500 max-w-md mx-auto">
                  لا يملك هذا الحساب صفة وكيل سفر حالياً، وتسجيل الوكلاء الجدد غير مفعّل في الوقت الراهن.
                </p>
                <Link href={`/${safeLocale}/account/profile`}>
                  <Button variant="primary">العودة للملف الشخصي</Button>
                </Link>
              </div>
            )}

            {/* ── CASE 5: APPROVED OR SUSPENDED — READ-ONLY "حجوزاتي وعمولاتي" ── */}
            {showCommissionsView && (
              <>
                {status === 'suspended' && (
                  <div className="flex items-start gap-3 bg-red-50 border border-red-200 text-red-800 rounded-2xl p-4 text-sm font-semibold">
                    <ShieldAlert size={20} className="shrink-0 mt-0.5 text-red-600" />
                    <div>
                      حساب الوكالة موقوف حالياً ولا يمكن إنشاء حجوزات جديدة. يمكنك متابعة سجل حجوزاتك وعمولاتك السابقة فقط.
                    </div>
                  </div>
                )}

                {commissionsError && (
                  <div className="flex items-start gap-3 bg-red-50 border border-red-200 text-red-700 rounded-2xl p-4 text-sm font-semibold">
                    <AlertCircle size={18} className="shrink-0 mt-0.5" />
                    <div>{commissionsError}</div>
                  </div>
                )}

                {/* Currency-Separated Balances */}
                <div className="bg-white rounded-2xl p-5 sm:p-6 shadow-sm border border-neutral-100 space-y-4">
                  <div>
                    <h2 className="text-base sm:text-lg font-black text-neutral-900 flex items-center gap-2">
                      <Coins size={18} className="text-[#1D065C]" />
                      ملخص الأرصدة حسب العملة
                    </h2>
                    <p className="text-xs text-neutral-500 mt-0.5">
                      تُعرض كل عملة بشكل مستقل تماماً دون جمع العملات المختلفة.
                    </p>
                  </div>

                  {balancesList.length === 0 ? (
                    <div className="rounded-xl bg-neutral-50 border border-neutral-200/70 p-6 text-center text-sm text-neutral-500">
                      لا توجد أرصدة عمولات مسجّلة حتى الآن.
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {balancesList.map((b) => (
                        <div
                          key={b.currencyCode}
                          className="rounded-2xl border border-neutral-200/80 bg-[#F8F9FC] p-4 space-y-3"
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-sm font-black text-[#1D065C]">
                              {getAgentCurrencyLabel(b.currencyCode, safeLocale)}
                            </span>
                            <span className="text-xs font-bold text-neutral-500">
                              {b.bookingsCount} حجز
                            </span>
                          </div>
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                            <div className="rounded-xl bg-white border border-neutral-100 p-3">
                              <div className="text-[11px] text-neutral-400 font-semibold">
                                قيد الإقامة / معلّقة
                              </div>
                              <div className="text-sm font-black text-neutral-900 mt-1">
                                {formatAgentMinorAmount(
                                  b.pendingMinor,
                                  b.currencyCode,
                                  safeLocale,
                                  b.minorUnitScale
                                )}
                              </div>
                            </div>
                            <div className="rounded-xl bg-white border border-neutral-100 p-3">
                              <div className="text-[11px] text-neutral-400 font-semibold">
                                بانتظار الاعتماد
                              </div>
                              <div className="text-sm font-black text-amber-600 mt-1">
                                {formatAgentMinorAmount(
                                  b.eligibleMinor,
                                  b.currencyCode,
                                  safeLocale,
                                  b.minorUnitScale
                                )}
                              </div>
                            </div>
                            <div className="rounded-xl bg-white border border-neutral-100 p-3">
                              <div className="text-[11px] text-neutral-400 font-semibold">
                                معتمدة للصرف
                              </div>
                              <div className="text-sm font-black text-[#1D065C] mt-1">
                                {formatAgentMinorAmount(
                                  b.approvedMinor,
                                  b.currencyCode,
                                  safeLocale,
                                  b.minorUnitScale
                                )}
                              </div>
                            </div>
                            <div className="rounded-xl bg-white border border-neutral-100 p-3">
                              <div className="text-[11px] text-neutral-400 font-semibold">
                                تم صرفها
                              </div>
                              <div className="text-sm font-black text-emerald-600 mt-1">
                                {formatAgentMinorAmount(
                                  b.paidMinor,
                                  b.currencyCode,
                                  safeLocale,
                                  b.minorUnitScale
                                )}
                              </div>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Approved-only Bank Account ("الحساب البنكي") protected by WhatsApp OTP */}
                {status === 'approved' && (
                  <div className="bg-white rounded-2xl p-5 sm:p-6 shadow-sm border border-neutral-100 space-y-4">
                    <div className="flex items-center justify-between gap-3 flex-wrap">
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-xl bg-[#1D065C]/10 text-[#1D065C] flex items-center justify-center shrink-0">
                          <Landmark size={19} />
                        </div>
                        <div>
                          <h2 className="text-base font-black text-neutral-900">الحساب البنكي</h2>
                          <p className="text-xs text-neutral-500">
                            {agentMe?.hasPayoutProfile
                              ? 'بيانات الحساب البنكي مسجّلة ومشفّرة بشكل مستقل.'
                              : 'أضف بيانات الحساب البنكي لاستلام المستحقات (يتطلب تأكيد واتساب).'}
                          </p>
                        </div>
                      </div>
                      <Button
                        type="button"
                        variant={bankFormOpen ? 'outline' : 'primary'}
                        size="sm"
                        onClick={() => {
                          setBankError('');
                          setBankSuccess('');
                          setBankFormOpen((v) => !v);
                        }}
                      >
                        {bankFormOpen
                          ? 'إغلاق'
                          : agentMe?.hasPayoutProfile
                            ? 'تحديث الحساب البنكي'
                            : 'إضافة الحساب البنكي'}
                      </Button>
                    </div>

                    {bankSuccess && (
                      <div className="rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 px-4 py-3 text-xs font-bold">
                        {bankSuccess}
                      </div>
                    )}

                    {bankFormOpen && (
                      <form onSubmit={handleSaveBankAccount} className="space-y-3 pt-2 border-t border-neutral-100">
                        {bankError && (
                          <div className="rounded-xl bg-red-50 border border-red-200 text-red-700 px-4 py-3 text-xs font-bold">
                            {bankError}
                          </div>
                        )}
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div>
                            <label className="block text-xs font-bold text-neutral-700 mb-1">
                              البنك / وسيلة الاستلام
                            </label>
                            <select
                              value={bankMethodCode}
                              onChange={(e) => setBankMethodCode(e.target.value)}
                              className="w-full rounded-xl border border-neutral-200 bg-neutral-50 px-3 py-2.5 text-sm text-neutral-900"
                            >
                              {config.payoutMethods.map((m) => (
                                <option key={m.code} value={m.code}>
                                  {isEn ? m.labelEn : m.labelAr}
                                </option>
                              ))}
                            </select>
                          </div>
                          {bankMethodCode === 'other' && (
                            <div>
                              <label className="block text-xs font-bold text-neutral-700 mb-1">
                                اسم البنك أو الصرافة
                              </label>
                              <input
                                type="text"
                                value={bankMethodCustom}
                                onChange={(e) => setBankMethodCustom(e.target.value)}
                                placeholder="مثال: صرافة محلية"
                                className="w-full rounded-xl border border-neutral-200 bg-neutral-50 px-3 py-2.5 text-sm text-neutral-900"
                              />
                            </div>
                          )}
                          <div>
                            <label className="block text-xs font-bold text-neutral-700 mb-1">
                              رقم الحساب البنكي / المحفظة
                            </label>
                            <input
                              type="text"
                              value={bankAccountNumber}
                              onChange={(e) => setBankAccountNumber(e.target.value)}
                              placeholder="أدخل رقم الحساب"
                              required
                              className="w-full rounded-xl border border-neutral-200 bg-neutral-50 px-3 py-2.5 text-sm text-neutral-900"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-bold text-neutral-700 mb-1">
                              اسم صاحب الحساب (المستفيد)
                            </label>
                            <input
                              type="text"
                              value={bankBeneficiaryName}
                              onChange={(e) => setBankBeneficiaryName(e.target.value)}
                              placeholder="الاسم المسجل على الحساب"
                              className="w-full rounded-xl border border-neutral-200 bg-neutral-50 px-3 py-2.5 text-sm text-neutral-900"
                            />
                          </div>
                        </div>

                        {bankOtpSent && (
                          <div>
                            <label className="block text-xs font-bold text-[#1D065C] mb-1">
                              رمز التحقق المرسل عبر واتساب (6 أرقام)
                            </label>
                            <input
                              type="text"
                              inputMode="numeric"
                              maxLength={6}
                              value={bankOtpCode}
                              onChange={(e) => setBankOtpCode(e.target.value)}
                              placeholder="000000"
                              dir="ltr"
                              className="w-full sm:w-52 rounded-xl border border-[#1D065C]/40 bg-white px-4 py-2.5 text-sm font-mono font-bold tracking-widest"
                            />
                          </div>
                        )}

                        <div className="pt-1">
                          {!bankOtpSent ? (
                            <Button
                              type="button"
                              variant="primary"
                              loading={bankBusy}
                              onClick={() => void handleRequestBankOtp()}
                            >
                              إرسال رمز التحقق عبر واتساب
                            </Button>
                          ) : (
                            <Button type="submit" variant="primary" loading={bankBusy}>
                              حفظ الحساب البنكي
                            </Button>
                          )}
                        </div>
                      </form>
                    )}
                  </div>
                )}

                {/* Ledger Tabs */}
                <div className="bg-white rounded-2xl p-5 sm:p-6 shadow-sm border border-neutral-100 space-y-4">
                  <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-neutral-100">
                    <button
                      type="button"
                      onClick={() => setActiveLedgerTab('items')}
                      className={`py-2.5 px-3 rounded-lg text-xs sm:text-sm font-black transition-all cursor-pointer ${
                        activeLedgerTab === 'items'
                          ? 'bg-[#1D065C] text-white shadow-sm'
                          : 'text-neutral-600 hover:text-neutral-900'
                      }`}
                    >
                      الحجوزات والعمولات ({commissions?.items?.length || 0})
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveLedgerTab('payouts')}
                      className={`py-2.5 px-3 rounded-lg text-xs sm:text-sm font-black transition-all cursor-pointer ${
                        activeLedgerTab === 'payouts'
                          ? 'bg-[#1D065C] text-white shadow-sm'
                          : 'text-neutral-600 hover:text-neutral-900'
                      }`}
                    >
                      سجل الدفعات ({commissions?.payouts?.length || 0})
                    </button>
                  </div>

                  {activeLedgerTab === 'items' ? (
                    (commissions?.items?.length || 0) === 0 ? (
                      <div className="py-10 text-center text-sm text-neutral-500">
                        لم تُسجَّل حجوزات وكيل بعد.
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {commissions!.items.map((item) => {
                          const badge = getCommissionStatusBadge(item.status, isEn);
                          const displayCommMinor =
                            item.status === 'forfeited'
                              ? 0
                              : item.commissionAmountMinor > 0
                                ? item.commissionAmountMinor
                                : item.expectedAgentCommissionMinor;
                          const isActual =
                            item.status === 'pending_approval' ||
                            item.status === 'approved' ||
                            item.status === 'paid';

                          return (
                            <div
                              key={item.bookingNumber}
                              className="rounded-xl border border-neutral-200/80 p-4 space-y-3 hover:border-[#1D065C]/30 transition-colors"
                            >
                              <div className="flex items-start justify-between gap-2 flex-wrap">
                                <div>
                                  <div className="text-sm font-black text-neutral-900">
                                    {item.hotelNameAr || 'حجز فندقي'}
                                  </div>
                                  <div className="text-xs text-neutral-500 flex items-center gap-2 mt-0.5 flex-wrap">
                                    <span className="font-mono font-bold text-neutral-700">
                                      #{item.bookingNumber}
                                    </span>
                                    {item.checkInAdenDate && (
                                      <span className="inline-flex items-center gap-1">
                                        <Calendar size={12} />
                                        {item.checkInAdenDate} → {item.checkOutAdenDate}
                                      </span>
                                    )}
                                  </div>
                                </div>
                                <span
                                  className={`px-2.5 py-1 rounded-full text-[11px] font-bold border ${badge.cls}`}
                                >
                                  {badge.label}
                                </span>
                              </div>

                              <div className="flex items-center justify-between pt-2.5 border-t border-neutral-100 text-xs sm:text-sm">
                                <div>
                                  <span className="text-neutral-400 block text-[11px]">
                                    إجمالي الحجز
                                  </span>
                                  <span className="font-bold text-neutral-800">
                                    {formatAgentMinorAmount(
                                      item.bookingTotalMinor,
                                      item.currencyCode,
                                      safeLocale,
                                      item.minorUnitScale
                                    )}
                                  </span>
                                </div>
                                <div className="text-end">
                                  <span className="text-neutral-400 block text-[11px]">
                                    {isActual ? 'عمولتك المستحقة/المعتمدة' : 'العمولة التقديرية'}
                                  </span>
                                  <span
                                    className={`font-black ${
                                      item.status === 'forfeited'
                                        ? 'text-red-600'
                                        : 'text-[#1D065C]'
                                    }`}
                                  >
                                    {formatAgentMinorAmount(
                                      displayCommMinor,
                                      item.currencyCode,
                                      safeLocale,
                                      item.minorUnitScale
                                    )}
                                  </span>
                                </div>
                              </div>

                              {item.forfeitReason && (
                                <div className="text-xs text-red-600 font-semibold">
                                  السبب: {getForfeitReasonLabel(item.forfeitReason, isEn)}
                                </div>
                              )}
                              {item.payoutId && (
                                <div className="text-xs text-emerald-700 font-semibold">
                                  رقم دفعة الصرف: <span className="font-mono">{item.payoutId}</span>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )
                  ) : (commissions?.payouts?.length || 0) === 0 ? (
                    <div className="py-10 text-center text-sm text-neutral-500">
                      لا توجد دفعات صرف مسجّلة حتى الآن.
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {commissions!.payouts.map((p) => (
                        <div
                          key={p.payoutId}
                          className="rounded-xl border border-neutral-200/80 p-4 space-y-2"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono font-black text-sm text-neutral-900">
                              {p.payoutId}
                            </span>
                            <span className="font-black text-sm text-emerald-600">
                              {formatAgentMinorAmount(
                                p.totalAmountMinor,
                                p.currencyCode,
                                safeLocale,
                                p.minorUnitScale
                              )}
                            </span>
                          </div>
                          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-neutral-500">
                            <span>الفترة: {p.periodMonth}</span>
                            <span>عدد العمولات: {p.commissionsCount}</span>
                            <span>التاريخ: {formatIsoDateShort(p.paidAt)}</span>
                          </div>
                          {p.transferReference && (
                            <div className="text-xs font-bold text-neutral-700">
                              مرجع الحوالة: <span className="font-mono">{p.transferReference}</span>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
