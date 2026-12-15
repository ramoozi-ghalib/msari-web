/**
 * Phase B — Hotels API adapter (server-only).
 *
 * Maps MSARI API hotel payloads to the website Hotel type using the SAME mapping
 * helpers as the direct Firestore path, then applies the SHARED filter/sort
 * helpers from `@/actions/hotels`. Any behavioral difference vs direct is a bug.
 *
 * Key mapping decisions (all parity-proven):
 * - priceFrom := api.displayPrice (proven equal to website min(explicit, rooms)).
 * - createdAt := api.createdAt ?? epoch fallback (API returns null when missing,
 *   exactly like the direct path fallback).
 * - slug := api.slug (persisted, backfilled 57/57) — same generator either way.
 * - amenities/policies mapped with mapAmenitiesToDTO (same as direct path).
 * - city join uses CityService.getActiveCities (Phase C: API-first + fallback).
 */
import { getServerApiBaseUrl, getServerApiKey } from './msari-api';
import { unstable_cache } from 'next/cache';
import {
  mapApiHotelToHotel,
  mapApiRoomToRoom,
} from '@/lib/api-client';
import type { Hotel, Room, City } from '@/types';
import {
  filterHotels,
  sortHotels,
  mapAmenitiesToDTO,
} from '@/lib/hotel-utils';
import type { GetLocalHotelsParams } from '@/actions/hotels';

export interface ApiHotelV2 {
  id: string;
  slug?: string | null;
  destination?: string;
  name?: { ar?: string; en?: string } | string;
  address?: { ar?: string; en?: string } | string;
  overview?: { ar?: string; en?: string } | string;
  mainImageUrl?: string;
  images?: string[];
  amenities?: unknown[];
  policies?: unknown[];
  stars?: number;
  price?: number;
  displayPrice?: number | null;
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
  featured?: boolean;
  isSpecial?: boolean;
  isPublished?: boolean;
  mapLink?: string;
  lat?: number | null;
  lng?: number | null;
  latitude?: number | null;
  longitude?: number | null;
  location?: unknown;
  coordinates?: unknown;
  createdAt?: string | null;
  updatedAt?: string | null;
  isDeleted?: boolean;
}

