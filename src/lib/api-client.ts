/**
 * src/lib/api-client.ts — Centralized API Client for msari_web.
 *
 * SERVER-ONLY (enforced by `server-only` import): carries the static
 * x-api-key. Any client-component import fails the build by design, so the
 * key can never leak into the browser bundle (verified: zero key/header
 * strings in production chunks).
 */

import 'server-only';

import type { Hotel, Room, City, Amenity } from '@/types';
import type {
  TravelAgentConfig,
  TravelAgentMe,
  TravelAgentApplyResult,
  AgentCommissionsSummary,
} from '@/lib/travel-agents';
import { normalizeAddress } from '@/lib/utils';
import { applyPercentageDiscountUsd, buildWebsiteDiscount } from '@/lib/discounts';

export interface ApiResponse<T> {
  success: boolean;
  data?: T;
  error?: {
    code: string;
    message: string;
    fieldErrors?: Record<string, string[]>;
    retryAfterSec?: number;
    reapplyEligibleAt?: string;
  };
}

// ─── API DTOs (Data Transfer Objects) ─────────────────────────────────────────

// Booking DTOs (Phase 4 — Booking API-First)
export interface ApiBookingPreview {
  available: boolean;
  hotelId: string;
  roomId: string;
  nights: number;
  totalUsd: number;
  originalTotalUsd?: number;
  totalInSelectedCurrency: number;
  currency: string;
  displayPrice: number;
  pricePerNightUsd: number;
  originalPricePerNightUsd?: number;
  discountPercent?: number;
  discountAmount?: number;
  discountSource?: 'hotel' | 'global' | null;
  soldOut: boolean;
  activeOverlaps?: number;
  totalRooms?: number;
  availableUnitsCount?: number;
  remainingUnits?: number;
}

export interface ApiBookingCreateResponse {
  id: string;
  bookingNumber: string;
  status: string;
  customerId: string;
  hotel: any;
  room: any;
  stay: {
    fromDate: string;
    toDate: string;
    nightsCount: number;
    guestsCount: number;
  };
  pricing: {
    totalUsd: number;
    selectedCurrencyCode: string;
    totalInSelectedCurrency: number;
  };
  payment: any;
  createdAt: string;
  updatedAt: string;
}

export interface ApiBookingHistoryItem {
  id: string;
  bookingNumber: string;
  status: string;
  createdAt: string;
  updatedAt: string;
  hotel: any;
  room: any;
  stay: any;
  pricing: any;
  payment: any;
  channel: {
    type: string;
    name: string;
    platform: string;
    partnerId: string | null;
  };
  source: string;
  customer: {
    id: string;
    name: string;
    email: string;
    phone: string;
  };
}

export interface ApiBookingHistoryResponse {
  success: boolean;
  count: number;
  nextCursor: string | null;
  data: ApiBookingHistoryItem[];
}

export interface ApiBookingDetail {
  id: string;
  bookingNumber: string;
  status: string;
  customerId: string;
  hotel: any;
  room: any;
  stay: {
    fromDate: string;
    toDate: string;
    nightsCount: number;
    guestsCount: number;
  };
  pricing: any;
  payment: any;
  createdAt: string;
  updatedAt: string;
}

// Legacy API DTOs (for backward compat)
export interface ApiCity {
  id: string;
  nameAr: string;
  nameEn: string;
  imageUrl: string;
  isPopular: boolean;
  updatedAt: string;
}

export interface ApiAmenity {
  iconKey: string;
  label: { ar: string; en: string };
}

export interface ApiHotel {
  id: string;
  destination: string;
  name: { ar: string; en: string };
  address: { ar: string; en: string };
  overview: { ar: string; en: string };
  mainImageUrl: string;
  images: string[];
  amenities: ApiAmenity[];
  policies: string[];
  stars: number;
  price: number;
  discount?: {
    enabled?: boolean;
    percent?: number;
    excludeGlobal?: boolean;
    startAt?: string | null;
    endAt?: string | null;
  } | null;
  discountPercent?: number;
  discountSource?: 'hotel' | 'global' | null;
  discountedDisplayPrice?: number | null;
  isSpecial: boolean;
  isPublished: boolean;
  mapLink: string;
  createdAt: string;
  updatedAt: string;
  isDeleted: boolean;
}

export interface ApiRoom {
  id: string;
  hotelId: string;
  name: { ar: string; en: string };
  description: { ar: string; en: string };
  mainImageUrl: string;
  images: string[];
  features: ApiAmenity[];
  numberOfPersons: number;
  numberOfBeds: number;
  numberOfBathrooms: number;
  numberOfRooms: number;
  availableUnitsCount?: number;
  price: number;
  priceUsd?: number;
  originalPriceUsd?: number;
  discountPercent?: number;
  discountSource?: 'hotel' | 'global' | null;
  isPublished: boolean;
  updatedAt: string;
  isDeleted: boolean;
}

// ─── Mappings ─────────────────────────────────────────────────────────────────

export function generateSlugFromHotel(id: string, nameEn: string): string {
  const idMap: Record<string, string> = {
    'h_movenpick': 'movenpick-hotel-sanaa',
    'h_hilton': 'hilton-sanaa',
    'h_sheraton': 'sheraton-sanaa-resort',
    'h_qamar': 'qamar-aden-hotel',
    'h_saif': 'saif-aden-hotel',
    'h_seyun': 'seyun-almukalla-hotel',
    'h_eastern': 'eastern-taiz-hotel',
    'h_seashore': 'hudaydah-seashore-hotel',
  };

  if (idMap[id]) return idMap[id];
  if (idMap[id.toLowerCase()]) return idMap[id.toLowerCase()];
  
  if (id.includes('-')) return id;

  const processed = (nameEn || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)+/g, '');

  return processed || id.toLowerCase().replace(/[^a-z0-9]+/g, '-');
}

