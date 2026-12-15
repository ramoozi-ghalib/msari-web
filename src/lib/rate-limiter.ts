/**
 * rate-limiter.ts — إعداد تحديد معدل الطلبات باستخدام Upstash Redis.
 *
 * لماذا Upstash؟
 *  - يعمل عبر HTTP (لا TCP) — يدعم Edge Runtime والـ Node.js.
 *  - Serverless-first: لا يحتفظ باتصالات مفتوحة — مناسب لـ Vercel.
 *  - Sliding Window: أدق من Fixed Window ويمنع الهجمات عند حدود النافذة.
 *
 * استراتيجية المفاتيح (Keys):
 *  - تسجيل الدخول: email:ip  ← يمنع الهجوم على حساب معيّن
 *  - تسجيل الدخول: ip        ← يمنع الهجوم السريع عبر تدوير الإيميلات
 *  - إجراءات الأدمين: userId ← يحمي من جلسة مسروقة تُستخدم آلياً
 *  - رفع الملفات: userId     ← يمنع استنزاف Supabase Storage
 */
import { Ratelimit } from '@upstash/ratelimit';
import { Redis } from '@upstash/redis';

// ─── Upstash جاهز؟ ────────────────────────────────────────────────────────────
// Without Upstash the module falls back to a per-instance in-memory sliding
// window (DEGRADED: isolates don't share counters — configure Upstash for
// full distributed enforcement). Nothing passes through unthrottled anymore.
const upstashConfigured =
  !!process.env.UPSTASH_REDIS_REST_URL &&
  !process.env.UPSTASH_REDIS_REST_URL.startsWith('REPLACE_ME') &&
  !!process.env.UPSTASH_REDIS_REST_TOKEN &&
  !process.env.UPSTASH_REDIS_REST_TOKEN.startsWith('REPLACE_ME');

if (!upstashConfigured && process.env.NODE_ENV === 'production') {
  // Production without Upstash = per-instance memory limiting only. Log once
  // at boot so the degraded mode is visible in Vercel logs.
  console.error(
    '[rate-limiter] UPSTASH_REDIS_REST_URL or TOKEN not set in production — ' +
    'using DEGRADED in-memory limiting (per-isolate). Configure Upstash for full protection.'
  );
}

// ─── Fallback Limiter (in-memory sliding window) ────────────────────────────
// Used ONLY when Upstash is not configured. Per-instance memory: on Vercel
// serverless each isolate tracks its own counters, so this is strictly weaker
// than the shared Redis limiter — but it FAILS CLOSED (throttles abuse)
// instead of passing everything through. DEGRADED MODE: configure Upstash
// (UPSTASH_REDIS_REST_URL/TOKEN) for full distributed enforcement.
// NOTE: counters live in module scope; serverless isolates do not share them.
function windowMs(window: `${number} ${'s' | 'm' | 'h' | 'd'}`): number {
  const [n, unit] = window.split(' ');
  const mult = unit === 's' ? 1000 : unit === 'm' ? 60000 : unit === 'h' ? 3600000 : 86400000;
  return Number(n) * mult;
}

class MemorySlidingWindowLimiter {
  private readonly hits = new Map<string, number[]>();
  constructor(
    private readonly window: `${number} ${'s' | 'm' | 'h' | 'd'}`,
    private readonly max: number,
    private readonly prefix: string,
  ) {}

  async limit(key: string) {
    const now = Date.now();
    const span = windowMs(this.window);
    const fullKey = `msari:${this.prefix}:${key}`;
    const arr = this.hits.get(fullKey) ?? [];
    const fresh = arr.filter((t) => now - t < span);
    if (fresh.length >= this.max) {
      this.hits.set(fullKey, fresh);
      // Observable enforcement signal (Vercel logs) — same shape as Upstash path consumers expect (success flag).
      console.warn(
        `[rate-limit] throttled prefix=${this.prefix} key=${key.slice(0, 32)} window=${this.window} max=${this.max}`
      );
      return { success: false, limit: this.max, remaining: 0, reset: 0, pending: Promise.resolve() };
    }
    fresh.push(now);
    // Bound memory: prune idle keys opportunistically.
    if (this.hits.size > 5000) {
      for (const [k, v] of this.hits) {
        if (v.length === 0 || now - v[v.length - 1] > span) this.hits.delete(k);
      }
    }
    this.hits.set(fullKey, fresh);
    return { success: true, limit: this.max, remaining: this.max - fresh.length, reset: 0, pending: Promise.resolve() };
  }
}

// ─── اتصال Redis (مشروط) ──────────────────────────────────────────────────────
// يُنشأ فقط إذا كانت المتغيرات مُضبوطة — يمنع TypeScript error على القيم الفارغة
const redis = upstashConfigured
  ? new Redis({
      url: process.env.UPSTASH_REDIS_REST_URL!,
      token: process.env.UPSTASH_REDIS_REST_TOKEN!,
    })
  : null;