async function apiGet<T>(
  path: string,
  params?: Record<string, string | number>,
  // F-02 fix: public catalog endpoints use time-bounded Data Cache instead of
  // no-store. 300s TTL + `api:catalog` tag (purged via /api/revalidate).
  // NEVER use for user/booking/payment/session data (fail-closed no-store there).
  cacheOpts: { revalidate: number; tags: string[] } = { revalidate: 300, tags: ['api:catalog'] },
): Promise<T> {
  if (typeof window !== 'undefined') {
    throw new Error('[hotels-api] server-only: must never run in the browser.');
  }
  const base = getServerApiBaseUrl();
  const qs = new URLSearchParams();
  if (params) {
    for (const [k, v] of Object.entries(params)) qs.set(k, String(v));
  }
  const url = qs.toString() ? `${base}${path}?${qs}` : `${base}${path}`;
  // Conservative 8s cap (not 15s): on serverless timeouts the caller must still
  // have budget left for the direct-Firestore fallback. Proven: cold Functions
  // can take 7s+; hanging the full budget would turn fallback into a 504.
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(url, {
      headers: { 'x-api-key': getServerApiKey() },
      next: { revalidate: cacheOpts.revalidate, tags: cacheOpts.tags },
      signal: controller.signal,
    });
    if (!res.ok) {
      const err = new Error(`API ${path} -> HTTP ${res.status}`) as Error & { statusCode?: number };
      err.statusCode = res.status;
      throw err;
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Totally-missing resources (HTTP 404) resolve to null/[] (data answer).
 * Anything else — 401/403 auth misconfiguration, 5xx, timeouts, network —
 * THROWS so callers engage the direct-Firestore fallback. A 401 must NEVER
 * masquerade as "hotel not found" (that 404s the page instead of falling back).
 */
function isNotFound(e: unknown): boolean {
  return (
    typeof e === 'object' && e !== null && 'statusCode' in e &&
    (e as { statusCode?: number }).statusCode === 404
  );
}

/** Map one API hotel to the website Hotel type with direct-path-identical semantics.
 *
 * priceSource:
 * - 'display' (listing/cards/nearby): priceFrom := displayPrice (proven equal to
 *   website min(explicit, rooms)).
 * - 'explicit' (detail/booking): priceFrom := explicit hotel price only, mirroring
 *   getHotelBySlug which never folds rooms into the hotel price (rooms travel
 *   separately in `hotel.rooms`).
 */
export function toWebsiteHotel(
  apiH: ApiHotelV2,
  apiCities: City[],
  rooms: Room[] = [],
  priceSource: 'display' | 'explicit' | 'probe' = 'display'
): Hotel {
  const dto: any = {
    id: apiH.id,
    destination: apiH.destination || '',
    name: apiH.name || { ar: '', en: '' },
    address: apiH.address || { ar: '', en: '' },
    overview: apiH.overview || { ar: '', en: '' },
    mainImageUrl: apiH.mainImageUrl || '',
    images: apiH.images || [],
    amenities: mapAmenitiesToDTO(apiH.amenities),
    policies: (apiH.policies || []).map((pol: any) => {
      if (typeof pol === 'object' && pol !== null) {
        return pol.ar || pol.en || '';
      }
      return String(pol);
    }),
    stars: Math.max(1, Math.min(5, Number(apiH.stars) || 3)),
    // Listing/cards show the canonical display min; detail shows explicit only;
    // nearby probes show explicit||30 — each mirrors its direct counterpart exactly.
    price: (() => {
      const explicit = Number((apiH as any).price || (apiH as any).priceFrom || 0);
      if (priceSource === 'explicit' || priceSource === 'probe') {
        return priceSource === 'probe' ? (explicit > 0 ? explicit : 30) : explicit;
      }
      return typeof apiH.displayPrice === 'number' ? apiH.displayPrice : explicit;
    })(),
    discount: apiH.discount ?? null,
    discountPercent: typeof apiH.discountPercent === 'number' ? apiH.discountPercent : 0,
    discountSource: apiH.discountSource ?? null,
    discountedDisplayPrice:
      priceSource === 'display' && typeof apiH.discountedDisplayPrice === 'number'
        ? apiH.discountedDisplayPrice
        : null,
    isSpecial: apiH.isSpecial || apiH.featured || false,
    isPublished: apiH.isPublished !== false,
    mapLink: (apiH as any).mapLink || (apiH as any).mapUrl || '',
    lat:
      (apiH as any).lat ||
      (apiH as any).latitude ||
      (apiH as any).location?.latitude ||
      (apiH as any).location?._latitude ||
      (apiH as any).coordinates?.lat,
    lng:
      (apiH as any).lng ||
      (apiH as any).longitude ||
      (apiH as any).location?.longitude ||
      (apiH as any).location?._longitude ||
      (apiH as any).coordinates?.lng,
    createdAt: apiH.createdAt || '1970-01-01T00:00:00.000Z',
    updatedAt: (apiH as any).updatedAt || new Date().toISOString(),
    isDeleted: apiH.isDeleted || false,
  };
  const hotel = mapApiHotelToHotel(dto, rooms, apiCities);
  if (typeof apiH.slug === 'string' && apiH.slug) {
    hotel.slug = apiH.slug;
  }
  return hotel;
}

export interface ApiListResponse {
  success: boolean;
  count: number;
  nextCursor: string | null;
  data: ApiHotelV2[];
}

/** Single bounded API call — full hotel list, NO rooms fan-out (prices come from displayPrice). */
export async function apiFetchAllHotels(): Promise<{ hotels: ApiHotelV2[] }> {
  return fetchAllHotelsCached();
}

// F-02: fetch() Data Cache is NOT honored inside Server Actions, so the
// per-request react cache alone refetched /hotels on every HTTP hit (the
// measured 3–6s TTFB). Persistent unstable_cache here (public catalog only,
// 300s + `api:catalog` tag, purged via /api/revalidate). Rejections are
// never cached by Next, so transient failures always fall through to the
// direct-Firestore fallback instead of poisoning the cache.
const fetchAllHotelsCached = unstable_cache(
  async (): Promise<{ hotels: ApiHotelV2[] }> => {
    const res = await apiGet<ApiListResponse>('/hotels', { limit: 100, sort: 'recommended' });
    return { hotels: Array.isArray(res.data) ? res.data : [] };
  },
  ['api:hotels-list'],
  { revalidate: 300, tags: ['api:catalog'] },
);

class ApiAbsentError extends Error {}

async function apiFetchHotelBySlugUncached(slug: string): Promise<ApiHotelV2 | null> {
  try {
    const hotel = await apiGet<ApiHotelV2 | null>(`/hotels/by-slug/${encodeURIComponent(slug)}`);
    return hotel && (hotel as any).id ? hotel : null;
  } catch (e) {
    if (isNotFound(e)) return null;
    throw e;
  }
}

const fetchHotelBySlugCached = unstable_cache(
  async (slug: string): Promise<ApiHotelV2> => {
    const hotel = await apiFetchHotelBySlugUncached(slug);
    if (!hotel) throw new ApiAbsentError(`api hotel absent: ${slug}`);
    return hotel;
  },
  ['api:hotel-by-slug'],
  { revalidate: 300, tags: ['api:catalog'] },
);

export async function apiFetchHotelBySlug(slug: string): Promise<ApiHotelV2 | null> {
  try {
    return await fetchHotelBySlugCached(slug);
  } catch (e) {
    if (e instanceof ApiAbsentError || isNotFound(e)) return null;
    throw e;
  }
}
export async function apiFetchHotelById(id: string): Promise<ApiHotelV2 | null> {
  try {
    return await fetchHotelByIdCached(id);
  } catch (e) {
    if (e instanceof ApiAbsentError || isNotFound(e)) return null;
    throw e;
  }
}

const fetchHotelByIdCached = unstable_cache(
  async (id: string): Promise<ApiHotelV2> => {
    const hotel = await apiFetchHotelByIdUncached(id);
    if (!hotel) throw new ApiAbsentError(`api hotel absent: ${id}`);
    return hotel;
  },
  ['api:hotel-by-id'],
  { revalidate: 300, tags: ['api:catalog'] },
);

async function apiFetchHotelByIdUncached(id: string): Promise<ApiHotelV2 | null> {
  try {
    const hotel = await apiGet<ApiHotelV2 | null>(`/hotels/${encodeURIComponent(id)}`);
    return hotel && (hotel as any).id ? hotel : null;
  } catch (e) {
    if (isNotFound(e)) return null;
    throw e;
  }
}

export async function apiFetchRooms(hotelId: string): Promise<Room[]> {
  return fetchRoomsCached(hotelId);
}

// [] (room-less hotel) is a valid answer and safe to cache; errors throw
// (uncached) so the detail page falls back to direct instead of rendering
// a room-less hotel on transient failure.
const fetchRoomsCached = unstable_cache(
  async (hotelId: string): Promise<Room[]> => {
    try {
      const res = await apiGet<{ data?: any[] }>(`/rooms`, { hotelId });
    const list = Array.isArray(res.data) ? res.data : [];
    // Mirror the direct path's query-level filter (rooms where isPublished==true).
    // Docs missing the field are excluded on both paths.
    return list
      .filter((r: any) => r && r.isPublished === true && r.isDeleted !== true)
      .map((r: any) => toWebsiteRoom(r, hotelId));
  } catch (e) {
    // A missing rooms collection (404) means "no rooms"; anything else must
    // throw so the detail page falls back to direct instead of rendering
    // a room-less hotel.
    if (isNotFound(e)) return [];
    throw e;
  }
  },
  ['api:rooms-by-hotel'],
  { revalidate: 300, tags: ['api:catalog'] },
);

/**
 * Map one API room with DIRECT-path-identical semantics (mirrors the
 * getHotelBySlug room block: same field expressions, same amenities mapper).
 * API rooms carry the same raw shapes (features[] with iconKey/label) because
 * the API passes Firestore room documents through verbatim.
 */
export function toWebsiteRoom(apiRoom: any, hotelId: string): Room {
  const rawFeatures = apiRoom.features || apiRoom.amenities || [];
  return mapApiRoomToRoom({
    id: apiRoom.id,
    hotelId,
    name: apiRoom.name || { ar: '', en: '' },
    description: apiRoom.description || { ar: '', en: '' },
    price: Number(apiRoom.price || apiRoom.pricePerNight || 0),
    priceUsd: typeof apiRoom.priceUsd === 'number' ? apiRoom.priceUsd : undefined,
    originalPriceUsd: typeof apiRoom.originalPriceUsd === 'number' ? apiRoom.originalPriceUsd : undefined,
    discountPercent: typeof apiRoom.discountPercent === 'number' ? apiRoom.discountPercent : 0,
    discountSource: apiRoom.discountSource ?? null,
    numberOfPersons: Number(apiRoom.numberOfPersons || apiRoom.capacity || apiRoom.maxGuests || 2),
    numberOfBeds: Number(apiRoom.numberOfBeds || 1),
    numberOfBathrooms: Number(apiRoom.numberOfBathrooms || 1),
    numberOfRooms: Number(apiRoom.numberOfRooms || 1),
    availableUnitsCount:
      Number.isFinite(Number(apiRoom.availableUnitsCount)) && Number(apiRoom.availableUnitsCount) >= 1
        ? Math.min(500, Math.floor(Number(apiRoom.availableUnitsCount)))
        : 1,
    area: apiRoom.area || apiRoom.roomArea || apiRoom.space,
    images: apiRoom.images || (apiRoom.mainImageUrl ? [apiRoom.mainImageUrl] : []),
    mainImageUrl: apiRoom.mainImageUrl || '',
    features: mapAmenitiesToDTO(rawFeatures),
    isPublished: apiRoom.isPublished !== false,
    updatedAt: apiRoom.updatedAt,
    isDeleted: apiRoom.isDeleted || false,
  });
}

/**
 * Website-equivalent list operation over API data: map → shared filter →
 * shared sort → slice. Returns { data, total } like getLocalHotels.
 */
export function applyWebsiteListSemantics(
  apiHotels: ApiHotelV2[],
  apiCities: City[],
  params: GetLocalHotelsParams | undefined,
  page: number,
  pageSize: number
): { data: Hotel[]; total: number } {
  const mapped = apiHotels.map((h) =>
    toWebsiteHotel(h, apiCities, [], params?.skipRoomPrices ? 'probe' : 'display')
  );
  const filtered = filterHotels(mapped, params);
  const sorted = sortHotels(filtered, params?.sort);
  const skip = (page - 1) * pageSize;
  return { data: sorted.slice(skip, skip + pageSize), total: sorted.length };
}