function mapApiAmenityToAmenity(api: any, category: 'general' | 'room' = 'general'): Amenity {
  if (typeof api === 'string') {
    return { id: api, name: api, nameEn: api, icon: api, category };
  }
  const icon = typeof (api?.iconKey || api?.icon || api?.key) === 'string' ? (api?.iconKey || api?.icon || api?.key) : 'check';
  
  const rawName = api?.label?.ar || api?.name || api?.ar || icon;
  const rawNameEn = api?.label?.en || api?.nameEn || api?.en || icon;

  const nameStr = typeof rawName === 'object' && rawName !== null ? (rawName.ar || rawName.en || String(icon)) : String(rawName || icon);
  const nameEnStr = typeof rawNameEn === 'object' && rawNameEn !== null ? (rawNameEn.en || rawNameEn.ar || String(icon)) : String(rawNameEn || icon);

  return {
    id: String(api?.id || icon),
    name: nameStr,
    nameEn: nameEnStr,
    icon: icon,
    category: category,
  };
}

export function mapApiCityToCity(api: any, hotelCount = 0): City {
  return {
    id: api.id,
    name: api.name || api.nameAr || '',
    nameEn: api.nameEn || '',
    governorate: api.name || api.nameAr || '',
    governorateEn: api.nameEn || '',
    image: api.imageUrl || api.image || '',
    hotelCount,
    isActive: true,
  };
}

export function mapApiRoomToRoom(api: any): Room {
  const nameAr = typeof api.name === 'object' && api.name !== null ? (api.name.ar || api.name.en || '') : String(api.name || '');
  const nameEn = typeof api.name === 'object' && api.name !== null ? (api.name.en || api.name.ar || '') : String(api.name || '');
  const descAr = typeof api.description === 'object' && api.description !== null ? (api.description.ar || api.description.en || '') : String(api.description || '');

  const rawFeatures = Array.isArray(api.features) ? api.features : (Array.isArray(api.amenities) ? api.amenities : []);
  const amenities = rawFeatures.map((f: any) => mapApiAmenityToAmenity(f, 'room'));

  const discountPercent = typeof api.discountPercent === 'number' && api.discountPercent > 0
    ? Math.min(90, Math.round(api.discountPercent * 100) / 100)
    : 0;
  const discountSource = api.discountSource === 'hotel' || api.discountSource === 'global'
    ? api.discountSource
    : undefined;
  const rawBasePrice = Number(api.originalPriceUsd ?? api.price ?? api.pricePerNight ?? 0);
  const rawFinalPrice = typeof api.priceUsd === 'number' && api.priceUsd > 0
    ? api.priceUsd
    : (discountPercent > 0 && rawBasePrice > 0
        ? applyPercentageDiscountUsd(rawBasePrice, discountPercent)
        : rawBasePrice);
  const hasDiscount = discountPercent > 0 && rawBasePrice > 0 && rawFinalPrice < rawBasePrice;

  return {
    id: api.id,
    hotelId: api.hotelId,
    name: nameAr || 'غرفة',
    nameEn: nameEn || 'Room',
    description: descAr,
    capacity: Number(api.numberOfPersons || api.capacity || api.maxGuests || 2),
    numberOfBeds: Number(api.numberOfBeds || 1),
    numberOfBathrooms: Number(api.numberOfBathrooms || 1),
    numberOfRooms: Number(api.numberOfRooms || 1),
    availableUnitsCount:
      Number.isFinite(Number(api.availableUnitsCount)) && Number(api.availableUnitsCount) >= 1
        ? Math.min(500, Math.floor(Number(api.availableUnitsCount)))
        : 1,
    area: api.area || api.roomArea || api.space || undefined,
    pricePerNight: rawFinalPrice,
    ...(hasDiscount
      ? {
          originalPricePerNight: rawBasePrice,
          discountPercent,
          discountSource,
        }
      : {}),
    images: api.images && api.images.length > 0 ? api.images : [api.mainImageUrl].filter(Boolean),
    amenities,
    isAvailable: !api.isDeleted && api.isPublished !== false,
  };
}