// ─── دالة مساعدة لإنشاء Limiter أو Passthrough ───────────────────────────────
function makeLimiter(
  window: `${number} ${'s' | 'm' | 'h' | 'd'}`,
  max: number,
  prefix: string
): { limit: (key: string) => Promise<{ success: boolean; remaining: number }> } {
  if (!redis) return new MemorySlidingWindowLimiter(window, max, prefix);

  return new Ratelimit({
    redis,
    limiter: Ratelimit.slidingWindow(max, window),
    prefix: `msari:${prefix}`,
    analytics: true, // يُسجِّل في Upstash Dashboard للمراقبة
  });
}

// ─── 1. تحديد محاولات تسجيل الدخول (per email + IP) ─────────────────────────
// الحد: 5 محاولات كل 15 دقيقة — يمنع Brute Force على حساب بعينه
export const loginEmailIpLimiter = makeLimiter('15 m', 5, 'login:email-ip');

// ─── 2. تحديد محاولات تسجيل الدخول (per IP فقط) ─────────────────────────────
// الحد: 20 محاولة كل ساعة — يمنع تدوير الإيميلات لتجاوز الحد الأول
export const loginIpLimiter = makeLimiter('1 h', 20, 'login:ip');

// ─── 3. تحديد إجراءات الأدمين (per userId) ──────────────────────────────────
// الحد: 200 عملية/ساعة — يتيح العمل الطبيعي لكن يوقف الأتمتة المتسارعة
export const adminActionLimiter = makeLimiter('1 h', 200, 'action:admin');

// ─── 4. تحديد رفع الملفات (per userId) ──────────────────────────────────────
// الحد: 30 رفع/ساعة — أقل من العمليات العامة لأن الرفع أكثر تكلفةً
// ─── 4. Booking creation (per caller identity) ───────────────────────────────
// الحد: 10 حجوزات/ساعة للمستخدم العادي و 60 حجز/ساعة لوكيل السفر المعتمد
export const bookingLimiter = makeLimiter('1 h', 10, 'booking:create');
export const agentBookingLimiter = makeLimiter('1 h', 60, 'booking:create:agent');

// ─── 5. تحديد طلبات الـ API العامة (per IP) ──────────────────────────────────
// [FIX H-4] الحد: 60 طلب/دقيقة — يتيح الاستخدام الطبيعي ويوقف الاستنزاف الآلي
// يُستخدم على /api/hotels/[slug] والـ routes العامة الأخرى
export const publicApiLimiter = makeLimiter('1 m', 60, 'api:public');

export const partnerRequestLimiter = makeLimiter('1 h', 5, 'partner:request');

// ─── 6. Travel Agent onboarding & WhatsApp OTP Server Action limiters (CRIT-07) ─
export const agentSignupLimiter = makeLimiter('15 m', 10, 'agent:signup');
export const agentOtpLimiter = makeLimiter('10 m', 10, 'agent:otp');
export const agentApplyLimiter = makeLimiter('1 h', 5, 'agent:apply');



// ─── استجابة الرفض الموحَّدة ─────────────────────────────────────────────────
export const RATE_LIMIT_RESPONSE = {
  success: false as const,
  error: {
    code: 'RATE_LIMITED' as const,
    message: 'تم تجاوز الحد الأقصى للطلبات. يرجى الانتظار قبل المحاولة مجدداً.',
  },
};

// ─── دالة مساعدة لاستخراج IP من الطلب ──────────────────────────────────────
// CRIT-R2-03: Never trust spoofable `cf-connecting-ip` unless explicitly deployed
// behind Cloudflare (`TRUST_CLOUDFLARE_PROXY=true`). On Vercel/Hostinger, prefer
// edge-set `x-vercel-forwarded-for`, then rightmost proxy-appended `x-forwarded-for`.
export function getClientIp(headersList: Headers): string {
  if (process.env.TRUST_CLOUDFLARE_PROXY === 'true') {
    const cfIp = headersList.get('cf-connecting-ip')?.trim();
    if (cfIp) return cfIp;
  }

  const vercelFwd = headersList.get('x-vercel-forwarded-for')?.trim();
  if (vercelFwd) {
    const hops = vercelFwd.split(',').map((s) => s.trim()).filter(Boolean);
    if (hops.length > 0) return hops[hops.length - 1];
  }

  const forwarded = headersList.get('x-forwarded-for');
  if (forwarded) {
    const hops = forwarded.split(',').map((s) => s.trim()).filter(Boolean);
    if (hops.length > 0) {
      return hops[hops.length - 1];
    }
  }

  const realIp = headersList.get('x-real-ip')?.trim();
  if (realIp) return realIp;

  return '127.0.0.1';
}
