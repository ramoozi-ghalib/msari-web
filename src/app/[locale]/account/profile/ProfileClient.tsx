'use client';

import { useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { User, Mail, Phone, LogOut, BookOpen, Heart, Hotel, ChevronLeft, Briefcase, Building2, MapPin } from 'lucide-react';
import { signOut } from 'next-auth/react';
import type { AuthenticatedUser } from '@/lib/session';
import {
  canViewAgentCommissionsStatus,
  getAgentTierLabel,
  type TravelAgentMe,
} from '@/lib/travel-agents';

interface ProfileClientProps {
  user: AuthenticatedUser;
  locale: string;
  agentMe?: TravelAgentMe | null;
  agentSignupEnabled?: boolean;
}

export default function ProfileClient({
  user,
  locale,
  agentMe = null,
  agentSignupEnabled = false,
}: ProfileClientProps) {
  const [loggingOut, setLoggingOut] = useState(false);
  const [imageError, setImageError] = useState(false);

  const handleLogout = async () => {
    setLoggingOut(true);
    await signOut({ callbackUrl: `/${locale}` });
  };

  const isTravelAgent = Boolean(agentMe?.isAgent);
  const canViewCommissions = isTravelAgent && canViewAgentCommissionsStatus(agentMe?.status);
  const officeName = isTravelAgent ? (agentMe?.officeName || '').trim() : '';
  const managerName = (agentMe?.fullName || user?.name || '').trim() || 'لم يُحدد';
  const officeLocation = isTravelAgent
    ? [agentMe?.city, agentMe?.address]
        .map((v) => (v || '').trim())
        .filter(Boolean)
        .join(' — ')
    : '';

  const name = (isTravelAgent && officeName) || user?.name || user?.email || 'المستخدم';
  const email = user?.email || 'لم يُحدد';
  const phone = user?.phone || 'لم يُضَف بعد';
  const userImage = (!imageError && user?.image && typeof user.image === 'string' && user.image.startsWith('http')) ? user.image : null;

  const initials = name
    .split(' ')
    .filter(Boolean)
    .map((w) => w[0])
    .join('')
    .slice(0, 2)
    .toUpperCase() || 'U';

  const navItems = [
    { icon: User, label: 'الملف الشخصي', href: `/${locale}/account/profile`, active: true },
    { icon: BookOpen, label: 'حجوزاتي', href: `/${locale}/account/bookings`, active: false },
    ...(isTravelAgent
      ? [
          {
            icon: Briefcase,
            label: canViewCommissions ? 'حجوزاتي وعمولاتي' : 'حساب وكيل السفر',
            href: `/${locale}/account/agent`,
            active: false,
          },
        ]
      : []),
    { icon: Heart, label: 'المفضلة', href: `/${locale}/favorites`, active: false },
  ];

  return (
    <div className="min-h-screen bg-[#F8F9FC]">
      {/* ── 1. HERO HEADER ── */}
      <section className="bg-gradient-to-r from-[#1D065C] via-[#23096E] to-[#2E0D80] pt-24 pb-10 sm:pt-28 sm:pb-14 text-white border-b border-white/10">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-center gap-4 sm:gap-6">
            {/* Avatar Box (Profile Image or Initials) */}
            <div className="relative w-16 h-16 sm:w-20 sm:h-20 bg-white/15 border-2 border-white/30 rounded-2xl flex items-center justify-center text-white text-2xl sm:text-3xl font-black shadow-inner shrink-0 overflow-hidden">
              {userImage ? (
                <Image
                  src={userImage}
                  alt={name}
                  fill
                  className="object-cover"
                  sizes="(max-width: 640px) 64px, 80px"
                  onError={() => setImageError(true)}
                  unoptimized
                  priority
                />
              ) : (
                <span>{initials}</span>
              )}
            </div>

            {/* Name & Email */}
            <div className="min-w-0 flex-1">
              <h1 className="text-lg sm:text-xl lg:text-2xl font-bold text-white mb-1 truncate">{name}</h1>
              <p className="text-white/80 text-xs sm:text-sm font-medium truncate">{email}</p>
            </div>
          </div>
        </div>
      </section>

      {/* ── 2. MOBILE HORIZONTAL SEGMENTED TABS ── */}
      <div className="lg:hidden max-w-6xl mx-auto px-4 pt-4 mb-2">
        <div className="bg-white rounded-2xl p-1.5 shadow-sm border border-neutral-100 flex items-center gap-1">
          {navItems.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className={`flex-1 flex items-center justify-center gap-1.5 py-2.5 px-2 rounded-xl text-xs font-bold transition-all text-center ${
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

      {/* ── 3. MAIN CONTENT CONTAINER ── */}
      <section className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-4 sm:py-8">
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 sm:gap-8 items-start">
          
          {/* ═══ DESKTOP SIDEBAR ═══ */}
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

              <div className="border-t border-neutral-100 mt-4 pt-4">
                <button
                  onClick={handleLogout}
                  disabled={loggingOut}
                  className="flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-bold text-red-600 hover:bg-red-50 w-full transition-colors disabled:opacity-50 cursor-pointer"
                >
                  <LogOut size={18} />
                  <span>{loggingOut ? 'جاري تسجيل الخروج...' : 'تسجيل الخروج'}</span>
                </button>
              </div>
            </div>
          </aside>

          {/* ═══ MAIN CONTENT AREA (Visible on both Mobile and Desktop) ═══ */}
          <div className="w-full lg:col-span-2 space-y-6">
            {/* Travel Agent Status Banner (ONLY shown for Travel Agent accounts — hidden for regular users) */}
            {isTravelAgent && agentMe && (
              <Link
                href={`/${locale}/account/agent`}
                className="flex items-center justify-between gap-4 p-5 rounded-2xl bg-white border border-[#1D065C]/25 shadow-sm hover:border-[#1D065C]/50 hover:shadow-md transition-all group"
              >
                <div className="flex items-center gap-3.5 min-w-0">
                  <div className="w-12 h-12 rounded-2xl bg-[#1D065C]/10 text-[#1D065C] flex items-center justify-center shrink-0">
                    <Briefcase size={22} />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-black text-sm sm:text-base text-neutral-900">
                        {canViewCommissions ? 'حجوزاتي وعمولاتي' : 'حساب وكيل السفر'}
                      </span>
                      <span
                        className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full ${
                          agentMe.status === 'approved'
                            ? 'bg-emerald-50 text-emerald-700'
                            : agentMe.status === 'draft' || agentMe.status === 'pending_review'
                              ? 'bg-amber-50 text-amber-700'
                              : 'bg-red-50 text-red-700'
                        }`}
                      >
                        {agentMe.status === 'approved'
                          ? 'معتمد'
                          : agentMe.status === 'draft'
                            ? 'بانتظار توثيق الحساب'
                            : agentMe.status === 'pending_review'
                              ? 'قيد المراجعة'
                              : agentMe.status === 'rejected'
                                ? 'مرفوض'
                                : 'موقوف'}
                      </span>
                    </div>
                    <p className="text-xs text-neutral-500 truncate mt-0.5">
                      {getAgentTierLabel(agentMe.agentTier, locale)}
                      {agentMe.officeName ? ` • ${agentMe.officeName}` : ''}
                    </p>
                  </div>
                </div>
                <ChevronLeft
                  size={18}
                  className="text-neutral-400 group-hover:text-[#1D065C] group-hover:-translate-x-0.5 transition-all shrink-0"
                />
              </Link>
            )}

            {/* 1. Office / Personal Information Card */}
            <div className="bg-white rounded-2xl p-5 sm:p-7 shadow-sm border border-neutral-100">
              <div className="mb-5 pb-4 border-b border-neutral-100">
                <h2 className="text-base sm:text-lg font-black text-neutral-900">
                  {isTravelAgent ? 'بيانات المكتب' : 'المعلومات الشخصية'}
                </h2>
              </div>

              <div className="space-y-3 sm:space-y-3.5">
                {isTravelAgent ? (
                  <>
                    {/* 1. Office Name */}
                    <div className="flex items-center gap-3.5 p-3.5 rounded-xl bg-[#F8F9FC] border border-neutral-100">
                      <div className="w-10 h-10 bg-[#1D065C]/10 text-[#1D065C] rounded-xl flex items-center justify-center shrink-0">
                        <Building2 size={18} />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="text-[11px] text-neutral-400 font-semibold mb-0.5">اسم المكتب</div>
                        <div className="text-neutral-900 font-bold text-sm sm:text-base break-words">
                          {officeName || name}
                        </div>
                      </div>
                    </div>

                    {/* 2. Manager Name */}
                    <div className="flex items-center gap-3.5 p-3.5 rounded-xl bg-[#F8F9FC] border border-neutral-100">
                      <div className="w-10 h-10 bg-[#1D065C]/10 text-[#1D065C] rounded-xl flex items-center justify-center shrink-0">
                        <User size={18} />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="text-[11px] text-neutral-400 font-semibold mb-0.5">اسم المسؤول</div>
                        <div className="text-neutral-900 font-bold text-sm sm:text-base break-words">
                          {managerName}
                        </div>
                      </div>
                    </div>

                    {/* 3. City & Address */}
                    {officeLocation && (
                      <div className="flex items-center gap-3.5 p-3.5 rounded-xl bg-[#F8F9FC] border border-neutral-100">
                        <div className="w-10 h-10 bg-[#1D065C]/10 text-[#1D065C] rounded-xl flex items-center justify-center shrink-0">
                          <MapPin size={18} />
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="text-[11px] text-neutral-400 font-semibold mb-0.5">المدينة والعنوان</div>
                          <div className="text-neutral-900 font-bold text-sm sm:text-base break-words">
                            {officeLocation}
                          </div>
                        </div>
                      </div>
                    )}
                  </>
                ) : (
                  /* 1. Full Name (regular user) */
                  <div className="flex items-center gap-3.5 p-3.5 rounded-xl bg-[#F8F9FC] border border-neutral-100">
                    <div className="w-10 h-10 bg-[#1D065C]/10 text-[#1D065C] rounded-xl flex items-center justify-center shrink-0">
                      <User size={18} />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="text-[11px] text-neutral-400 font-semibold mb-0.5">الاسم الكامل</div>
                      <div className="text-neutral-900 font-bold text-sm sm:text-base break-words">{name}</div>
                    </div>
                  </div>
                )}

                {/* Email */}
                <div className="flex items-center gap-3.5 p-3.5 rounded-xl bg-[#F8F9FC] border border-neutral-100">
                  <div className="w-10 h-10 bg-[#1D065C]/10 text-[#1D065C] rounded-xl flex items-center justify-center shrink-0">
                    <Mail size={18} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="text-[11px] text-neutral-400 font-semibold mb-0.5">البريد الإلكتروني</div>
                    <div className="text-neutral-900 font-bold text-sm sm:text-base break-words">{email}</div>
                  </div>
                </div>

                {/* Phone / WhatsApp */}
                <div className="flex items-center gap-3.5 p-3.5 rounded-xl bg-[#F8F9FC] border border-neutral-100">
                  <div className="w-10 h-10 bg-[#1D065C]/10 text-[#1D065C] rounded-xl flex items-center justify-center shrink-0">
                    <Phone size={18} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="text-[11px] text-neutral-400 font-semibold mb-0.5">رقم الهاتف / الواتساب</div>
                    <div className="text-neutral-900 font-bold text-sm sm:text-base break-words" dir="ltr" style={{ textAlign: 'right' }}>
                      {phone}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* 2. Quick Actions Card */}
            <div className="bg-white rounded-2xl p-5 sm:p-7 shadow-sm border border-neutral-100">
              <h2 className="text-base sm:text-lg font-black text-neutral-900 mb-4">إجراءات سريعة</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <Link
                  href={`/${locale}/account/bookings`}
                  className="flex items-center justify-between p-4 rounded-xl border border-neutral-200/80 hover:border-[#1D065C]/40 hover:bg-[#1D065C]/5 transition-all group bg-white shadow-xs"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-10 h-10 rounded-xl bg-[#1D065C]/10 text-[#1D065C] flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform">
                      <BookOpen size={19} />
                    </div>
                    <div className="min-w-0">
                      <span className="font-bold text-sm text-neutral-900 block group-hover:text-[#1D065C] truncate">حجوزاتي</span>
                      <span className="text-[11px] text-neutral-400 font-medium truncate block">عرض وإدارة الحجوزات</span>
                    </div>
                  </div>
                  <ChevronLeft size={16} className="text-neutral-400 group-hover:text-[#1D065C] group-hover:-translate-x-0.5 transition-all shrink-0" />
                </Link>

                <Link
                  href={`/${locale}/hotels`}
                  className="flex items-center justify-between p-4 rounded-xl border border-neutral-200/80 hover:border-[#1D065C]/40 hover:bg-[#1D065C]/5 transition-all group bg-white shadow-xs"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-10 h-10 rounded-xl bg-[#1D065C]/10 text-[#1D065C] flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform">
                      <Hotel size={19} />
                    </div>
                    <div className="min-w-0">
                      <span className="font-bold text-sm text-neutral-900 block group-hover:text-[#1D065C] truncate">تصفح الفنادق</span>
                      <span className="text-[11px] text-neutral-400 font-medium truncate block">استكشف أفضل العروض</span>
                    </div>
                  </div>
                  <ChevronLeft size={16} className="text-neutral-400 group-hover:text-[#1D065C] group-hover:-translate-x-0.5 transition-all shrink-0" />
                </Link>

                {/* PM-02: Mid-signup abandonment recovery & upgrade path when Travel Agents feature is ON (zero commission mention) */}
                {agentSignupEnabled && !isTravelAgent && (
                  <Link
                    href={`/${locale}/account/agent`}
                    className="sm:col-span-2 flex items-center justify-between p-4 rounded-xl border border-[#1D065C]/20 hover:border-[#1D065C]/45 hover:bg-[#1D065C]/5 transition-all group bg-[#F8F9FC]"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-xl bg-[#1D065C]/10 text-[#1D065C] flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform">
                        <Briefcase size={19} />
                      </div>
                      <div className="min-w-0">
                        <span className="font-bold text-sm text-neutral-900 block group-hover:text-[#1D065C] truncate">
                          التقديم أو استكمال طلب وكيل سفر
                        </span>
                        <span className="text-[11px] text-neutral-500 font-medium truncate block">
                          (مكتب سفريات / مستقل فرد)
                        </span>
                      </div>
                    </div>
                    <ChevronLeft size={16} className="text-neutral-400 group-hover:text-[#1D065C] group-hover:-translate-x-0.5 transition-all shrink-0" />
                  </Link>
                )}
              </div>
            </div>

            {/* 3. Mobile Logout Button */}
            <div className="lg:hidden pt-2">
              <button
                onClick={handleLogout}
                disabled={loggingOut}
                className="flex items-center justify-center gap-2 p-3.5 rounded-xl text-sm font-bold text-red-600 bg-red-50 hover:bg-red-100 border border-red-200/60 w-full transition-colors disabled:opacity-50 cursor-pointer"
              >
                <LogOut size={17} />
                <span>{loggingOut ? 'جاري تسجيل الخروج...' : 'تسجيل الخروج'}</span>
              </button>
            </div>

          </div>
        </div>
      </section>
    </div>
  );
}