export function mapApiHotelToHotel(api: ApiHotel, rooms: Room[] = [], cities: City[] = []): Hotel {
  const dest = (api.destination || '').toLowerCase();
  const cityDoc = cities.find((c) =>
    (c.id && c.id.toLowerCase() === dest) ||
    (c.nameEn && c.nameEn.toLowerCase() === dest) ||
    (c.name && c.name.toLowerCase() === dest)
  );

  const cityName = cityDoc?.name || api.destination || '';
  const cityNameEn = cityDoc?.nameEn || api.destination || '';

  const nameAr = typeof api.name === 'object' && api.name !== null ? (api.name.ar || api.name.en || '') : String(api.name || '');
  const nameEn = typeof api.name === 'object' && api.name !== null ? (api.name.en || api.name.ar || '') : String(api.name || '');
  const overviewAr = typeof api.overview === 'object' && api.overview !== null ? (api.overview.ar || api.overview.en || '') : String(api.overview || '');
  const overviewEn = typeof api.overview === 'object' && api.overview !== null ? (api.overview.en || api.overview.ar || '') : String(api.overview || '');
  const addressAr = typeof api.address === 'object' && api.address !== null ? (api.address.ar || api.address.en || '') : String(api.address || '');
  const addressEn = typeof api.address === 'object' && api.address !== null ? (api.address.en || api.address.ar || '') : String(api.address || '');

  const coords = extractCoordinates(api);
  const hotelDiscount = buildWebsiteDiscount(api.discountPercent, api.discountSource, api.discount);
  const basePriceFrom = Number(api.price || 0);
  const discountedPriceFrom = hotelDiscount && basePriceFrom > 0
    ? (typeof api.discountedDisplayPrice === 'number' && api.discountedDisplayPrice > 0 && api.discountedDisplayPrice < basePriceFrom
        ? api.discountedDisplayPrice
        : applyPercentageDiscountUsd(basePriceFrom, hotelDiscount.percentage))
    : basePriceFrom;
  const hasPriceDiscount = Boolean(hotelDiscount && basePriceFrom > 0 && discountedPriceFrom < basePriceFrom);

  return {
    id: api.id,
    name: nameAr,
    nameEn: nameEn,
    slug: generateSlugFromHotel(api.id, nameEn),
    description: overviewAr,
    descriptionEn: overviewEn,
    city: cityName,
    cityEn: cityNameEn,
    governorate: cityName,
    governorateEn: cityNameEn,
    address: addressAr 
      ? normalizeAddress(addressAr, cityName)
      : normalizeAddress(addressEn, cityNameEn, ','),
    lat: coords.lat,
    lng: coords.lng,
    stars: Math.max(1, Math.min(5, api.stars)) as 1 | 2 | 3 | 4 | 5,
    // No fabricated ratings: API returns no guest reviews, so both stay 0
    // until a real reviews system exists. Never display as social proof.
    rating: 0,
    reviewCount: 0,
    priceFrom: hasPriceDiscount ? discountedPriceFrom : basePriceFrom,
    ...(hasPriceDiscount ? { originalPriceFrom: basePriceFrom } : {}),
    currency: 'USD',
    images: api.images && api.images.length > 0 ? api.images : [api.mainImageUrl].filter(Boolean),
    thumbnail: api.mainImageUrl,
    amenities: (api.amenities || []).map((a) => mapApiAmenityToAmenity(a, 'general')),
    rooms,
    ...(hotelDiscount ? { discount: hotelDiscount } : {}),
    isFeatured: api.isSpecial || false,
    isActive: !api.isDeleted && api.isPublished,
    cityId: cityDoc?.id || api.destination,
    policyAr: Array.isArray(api.policies) && api.policies.length > 0
      ? api.policies.map((p: any) => (typeof p === 'object' && p !== null ? (p.ar || p.en || '') : String(p))).filter(Boolean).join('\n')
      : undefined,
    policyEn: Array.isArray(api.policies) && api.policies.length > 0
      ? api.policies.map((p: any) => (typeof p === 'object' && p !== null ? (p.en || p.ar || '') : String(p))).filter(Boolean).join('\n')
      : undefined,
    mapUrl: api.mapLink || undefined,
    createdAt: api.createdAt,
    updatedAt: api.updatedAt,
  };
}

function extractCoordinates(data: any): { lat?: number; lng?: number } {
  if (typeof data?.lat === 'number' && typeof data?.lng === 'number' && !isNaN(data.lat) && !isNaN(data.lng)) {
    return { lat: data.lat, lng: data.lng };
  }
  if (typeof data?.latitude === 'number' && typeof data?.longitude === 'number') {
    return { lat: data.latitude, lng: data.longitude };
  }
  if (data?.location && typeof data.location.latitude === 'number' && typeof data.location.longitude === 'number') {
    return { lat: data.location.latitude, lng: data.location.longitude };
  }
  if (data?.location && typeof data.location._latitude === 'number' && typeof data.location._longitude === 'number') {
    return { lat: data.location._latitude, lng: data.location._longitude };
  }
  if (data?.coordinates && typeof data.coordinates.lat === 'number' && typeof data.coordinates.lng === 'number') {
    return { lat: data.coordinates.lat, lng: data.coordinates.lng };
  }

  const url = data?.mapLink || data?.mapUrl || '';
  if (typeof url === 'string' && url) {
    const matchAt = url.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
    if (matchAt) {
      return { lat: parseFloat(matchAt[1]), lng: parseFloat(matchAt[2]) };
    }
    const matchQ = url.match(/[?&](?:q|query|ll)=(-?\d+\.\d+),(-?\d+\.\d+)/);
    if (matchQ) {
      return { lat: parseFloat(matchQ[1]), lng: parseFloat(matchQ[2]) };
    }
  }

  return {};
}

// ─── API Client ───────────────────────────────────────────────────────────────

class ApiClient {
  private getBaseUrl(): string {
    const envUrl = process.env.NEXT_PUBLIC_API_BASE_URL;
    if (envUrl) return envUrl.replace(/\/$/, '');
    return 'https://us-central1-msariapp-v2.cloudfunctions.net/api/v1';
  }

  private getApiKey(): string {
    if (typeof window !== 'undefined') return '';
    return process.env.MSARI_API_KEY || '';
  }

