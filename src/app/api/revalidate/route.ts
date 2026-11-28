import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { revalidateTag, revalidatePath } from 'next/cache';

const REVALIDATE_SECRET = process.env.REVALIDATE_SECRET_TOKEN;

function isValidRevalidateSecret(provided: unknown, expected: string): boolean {
  if (typeof provided !== 'string' || !provided) return false;
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function triggerRevalidation(tag?: string, path?: string) {
  if (tag === 'all') {
    const allTags = ['cms:pages', 'cms:destinations', 'cms:homepage', 'cms:settings', 'cms:blog', 'cities', 'offers', 'api:catalog'];
    const failedTags: string[] = [];
    for (const t of allTags) {
      try {
        (revalidateTag as any)(t);
      } catch (err) {
        console.error('[revalidate] Failed tag:', t, err);
        failedTags.push(t);
      }
    }
    try {
      (revalidatePath as any)('/', 'layout');
    } catch (err) {
      console.error('[revalidate] Failed root path:', err);
      failedTags.push('path:/');
    }
    return {
      revalidated: failedTags.length === 0,
      all: true,
      failedTags,
      now: Date.now(),
    };
  }

  if (tag) {
    (revalidateTag as any)(tag);
    return { revalidated: true, tag, now: Date.now() };
  }

  if (path) {
    (revalidatePath as any)(path);
    return { revalidated: true, path, now: Date.now() };
  }

  return null;
}

export async function POST(req: NextRequest) {
  try {
    if (!REVALIDATE_SECRET) {
      console.error('[revalidate] REVALIDATE_SECRET_TOKEN environment variable is not set');
      return NextResponse.json({ error: 'Server misconfiguration' }, { status: 500 });
    }

    const body = await req.json().catch(() => ({}));
    const { tag, path, secret } = body;

    if (!isValidRevalidateSecret(secret, REVALIDATE_SECRET)) {
      return NextResponse.json({ error: 'Unauthorized: Invalid secret token' }, { status: 401 });
    }

    const res = triggerRevalidation(tag, path);
    if (!res) {
      return NextResponse.json({ error: 'Missing tag or path' }, { status: 400 });
    }

    return NextResponse.json(res, { status: res.revalidated ? 200 : 500 });
  } catch (error: any) {
    return NextResponse.json({ error: error.message || 'Internal Server Error' }, { status: 500 });
  }
}

/**
 * GET removed (security hardening 2026-09-21): the secret must never travel
 * in query parameters (URLs land in logs/history). The only caller
 * (dashboard WebsiteRevalidationService) uses POST with a JSON body, which
 * remains the sole contract. Callers sending GET now receive 405.
 */
export async function GET() {
  return NextResponse.json(
    { error: 'Method Not Allowed: use POST with JSON body {tag|path, secret}' },
    { status: 405 }
  );
}

