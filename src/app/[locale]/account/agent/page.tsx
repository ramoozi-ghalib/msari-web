import type { Metadata } from 'next';
import { requireAuth } from '@/lib/session';
import { db } from '@/lib/firebase-admin';
import {
  getPublicTravelAgentsConfig,
  getMyTravelAgentStatus,
  getMyTravelAgentCommissions,
  getMyTravelAgentBankAccounts,
} from '@/actions/travel-agents';
import {
  canViewAgentCommissionsStatus,
  type AgentBankAccount,
  type AgentCommissionsSummary,
  type TravelAgentMe,
} from '@/lib/travel-agents';
import AgentAccountClient from './AgentAccountClient';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'حساب وكيل السفر والعمولات | مساري',
  robots: { index: false, follow: false },
};

export default async function AccountAgentPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  const user = await requireAuth(locale);

  const [config, meRes] = await Promise.all([
    getPublicTravelAgentsConfig(),
    getMyTravelAgentStatus(),
  ]);

  let agentMe: TravelAgentMe | null = meRes.success ? meRes.data : null;
  let userFullName = user.name || '';
  let verifiedWhatsAppPhone = user.phone || '';
  let isWhatsAppVerified = false;

  try {
    if (user.id) {
      const custSnap = await db.collection('customers').doc(user.id).get();
      if (custSnap.exists) {
        const d = custSnap.data() || {};
        const full = `${d.firstName || ''} ${d.lastName || ''}`.trim();
        if (full) userFullName = full;
        const authoritativePhone =
          (typeof d.verifiedWhatsAppPhoneE164 === 'string' && d.verifiedWhatsAppPhoneE164.trim()) ||
          (typeof d.phoneNumber === 'string' && d.phoneNumber.trim()) ||
          '';
        if (authoritativePhone) {
          verifiedWhatsAppPhone = authoritativePhone;
        }
        isWhatsAppVerified =
          d.phoneVerificationMethod === 'whatsapp' && Boolean(verifiedWhatsAppPhone);
      }

      if (!agentMe) {
        const agentSnap = await db.collection('travel_agents').doc(user.id).get();
        if (agentSnap.exists) {
          const d = agentSnap.data() || {};
          agentMe = {
            isAgent: d.status !== 'reverted_to_user',
            uid: user.id,
            agentTier: d.agentTier || null,
            status: d.status || null,
            officeName: d.agentTier === 'office' ? d.officeName || '' : '',
            fullName: d.fullName || '',
            city: d.city || '',
            address: d.address || '',
            hasPayoutProfile: d.hasPayoutProfile === true,
            rejectionReason: d.status === 'rejected' ? d.rejectionReason || null : null,
            reapplyEligibleAt:
              d.reapplyEligibleAt && typeof d.reapplyEligibleAt.toDate === 'function'
                ? d.reapplyEligibleAt.toDate().toISOString()
                : null,
            activeApplicationId: d.activeApplicationId || null,
          };
        }
      }
    }
  } catch (err) {
    console.warn('[AccountAgentPage] Firestore lookup warning:', err);
  }

  let initialCommissions: AgentCommissionsSummary | null = null;
  let initialCommissionsError: string | null = null;
  let initialBankAccounts: AgentBankAccount[] = [];
  if (agentMe?.isAgent && canViewAgentCommissionsStatus(agentMe.status)) {
    const [commRes, bankRes] = await Promise.all([
      getMyTravelAgentCommissions(),
      getMyTravelAgentBankAccounts(),
    ]);
    if (commRes.success) {
      initialCommissions = commRes.data;
    } else {
      initialCommissionsError = commRes.error.message;
    }
    if (bankRes.success) {
      initialBankAccounts = bankRes.data.accounts;
    }
  }

  return (
    <AgentAccountClient
      locale={locale}
      userFullName={userFullName}
      userEmail={user.email || ''}
      verifiedWhatsAppPhone={verifiedWhatsAppPhone}
      isWhatsAppVerified={isWhatsAppVerified}
      config={config}
      initialAgentMe={agentMe}
      initialCommissions={initialCommissions}
      initialCommissionsError={initialCommissionsError}
      initialBankAccounts={initialBankAccounts}
    />
  );
}