  private async request<T>(
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
    timeoutMs = 3500
  ): Promise<ApiResponse<T>> {
    const url = `${this.getBaseUrl()}/${path.replace(/^\//, '')}`;

    // User-authenticated calls (explicit Bearer) must NOT carry the static
    // x-api-key: backend treats a PRESENT-but-invalid key as fatal
    // (optionalPartnerCredential rejects), while an ABSENT key is a clean
    // skip. The static key is only for server-to-server sync routes
    // (hotels/cities/rooms), which never send a Bearer token.
    const requestHeaders: Record<string, string> = {
      'Content-Type': 'application/json',
      ...headers,
    };
    if (!requestHeaders['Authorization']) {
      requestHeaders['x-api-key'] = this.getApiKey();
    }

    // Default 3.5s timeout; auth calls pass a longer budget (cold starts +
    // sequential Firebase ops). Prevents hanging the Next.js server/client.
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

    const config: RequestInit = {
      method,
      headers: requestHeaders,
      cache: 'no-store',
      signal: controller.signal,
    };

    if (body) {
      config.body = JSON.stringify(body);
    }

    try {
      const response = await fetch(url, config);
      clearTimeout(timeoutId);
      
      if (!response.ok) {
        let errData;
        try {
          errData = await response.json();
        } catch {
          // No JSON body
        }

        // Backend error shapes:
        //  (a) legacy { error: { code, message } }
        //  (b) flat RFC7807 { type: '.../errors/<code>', title, detail }
        // Support both so server diagnostics (and duplicate-email detection)
        // are never silently swallowed into a generic HTTP_xxx.
        const rfcCode =
          typeof errData?.type === 'string'
            ? errData.type.split('/').pop()
            : undefined;
        let code: string =
          errData?.error?.code || rfcCode || `HTTP_${response.status}`;
        const message: string =
          errData?.error?.message ||
          errData?.detail ||
          errData?.title ||
          `Request failed with status ${response.status}`;

        // Normalize duplicate-email variants so callers can branch on one code.
        // Never collapse phone/document uniqueness errors into DUPLICATE_EMAIL.
        if (
          code !== 'DUPLICATE_EMAIL' &&
          code !== 'phone-already-registered' &&
          code !== 'document-already-registered' &&
          /already in use|EMAIL_EXISTS|DUPLICATE|P2002|email-already/i.test(
            `${code} ${message}`
          )
        ) {
          code = 'DUPLICATE_EMAIL';
        }

        return {
          success: false,
          error: {
            code,
            message,
            fieldErrors: errData?.error?.fieldErrors,
            retryAfterSec:
              typeof errData?.retryAfterSec === 'number'
                ? errData.retryAfterSec
                : undefined,
            reapplyEligibleAt:
              typeof errData?.reapplyEligibleAt === 'string'
                ? errData.reapplyEligibleAt
                : undefined,
          },
        };
      }

      const data = await response.json();
      return {
        success: true,
        data: data as T,
      };
    } catch (error: any) {
      clearTimeout(timeoutId);
      if (error.name === 'AbortError') {
        console.warn(`[API CLIENT TIMEOUT] ${method} ${url}: Request timed out after ${timeoutMs}ms.`);
      } else {
        console.error(`[API CLIENT ERROR] ${method} ${url}:`, error);
      }
      return {
        success: false,
        error: {
          code: error.name === 'AbortError' ? 'TIMEOUT_ERROR' : 'NETWORK_ERROR',
          message: error.name === 'AbortError' ? 'Request timed out.' : (error.message || 'Network error occurred.'),
        },
      };
    }
  }

  public get<T>(path: string, headers?: Record<string, string>, timeoutMs = 3500) {
    return this.request<T>('GET', path, undefined, headers, timeoutMs);
  }

  public post<T>(path: string, body?: unknown, headers?: Record<string, string>, timeoutMs = 3500) {
    return this.request<T>('POST', path, body, headers, timeoutMs);
  }

  public patch<T>(path: string, body?: unknown, headers?: Record<string, string>, timeoutMs = 3500) {
    return this.request<T>('PATCH', path, body, headers, timeoutMs);
  }

  public put<T>(path: string, body?: unknown, headers?: Record<string, string>, timeoutMs = 3500) {
    return this.request<T>('PUT', path, body, headers, timeoutMs);
  }

  public delete<T>(path: string, headers?: Record<string, string>, timeoutMs = 3500) {
    return this.request<T>('DELETE', path, undefined, headers, timeoutMs);
  }

  // ─── Authentication API ─────────────────────────────────────────────────────

  public async loginUser(email: string, password: string): Promise<ApiResponse<{
    id: string;
    email: string;
    name: string;
    phone?: string;
    image?: string;
    token?: string;
    refreshToken?: string;
    isVerified: boolean;
    pendingPhone?: string;
  }>> {
    const res = await this.post<{
      uid: string;
      email: string;
      token: string;
      refreshToken?: string;
    }>('/auth/login', { email, password }, undefined, 15000);

    if (!res.success || !res.data) {
      return { success: false, error: res.error };
    }

    // Call /me to get name, photo, verification state and Firestore user details
    const meRes = await this.get<{
      uid: string;
      firstName?: string;
      lastName?: string;
      name?: string;
      email?: string;
      phoneNumber?: string;
      pendingPhone?: string;
      isVerified?: boolean;
      otpPending?: boolean;
      photoUrl?: string;
      photoURL?: string;
      profileImageUrl?: string;
      avatarUrl?: string;
      image?: string;
      profilePicture?: string;
    }>('/me', { Authorization: `Bearer ${res.data.token}` }, 10000);

    // Deep unwrap for /me response structure (whether nested under data, user, customer, profile or flat)
    const rawMe = meRes.success && meRes.data ? (meRes.data as any) : null;
    const me = rawMe?.user || rawMe?.customer || rawMe?.profile || rawMe?.data || rawMe;

    const firstName = me?.firstName || me?.first_name || '';
    const lastName = me?.lastName || me?.last_name || '';
    const fullName = `${firstName} ${lastName}`.trim();
    const name = me ? (me.name || me.displayName || (fullName.length > 0 ? fullName : '') || me.email?.split('@')[0] || 'المستخدم') : 'المستخدم';
    const phone = me ? (me.phoneNumber || me.phone_number || me.phone || me.mobile || '') : '';
    const image = me ? (me.profileImageUrl || me.profile_image_url || me.photoURL || me.photoUrl || me.avatarUrl || me.avatar_url || me.image || me.profilePicture || me.avatar || me.picture || '') : '';
    const isVerified =
      typeof me?.isVerified === 'boolean'
        ? me.isVerified
        : me?.otpPending === true
          ? false
          : true;
    const pendingPhone = me?.pendingPhone || '';

    return {
      success: true,
      data: {
        id: res.data.uid,
        email: res.data.email,
        name,
        phone,
        image,
        token: res.data.token,
        refreshToken: res.data.refreshToken,
        isVerified,
        pendingPhone,
      },
    };
  }

