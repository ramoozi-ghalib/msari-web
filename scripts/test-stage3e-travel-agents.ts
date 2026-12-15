/**
 * Stage 3-E Unit Tests — Travel Agent helpers, currency separation,
 * non-login blocked booking copy, reapply cooldown, and API error mapping.
 *
 * Run via: npx tsx scripts/test-stage3e-travel-agents.ts
 */
import assert from 'node:assert/strict';
import {
  DEFAULT_TRAVEL_AGENT_CONFIG,
  DUPLICATE_PHONE_MSG_AR,
  canReapplyAgentNow,
  canViewAgentCommissionsStatus,
  formatAgentMinorAmount,
  getAgentTierLabel,
  getBlockedAgentBookingCopy,
  isBookingBlockedAgentStatus,
  isTravelAgentAccount,
  mapAgentBookingApiError,
} from '../src/lib/travel-agents';

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`  PASS: ${name}`);
}

console.log('Running Stage 3-E msari_web Travel Agent tests...');

test('default config fails closed with enabled=false and fallback doc/payout options', () => {
  assert.equal(DEFAULT_TRAVEL_AGENT_CONFIG.enabled, false);
  assert.ok(DEFAULT_TRAVEL_AGENT_CONFIG.officeLicenseTypes.length >= 2);
  assert.ok(DEFAULT_TRAVEL_AGENT_CONFIG.independentIdTypes.length >= 2);
  assert.ok(DEFAULT_TRAVEL_AGENT_CONFIG.payoutMethods.length >= 4);
  assert.equal(
    DUPLICATE_PHONE_MSG_AR,
    'هذا الرقم مسجّل مسبقاً. استخدم رقماً آخر، أو تواصل مع الدعم.'
  );
});

test('account status helpers classify regular users and all agent statuses accurately', () => {
  assert.equal(isTravelAgentAccount(null, null), false);
  assert.equal(isTravelAgentAccount('user', null), false);
  assert.equal(isTravelAgentAccount('travel_agent', 'reverted_to_user'), false);
  assert.equal(isTravelAgentAccount('travel_agent', 'pending_review'), true);
  assert.equal(isTravelAgentAccount('travel_agent', 'approved'), true);

  assert.equal(isBookingBlockedAgentStatus('draft'), true);
  assert.equal(isBookingBlockedAgentStatus('pending_review'), true);
  assert.equal(isBookingBlockedAgentStatus('rejected'), true);
  assert.equal(isBookingBlockedAgentStatus('suspended'), true);
  assert.equal(isBookingBlockedAgentStatus('approved'), false);
  assert.equal(isBookingBlockedAgentStatus('reverted_to_user'), false);

  assert.equal(canViewAgentCommissionsStatus('approved'), true);
  assert.equal(canViewAgentCommissionsStatus('suspended'), true);
  assert.equal(canViewAgentCommissionsStatus('pending_review'), false);
  assert.equal(canViewAgentCommissionsStatus('rejected'), false);
});

test('tier labels strictly distinguish Travel Agency vs Independent (never calling independent an office)', () => {
  const officeAr = getAgentTierLabel('office', 'ar');
  const indAr = getAgentTierLabel('independent', 'ar');
  assert.equal(officeAr, 'وكيل سفر (مكتب سفريات)');
  assert.equal(indAr, 'وكيل سفر (مستقل فرد)');
  assert.equal(indAr.includes('مكتب'), false);
});

test('currency minor-unit formatting preserves separated currencies accurately', () => {
  assert.equal(formatAgentMinorAmount(12550, 'usd', 'ar'), '125.50 دولار');
  assert.equal(formatAgentMinorAmount(50000, 'sar', 'ar'), '500 ر.س');
  assert.equal(formatAgentMinorAmount(250000, 'yerNorth', 'ar'), '2500 ر.ي (شمال)');
  assert.equal(formatAgentMinorAmount(300075, 'yerSouth', 'ar'), '3000.75 ر.ي (جنوب)');
});

test('reapply cooldown enforces future reapplyEligibleAt and allows elapsed dates', () => {
  const now = Date.parse('2026-12-01T12:00:00Z');
  assert.equal(
    canReapplyAgentNow({ status: 'rejected', reapplyEligibleAt: '2026-12-20T00:00:00Z' }, now),
    false
  );
  assert.equal(
    canReapplyAgentNow({ status: 'rejected', reapplyEligibleAt: '2026-11-30T00:00:00Z' }, now),
    true
  );
  assert.equal(canReapplyAgentNow({ status: 'pending_review', reapplyEligibleAt: null }, now), false);
});

test('blocked booking copy is distinct per status and NEVER prompts login', () => {
  const draft = getBlockedAgentBookingCopy('draft', 'ar');
  const pending = getBlockedAgentBookingCopy('pending_review', 'ar');
  const rejected = getBlockedAgentBookingCopy('rejected', 'ar', {
    rejectionReason: 'صورة الهوية غير واضحة',
    reapplyEligibleAt: '2027-01-01T00:00:00Z',
  });
  const suspended = getBlockedAgentBookingCopy('suspended', 'ar');

  assert.notEqual(draft.title, pending.title);
  assert.ok(draft.message.includes('توثيق'));
  assert.notEqual(pending.title, rejected.title);
  assert.notEqual(rejected.title, suspended.title);
  assert.ok(rejected.message.includes('صورة الهوية غير واضحة'));
  assert.ok(rejected.message.includes('2027-01-01'));

  for (const copy of [draft, pending, rejected, suspended]) {
    assert.equal(copy.title.includes('تسجيل الدخول'), false);
    assert.equal(copy.message.includes('تسجيل الدخول'), false);
  }
});

test('booking API error mapper maps all Stage 3-B error codes to clear Arabic text', () => {
  assert.ok(mapAgentBookingApiError('agent-documents-required', 'x', 'ar').includes('ترخيص'));
  assert.ok(mapAgentBookingApiError('agent-pending-review', 'x', 'ar').includes('قيد المراجعة'));
  assert.ok(mapAgentBookingApiError('agent-rejected', 'x', 'ar').includes('رفض'));
  assert.ok(mapAgentBookingApiError('agent-suspended', 'x', 'ar').includes('موقوف'));
  assert.ok(mapAgentBookingApiError('app-update-required', 'x', 'ar').includes('بيانات النزيل'));
  assert.ok(mapAgentBookingApiError('payment-method-not-allowed', 'x', 'ar').includes('طريقة الدفع'));
});

console.log(`\nALL ${passed} Stage 3-E msari_web tests PASSED!`);
