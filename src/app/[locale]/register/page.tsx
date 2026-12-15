import { getPublicTravelAgentsConfig } from '@/actions/travel-agents';
import RegisterClient from './RegisterClient';

export const dynamic = 'force-dynamic';

export default async function RegisterPage() {
  const initialAgentConfig = await getPublicTravelAgentsConfig();
  return <RegisterClient initialAgentConfig={initialAgentConfig} />;
}