  /**
   * Fetch authoritative profile and verification state for the signed-in user.
   * Calls GET /v1/me with a 10s cold-start budget.
   */
  public async getMe(authToken: string): Promise<ApiResponse<{
    uid: string;
    firstName?: string;
    lastName?: string;
    email?: string;
    phoneNumber?: string;
    pendingPhone?: string;
    isVerified?: boolean;
    otpPending?: boolean;
    profileImageUrl?: string;
  }>> {
    return this.get('/me', { Authorization: `Bearer ${authToken}` }, 10000);
  }

  /**
   * Authenticate with Google OAuth id_token via Firebase Auth (same uid as Flutter app).
   * Calls POST /v1/auth/google with a 15s cold-start budget.
   */
  public async loginWithGoogle(idToken: string): Promise<ApiResponse<{
    id: string;
    email: string;
    name: string;
    phone?: string;
    pendingPhone?: string;
    image?: string;
    token?: string;
    refreshToken?: string;
    isVerified: boolean;
  }>> {
    const res = await this.post<{
      uid: string;
      email: string;
      firstName?: string;
      lastName?: string;
      phoneNumber?: string;
      pendingPhone?: string;
      profileImageUrl?: string;
      token: string;
      refreshToken?: string;
      isVerified?: boolean;
      otpPending?: boolean;
    }>('/auth/google', { idToken }, undefined, 15000);

    if (!res.success || !res.data) {
      return { success: false, error: res.error };
    }

    const d = res.data;
    const fullName = `${d.firstName || ''} ${d.lastName || ''}`.trim();
    const name = fullName || d.email?.split('@')[0] || 'المستخدم';
    const isVerified =
      typeof d.isVerified === 'boolean'
        ? d.isVerified
        : d.otpPending === true
          ? false
          : Boolean(d.phoneNumber);

    return {
      success: true,
      data: {
        id: d.uid,
        email: d.email,
        name,
        phone: d.phoneNumber || '',
        pendingPhone: d.pendingPhone || '',
        image: d.profileImageUrl || '',
        token: d.token,
        refreshToken: d.refreshToken || '',
        isVerified,
      },
    };
  }

  /**
   * Request a 6-digit Email OTP verification code for the signed-in user.
   * Calls POST /v1/auth/email-otp/request with a 25s SMTP budget.
   */
  public async requestEmailOtp(
    authToken: string,
    email?: string,
    phoneNumber?: string
  ): Promise<ApiResponse<{
    ok: boolean;
    email: string;
    expiresAtMs: number;
    cooldownSec?: number;
  }>> {
    return this.post(
      '/auth/email-otp/request',
      { email, ...(phoneNumber ? { phoneNumber } : {}) },
      { Authorization: `Bearer ${authToken}` },
      25000
    );
  }

  /**
   * Verify a 6-digit Email OTP code and promote verified phone/claims.
   * Calls POST /v1/auth/email-otp/verify with a 15s budget.
   */
  public async verifyEmailOtp(
    authToken: string,
    code: string,
    phoneNumber?: string
  ): Promise<ApiResponse<{
    ok: boolean;
    verified: boolean;
    phoneNumber?: string;
  }>> {
    return this.post(
      '/auth/email-otp/verify',
      { code, ...(phoneNumber ? { phoneNumber } : {}) },
      { Authorization: `Bearer ${authToken}` },
      15000
    );
  }

  /**
   * Refresh an expired Firebase ID token.
   * Calls POST /v1/auth/refresh — read-only, safe to retry.
   */
  public async refreshFirebaseToken(refreshToken: string): Promise<ApiResponse<{
    uid: string;
    token: string;
    refreshToken: string;
  }>> {
    return this.post('/auth/refresh', { refreshToken }, undefined, 15000);
  }

  public async registerUser(data: {
    name: string;
    email: string;
    password: string;
    phone?: string | null;
  }): Promise<ApiResponse<{ id: string }>> {
    const parts = data.name.split(' ');
    const firstName = parts[0] || 'User';
    const lastName = parts.slice(1).join(' ') || 'User';

    // 25s budget: backend runs createUser + Firestore write + IdentityToolkit
    // login sequentially (cold starts exceed the default 3.5s).
    const res = await this.post<{ uid: string }>('/auth/register', {
      email: data.email,
      password: data.password,
      firstName,
      lastName,
      phoneNumber: data.phone || undefined,
    }, undefined, 25000);

    if (!res.success || !res.data) {
      return { success: false, error: res.error };
    }

    return {
      success: true,
      data: { id: res.data.uid },
    };
  }

  // ─── Cities API ─────────────────────────────────────────────────────────────

  public async getCities(): Promise<City[]> {
    const res = await this.get<{ success: boolean; data: ApiCity[] }>('/cities');
    if (!res.success || !res.data || !res.data.data) return [];
    
    // Default map to frontend City structure
    return res.data.data.map((c) => mapApiCityToCity(c, 0));
  }

  // ─── Rooms API ──────────────────────────────────────────────────────────────

  public async getRooms(hotelId: string): Promise<Room[]> {
    const res = await this.get<{ success: boolean; data: ApiRoom[] }>(`/rooms?hotelId=${hotelId}`);
    if (!res.success || !res.data || !res.data.data) return [];
    return res.data.data.map(mapApiRoomToRoom);
  }

