import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { auth } from '@/auth';
import { checkAccountVerificationStatus } from '@/actions/auth';
import { db } from '@/lib/firebase-admin';
import { getSafeRedirect } from '@/lib/safeRedirect';
import VerifyAccountClient from '@/components/auth/VerifyAccountClient';

export const metadata: Metadata = {
  title: 'تفعيل الحساب — مساري',
  robots: { index: false, follow: false },
};

export default async function VerifyAccountPage(props: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const [{ locale }, params] = await Promise.all([props.params, props.searchParams]);

  const rawRedirect = typeof params.redirect === 'string' ? params.redirect : '/';
  const verificationMode = params.mode === 'agent' ? 'agent' : 'user';
  let safeRedirect = getSafeRedirect(rawRedirect);
  if (safeRedirect.includes('/verify-account')) {
    safeRedirect = verificationMode === 'agent' ? `/${locale}/account/agent?onboarding=1` : `/${locale}`;
  }

  const session = await auth();
  if (!session?.user) {
    redirect(`/${locale}/login?redirect=${encodeURIComponent(safeRedirect)}`);
  }

  const liveStatus = await checkAccountVerificationStatus();
  const email = (liveStatus.authenticated && liveStatus.email) || session.user.email || '';
  const verifiedPhone = (liveStatus.authenticated && liveStatus.phone) || session.user.phone || '';
  const pendingPhone =
    (liveStatus.authenticated && liveStatus.pendingPhone) ||
    session.user.pendingPhone ||
    undefined;
  const hasAnyPhone = Boolean(verifiedPhone || pendingPhone);

  let whatsappVerified = false;
  if (verificationMode === 'agent' && session.user.id) {
    try {
      const custSnap = await db.collection('customers').doc(session.user.id).get();
      if (custSnap.exists) {
        const d = custSnap.data();
        whatsappVerified = d?.phoneVerificationMethod === 'whatsapp' && Boolean(d?.phoneNumber);
      }
    } catch {
      whatsappVerified = false;
    }
  }

  const isVerifiedOnServer =
    verificationMode === 'agent'
      ? whatsappVerified
      : liveStatus.authenticated && liveStatus.isVerified && Boolean(verifiedPhone);

  if (isVerifiedOnServer && (verificationMode === 'agent' || session.user.isVerified)) {
    redirect(safeRedirect);
  }

  const alreadyVerifiedOnServer = isVerifiedOnServer && !session.user.isVerified;

  return (
    <VerifyAccountClient
      email={email}
      pendingPhone={pendingPhone || verifiedPhone || undefined}
      needsPhone={!hasAnyPhone}
      redirectTo={safeRedirect}
      locale={locale}
      alreadyVerifiedOnServer={alreadyVerifiedOnServer}
      verificationMode={verificationMode}
    />
  );
}