  // ─── Hotels API ─────────────────────────────────────────────────────────────

  public async fetchAllHotels(): Promise<ApiHotel[]> {
    const res = await this.get<{ success: boolean; data: ApiHotel[] }>('/hotels?limit=100');
    if (!res.success || !res.data || !res.data.data) return [];
    return res.data.data;
  }

  public async fetchHotelById(id: string): Promise<ApiHotel | null> {
    const res = await this.get<ApiHotel>(`/hotels/${id}`);
    if (!res.success || !res.data) return null;
    return res.data;
  }

  // ─── Bookings API (Phase 4 — Booking API-First) ────────────────────────────

  /**
   * Preview booking price and availability before creating.
   * Calls POST /v1/bookings/preview
   */
  public async previewBooking(input: {
    hotelId: string;
    roomId: string;
    fromDate: string;
    toDate: string;
    guestsCount: number;
    currency?: string;
  }, authToken: string): Promise<ApiResponse<ApiBookingPreview>> {
    // 25s budget: backend runs a collection-group transaction (cold starts +
    // scans exceed the default 3.5s). Preview is read-only — safe to retry.
    const res = await this.post<ApiBookingPreview>('/bookings/preview', input, {
      Authorization: `Bearer ${authToken}`,
    }, 25000);
    return res;
  }

  /**
   * Create a new booking.
   * Calls POST /v1/bookings
   */
  public async createBooking(input: {
    hotelId: string;
    roomId: string;
    fromDate: string;
    toDate: string;
    guestsCount: number;
    nightsCount: number;
    bookingOwnerName: string;
    bookingOwnerPhone: string;
    paymentMethod: string;
    selectedCurrencyCode: string;
    isForAnotherGuest?: boolean;
    anotherGuestName?: string;
    anotherGuestPhone?: string;
    senderNumber?: string;
    senderName?: string;
    transferAmount?: number;
    transferCurrencyCode?: string;
    transferToNumber?: string;
    platform?: string;
  }, authToken: string, idempotencyKey?: string): Promise<ApiResponse<ApiBookingCreateResponse>> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${authToken}`,
    };
    if (idempotencyKey) {
      headers['Idempotency-Key'] = idempotencyKey;
    }
    // Origin stamp (backend-validated whitelist; anything else → legacy default).
    const res = await this.post<ApiBookingCreateResponse>('/bookings', { ...input, platform: input.platform || 'website' }, headers);
    return res;
  }

/**
    * Get booking history for current user.
    * Calls GET /v1/bookings with cursor pagination support.
    */
   public async getMyBookings(params: {
     page?: number;
     pageSize?: number;
     status?: string;
     fromDate?: string;
     toDate?: string;
     hotelId?: string;
     cursor?: string | null;
   }, authToken: string): Promise<ApiResponse<ApiBookingHistoryResponse>> {
     const query = new URLSearchParams();
     if (params.page) query.set('limit', String(params.pageSize || 20));
     if (params.status) query.set('status', params.status);
     if (params.fromDate) query.set('fromDate', params.fromDate);
     if (params.toDate) query.set('toDate', params.toDate);
     if (params.hotelId) query.set('hotelId', params.hotelId);
     if (params.cursor) query.set('cursor', params.cursor);
     
      const path = `/bookings${query.toString() ? `?${query.toString()}` : ''}`;
      // 15s budget + Bearer-only (no x-api-key): history is read-only.
      const res = await this.get<ApiBookingHistoryResponse>(path, {
        Authorization: `Bearer ${authToken}`,
      }, 15000);
      return res;
    }

  /**
   * Get single booking by ID.
   * Calls GET /v1/bookings/:id
   */
  public async getBookingById(id: string, authToken: string): Promise<ApiResponse<ApiBookingDetail>> {
    const res = await this.get<ApiBookingDetail>(`/bookings/${id}`, {
      Authorization: `Bearer ${authToken}`,
    });
    return res;
  }

  /**
   * Update booking status (cancel, etc).
   * Calls PATCH /v1/bookings/:id
   */
  public async updateBookingStatus(id: string, status: string, authToken: string, idempotencyKey?: string): Promise<ApiResponse<ApiBookingDetail>> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${authToken}`,
    };
    if (idempotencyKey) {
      headers['Idempotency-Key'] = idempotencyKey;
    }
    const res = await this.patch<ApiBookingDetail>(`/bookings/${id}`, { status }, headers);
    return res;
  }

  /**
   * Upload payment receipt binary via multipart/form-data.
   * Calls POST /v1/bookings/:id/payment
   */
  public async uploadReceiptBuffer(
    id: string,
    buffer: Buffer,
    contentType: string,
    fileName: string,
    authToken: string,
    idempotencyKey?: string
  ): Promise<ApiResponse<{ success: boolean; receiptUrl: string }>> {
    const url = `${this.getBaseUrl()}/bookings/${encodeURIComponent(id)}/payment`;
    const form = new FormData();
    const safeExt = contentType === 'image/png' ? 'png' : contentType === 'image/webp' ? 'webp' : 'jpg';
    const cleanName = (fileName || `receipt.${safeExt}`).replace(/[^a-zA-Z0-9._-]/g, '_');
    const blob = new Blob([new Uint8Array(buffer)], { type: contentType });
    form.append('file', blob, cleanName.includes('.') ? cleanName : `${cleanName}.${safeExt}`);

    const headers: Record<string, string> = {
      Authorization: `Bearer ${authToken}`,
    };
    if (idempotencyKey) {
      headers['Idempotency-Key'] = idempotencyKey;
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 20000);
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers,
        body: form,
        cache: 'no-store',
        signal: controller.signal,
      });
      clearTimeout(timeoutId);
      const text = await response.text();
      let data: any = {};
      if (text) {
        try { data = JSON.parse(text); } catch { data = { message: text }; }
      }
      if (!response.ok) {
        return {
          success: false,
          error: {
            code: data?.type?.split('/').pop() || `HTTP_${response.status}`,
            message: data?.detail || data?.message || response.statusText,
          },
        };
      }
      return { success: true, data };
    } catch (error: any) {
      clearTimeout(timeoutId);
      const isAbort = error?.name === 'AbortError';
      return {
        success: false,
        error: {
          code: isAbort ? 'TIMEOUT_ERROR' : 'NETWORK_ERROR',
          message: isAbort ? 'Receipt upload timed out' : (error?.message || 'Network error'),
        },
      };
    }
  }

  /**
   * Upload payment receipt.
   * Calls POST /v1/bookings/:id/payment
   */
  public async uploadReceipt(id: string, receiptUrl: string, authToken: string, idempotencyKey?: string): Promise<ApiResponse<{ success: boolean; receiptUrl: string }>> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${authToken}`,
    };
    if (idempotencyKey) {
      headers['Idempotency-Key'] = idempotencyKey;
    }
    const res = await this.post<{ success: boolean; receiptUrl: string }>(`/bookings/${id}/payment`, { receiptUrl }, headers);
    return res;
  }

  // ─── Travel Agents & WhatsApp OTP API (Stage 3-E) ──────────────────────────

  /** Public Feature Flag & safe onboarding config (`GET /v1/agents/config`). */
  public async getTravelAgentsConfig(): Promise<ApiResponse<TravelAgentConfig>> {
    return this.get<TravelAgentConfig>('/agents/config', undefined, 5000);
  }

  /** Throttled duplicate-phone preflight (`POST /v1/agents/check-phone`). */
  public async checkAgentPhone(
    phoneNumber: string,
    authToken?: string,
    clientIp?: string
  ): Promise<ApiResponse<{ available: boolean }>> {
    const headers: Record<string, string> = {};
    if (authToken) {
      headers.Authorization = `Bearer ${authToken}`;
    }
    if (clientIp && clientIp.trim()) {
      headers['x-msari-client-ip'] = clientIp.trim();
    }
    return this.post<{ available: boolean }>(
      '/agents/check-phone',
      { phoneNumber },
      headers,
      10000
    );
  }

  /** Request 6-digit WhatsApp OTP (`POST /v1/auth/whatsapp-otp/request`). */
  public async requestWhatsAppOtp(
    authToken: string,
    phoneNumber: string,
    requireUnique = false
  ): Promise<ApiResponse<{
    ok: boolean;
    phoneNumber: string;
    expiresAtMs?: number;
    cooldownSec?: number;
  }>> {
    return this.post(
      '/auth/whatsapp-otp/request',
      { phoneNumber, requireUnique },
      { Authorization: `Bearer ${authToken}` },
      25000
    );
  }

  /** Verify 6-digit WhatsApp OTP (`POST /v1/auth/whatsapp-otp/verify`). */
  public async verifyWhatsAppOtp(
    authToken: string,
    phoneNumber: string,
    code: string
  ): Promise<ApiResponse<{
    ok: boolean;
    verified: boolean;
    phoneNumber?: string;
  }>> {
    return this.post(
      '/auth/whatsapp-otp/verify',
      { phoneNumber, code },
      { Authorization: `Bearer ${authToken}` },
      15000
    );
  }

  /** Save initial Travel Agency signup draft after WhatsApp OTP (`POST /v1/agents/draft`). */
  public async registerAgentDraft(
    authToken: string,
    payload: {
      officeName: string;
      fullName: string;
      city: string;
      address: string;
      termsVersion?: string;
    }
  ): Promise<ApiResponse<{ ok: boolean; status: string; messageAr?: string }>> {
    return this.post(
      '/agents/draft',
      payload,
      { Authorization: `Bearer ${authToken}` },
      15000
    );
  }

  /** Update approved/suspended agent bank account payout profile (`PUT /v1/agent/payout-profile`). */
  public async updateAgentPayoutProfile(
    authToken: string,
    payload: {
      otpCode: string;
      methodCode: string;
      accountNumber: string;
      beneficiaryName?: string;
      methodLabelCustom?: string;
    }
  ): Promise<ApiResponse<{ ok: boolean; hasPayoutProfile: boolean; methodCode: string }>> {
    return this.put(
      '/agent/payout-profile',
      payload,
      { Authorization: `Bearer ${authToken}` },
      15000
    );
  }

  /** Fetch all saved bank accounts for the signed-in Travel Agent (`GET /v1/agent/bank-accounts`). */
  public async getMyAgentBankAccounts(authToken: string): Promise<
    ApiResponse<{
      ok: boolean;
      officeName: string;
      canEdit: boolean;
      accounts: Array<{
        id: string;
        bankName: string;
        accountNumber: string;
        currencyCode: string;
        beneficiaryName: string;
        createdAt?: string | null;
        updatedAt?: string | null;
      }>;
    }>
  > {
    return this.get('/agent/bank-accounts', { Authorization: `Bearer ${authToken}` }, 12000);
  }

  /** Add a new bank account for the signed-in Travel Agent (`POST /v1/agent/bank-accounts`). */
  public async addMyAgentBankAccount(
    authToken: string,
    payload: { bankName: string; accountNumber: string; currencyCode: string }
  ): Promise<
    ApiResponse<{
      ok: boolean;
      officeName: string;
      account: {
        id: string;
        bankName: string;
        accountNumber: string;
        currencyCode: string;
        beneficiaryName: string;
        createdAt?: string | null;
        updatedAt?: string | null;
      };
      accounts: Array<{
        id: string;
        bankName: string;
        accountNumber: string;
        currencyCode: string;
        beneficiaryName: string;
        createdAt?: string | null;
        updatedAt?: string | null;
      }>;
      bankAccountsCount: number;
    }>
  > {
    return this.post('/agent/bank-accounts', payload, { Authorization: `Bearer ${authToken}` }, 15000);
  }

  /** Edit an existing bank account (`PUT /v1/agent/bank-accounts/:accountId`). */
  public async updateMyAgentBankAccount(
    authToken: string,
    accountId: string,
    payload: { bankName: string; accountNumber: string; currencyCode: string }
  ): Promise<
    ApiResponse<{
      ok: boolean;
      officeName: string;
      account: {
        id: string;
        bankName: string;
        accountNumber: string;
        currencyCode: string;
        beneficiaryName: string;
        createdAt?: string | null;
        updatedAt?: string | null;
      };
      accounts: Array<{
        id: string;
        bankName: string;
        accountNumber: string;
        currencyCode: string;
        beneficiaryName: string;
        createdAt?: string | null;
        updatedAt?: string | null;
      }>;
      bankAccountsCount: number;
    }>
  > {
    return this.put(
      `/agent/bank-accounts/${encodeURIComponent(accountId)}`,
      payload,
      { Authorization: `Bearer ${authToken}` },
      15000
    );
  }

  /** Delete an existing bank account (`DELETE /v1/agent/bank-accounts/:accountId`). */
  public async deleteMyAgentBankAccount(
    authToken: string,
    accountId: string
  ): Promise<
    ApiResponse<{
      ok: boolean;
      officeName: string;
      accounts: Array<{
        id: string;
        bankName: string;
        accountNumber: string;
        currencyCode: string;
        beneficiaryName: string;
        createdAt?: string | null;
        updatedAt?: string | null;
      }>;
      bankAccountsCount: number;
    }>
  > {
    return this.delete(
      `/agent/bank-accounts/${encodeURIComponent(accountId)}`,
      { Authorization: `Bearer ${authToken}` },
      15000
    );
  }

  /** Submit Travel Agent onboarding application (`POST /v1/agents/apply`) as multipart/form-data. */
  public async applyAsTravelAgent(
    authToken: string,
    fields: Record<string, string>,
    document: { buffer: Buffer; contentType: string; fileName: string }
  ): Promise<ApiResponse<TravelAgentApplyResult>> {
    const url = `${this.getBaseUrl()}/agents/apply`;
    const form = new FormData();

    for (const [key, value] of Object.entries(fields)) {
      if (value !== undefined && value !== null) {
        form.append(key, String(value));
      }
    }

    const safeExt =
      document.contentType === 'image/png'
        ? 'png'
        : document.contentType === 'image/webp'
          ? 'webp'
          : 'jpg';
    const cleanName = (document.fileName || `agent_doc.${safeExt}`).replace(
      /[^a-zA-Z0-9._-]/g,
      '_'
    );
    const blob = new Blob([new Uint8Array(document.buffer)], {
      type: document.contentType,
    });
    form.append(
      'document',
      blob,
      cleanName.includes('.') ? cleanName : `${cleanName}.${safeExt}`
    );

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 30000);
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${authToken}`,
        },
        body: form,
        cache: 'no-store',
        signal: controller.signal,
      });
      clearTimeout(timeoutId);
      const text = await response.text();
      let data: any = {};
      if (text) {
        try {
          data = JSON.parse(text);
        } catch {
          data = { detail: text };
        }
      }
      if (!response.ok) {
        const rfcCode =
          typeof data?.type === 'string' ? data.type.split('/').pop() : undefined;
        return {
          success: false,
          error: {
            code: data?.error?.code || rfcCode || `HTTP_${response.status}`,
            message:
              data?.error?.message ||
              data?.detail ||
              data?.title ||
              `Request failed with status ${response.status}`,
            reapplyEligibleAt:
              typeof data?.reapplyEligibleAt === 'string'
                ? data.reapplyEligibleAt
                : undefined,
          },
        };
      }
      return { success: true, data: data as TravelAgentApplyResult };
    } catch (error: any) {
      clearTimeout(timeoutId);
      const isAbort = error?.name === 'AbortError';
      return {
        success: false,
        error: {
          code: isAbort ? 'TIMEOUT_ERROR' : 'NETWORK_ERROR',
          message: isAbort
            ? 'انتهت مهلة إرسال الطلب. حاول مجدداً.'
            : error?.message || 'حدث خطأ في الاتصال بالخادم.',
        },
      };
    }
  }

  /** Safe Travel Agent status for the signed-in user (`GET /v1/agents/me`). */
  public async getMyAgentStatus(
    authToken: string
  ): Promise<ApiResponse<TravelAgentMe>> {
    return this.get<TravelAgentMe>(
      '/agents/me',
      { Authorization: `Bearer ${authToken}` },
      10000
    );
  }

  /** Read-only Travel Agent commissions & payouts (`GET /v1/agent/commissions`). */
  public async getMyAgentCommissions(
    authToken: string,
    params?: { currency?: string; status?: string; month?: string }
  ): Promise<ApiResponse<AgentCommissionsSummary>> {
    const query = new URLSearchParams();
    if (params?.currency) query.set('currency', params.currency);
    if (params?.status) query.set('status', params.status);
    if (params?.month) query.set('month', params.month);
    const suffix = query.toString() ? `?${query.toString()}` : '';
    return this.get<AgentCommissionsSummary>(
      `/agent/commissions${suffix}`,
      { Authorization: `Bearer ${authToken}` },
      15000
    );
  }
}

export const apiClient = new ApiClient();
