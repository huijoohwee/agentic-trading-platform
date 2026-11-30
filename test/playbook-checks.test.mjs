import test from 'node:test';
import assert from 'node:assert/strict';
import base from '../src/audit-fixture.json' with { type: 'json' };
import { auditSnapshot, restoreAudit } from '../src/local-audit.mjs';
import { playbookFixture } from '../src/playbook-fixture.mjs';
import { playbookProfile } from '../src/playbook-policy.mjs';
import { recordDirective, regimeReading } from '../src/regime.mjs';
import { sectorStrength } from '../src/sector-strength.mjs';
import { canonical, digest } from '../src/rules.mjs';

const fixture = (id = 'cloud') => playbookFixture(base, id);
const ticket = input => input.tickets[0];
const facts = input => input.playbook.facts[ticket(input).ticket_id];
const decision = async input => (await auditSnapshot(input)).decisions[0];
const check = async (input, number, expectedState, reason) => {
  assert.deepEqual((await decision(input)).preOrder.checks['PB-C0' + number], { state: expectedState, reason });
};

async function bind(input, posture) {
  const p = input.playbook;
  p.directive = await recordDirective({ ...p.directive, posture },
    await regimeReading(p.history), await sectorStrength(p.history), await playbookProfile(p.profile));
  ticket(input).directive_digest = p.directive.digest;
}

test('both profiles pass all seven gates and preserve the existing nine rule results', async () => {
  for (const [id, expectedShares] of [['cloud', 25], ['desk', 37]]) {
    const input = await fixture(id);
    const { playbook, ...legacy } = input;
    const details = ['sector', 'setup', 'trigger_price', 'triggered_utc', 'exit_plan', 'directive_digest'];
    legacy.tickets = input.tickets.map(row => Object.fromEntries(Object.entries(row).filter(([key]) => !details.includes(key))));
    const actual = await decision(input);
    assert.equal(actual.outcome, 'PASS');
    assert.equal(actual.preOrder.size.quantity, expectedShares);
    assert.equal(Object.keys(actual.preOrder.checks).length, 7);
    assert.ok(Object.values(actual.preOrder.checks).every(item => item.state === 'PASS'));
    assert.deepEqual(actual.checks, (await decision(legacy)).checks);
  }
});

test('risk-off profiles diverge and stale directives or incomplete sector data cannot authorize an entry', async () => {
  for (const profile of ['cloud', 'desk']) {
    const input = await fixture(profile);
    input.playbook.history.series.QQQ.reverse();
    await bind(input, 'DEFENSE');
    await check(input, 1, profile === 'cloud' ? 'UNKNOWN' : 'FAIL',
      profile === 'cloud' ? 'RISK_OFF_LONG_POLICY_UNRESOLVED' : 'RISK_OFF_LONG_REFUSED');
  }
  const input = await fixture();
  input.playbook.history.series.QQQ[0]++;
  await check(input, 1, 'UNKNOWN', 'DIRECTIVE_STALE');
  delete input.playbook.history.series.SPY;
  await check(input, 2, 'UNKNOWN', 'SECTOR_HISTORY_UNAVAILABLE');
  delete ticket(input).sector;
  await check(input, 2, 'FAIL', 'SECTOR_REQUIRED');
});

test('fresh quotes, universe, earnings, trigger, stop and reconciliation enforce their own evidence', async () => {
  const cases = [
    [2, 'FAIL', 'WEAK_SECTOR', input => { ticket(input).sector = 'XLC'; }],
    [3, 'FAIL', 'UNIVERSE_LIQUIDITY', input => { facts(input).averageVolume = 999_999; }],
    [3, 'FAIL', 'EARNINGS_BLACKOUT', input => { facts(input).earningsDate = '2026-11-23'; }],
    [3, 'UNKNOWN', 'EARNINGS_DATE_UNAVAILABLE', input => { facts(input).earningsDate = null; }],
    [3, 'FAIL', 'QUOTE_FRESHNESS_R01', input => { input.IN_Quotes[0].quote_ts_utc = '2026-11-19T14:54:59Z'; }],
    [4, 'FAIL', 'SETUP_NOT_TRIGGERED', input => { ticket(input).trigger_price = 26; }],
    [5, 'FAIL', 'STOP_OR_EXIT_PLAN_MISSING', input => { delete ticket(input).exit_plan; }],
    [6, 'UNKNOWN', 'ENTRY_RISK_SELECTION_REQUIRED', input => { delete facts(input).riskPct; }],
    [7, 'FAIL', 'ORDERS_UNRECONCILED', input => { input.playbook.ordersReconciled = false; }],
  ];
  for (const [id, state, reason, change] of cases) {
    const input = await fixture();
    change(input);
    await check(input, id, state, reason);
  }
  const desk = await fixture('desk');
  facts(desk).marketCap = 499_999_999;
  await check(desk, 3, 'FAIL', 'CAP_FLOOR');
});

test('WEAK-sector exception requires relative performance, a sector reclaim and owner evidence', async () => {
  const input = await fixture();
  const { directive } = input.playbook;
  ticket(input).sector = 'XLC';
  facts(input).sectorException = { ticketId: ticket(input).ticket_id, authorKey: directive.authorKey,
    directiveDigest: directive.digest, reference: 'fixture-waiver', asOfSession: '2026-11-18', relativeReturnPct: 10 };
  await check(input, 2, 'PASS', 'WEAK_SECTOR_EXCEPTION_APPROVED');
  assert.equal((await decision(input)).preOrder.size.quantity, 12);
  facts(input).sectorException.relativeReturnPct = 9.99;
  await check(input, 2, 'FAIL', 'SECTOR_EXCEPTION_NOT_MET');
});

test('exposure caps, filled heat, position add risk and counts bind sizing independently of R04', async () => {
  const input = await fixture();
  input.policy.maxPositionPct = 3;
  assert.equal((await decision(input)).preOrder.size.quantity, 12);
  input.policy.maxPositionPct = 40;
  input.IN_Positions = base.IN_Positions.map(row => ({ ...row, run_id: input.run_id, as_of_utc: '2026-11-19T14:58:00Z' }));
  input.IN_Balance[0].cash -= 500;
  input.playbook.positions[ticket(input).symbol_key] = { asset: 'STOCK', sector: 'XLB', stop: 20 };
  facts(input).newBuyArea = true;
  let result = await decision(input);
  assert.equal(result.preOrder.heat.filled, 80);
  assert.equal(result.preOrder.size.quantity, 25);
  assert.equal(result.outcome, 'PASS');
  input.playbook.positions[ticket(input).symbol_key].stop = 22.9;
  await check(input, 6, 'FAIL', 'ADD_INCREASES_RISK');
  result = await decision(input);
  assert.equal(result.checks.R04, 'PASS');

  const desk = await fixture('desk');
  desk.playbook.session = { entries: 3, orders: 3 };
  await check(desk, 6, 'FAIL', 'DAILY_ENTRY_CAP');
  desk.playbook.session = { entries: 2, orders: 10 };
  await check(desk, 6, 'FAIL', 'DAILY_ORDER_CAP');
  const cloud = await fixture();
  cloud.playbook.session = { entries: 2, orders: 2 };
  await check(cloud, 6, 'FAIL', 'DAILY_ENTRY_APPROVAL_REQUIRED');
  facts(cloud).capacityApproval = { ticketId: ticket(cloud).ticket_id, directiveDigest: cloud.playbook.directive.digest,
    authorKey: cloud.playbook.directive.authorKey, reference: 'fixture-approval' };
  await check(cloud, 6, 'PASS', 'SIZE_WITHIN_CAPS');
});

test('a reconciled working buy consumes pending risk and blocks a duplicate', async () => {
  const input = await fixture();
  const orderId = 'working-limit';
  input.playbook.session.orders = 1;
  input.IN_Orders.push({ ...base.IN_Orders[1], run_id: input.run_id, broker_order_id: orderId,
    created_utc: '2026-11-19T14:58:00Z', updated_utc: '2026-11-19T14:59:00Z' });
  input.tickets.push({ ...ticket(input), ticket_id: 'working-ticket', broker_order_id: orderId });
  input.playbook.facts['working-ticket'] = { ...facts(input) };
  const audit = await auditSnapshot(input);
  const [attempt, working] = audit.decisions;
  assert.equal(attempt.preOrder.heat.pending, 20);
  assert.equal(attempt.preOrder.checks['PB-C07'].reason, 'DUPLICATE_WORKING_ENTRY');
  assert.equal(working.preOrder.checks['PB-C07'].reason, 'DUPLICATE_WORKING_ENTRY');
  assert.equal(audit.events[1].previous, audit.events[0].hash);
  assert.equal(audit.witness.count, 2);
});

test('pre-order record binds evidence in the existing chain and refuses tampered archives', async () => {
  const input = await fixture();
  const audit = await auditSnapshot(input);
  const { digest: hash, ...record } = audit.decisions[0].preOrder;
  assert.equal(record.ticketDigest, await digest(canonical(ticket(input))));
  assert.equal(record.profileDigest, audit.playbook.profile.digest);
  assert.equal(record.directiveDigest, input.playbook.directive.digest);
  assert.equal(hash, await digest(canonical(record)));
  assert.equal(audit.events[0].previous, audit.inputDigest);
  const { hash: eventHash, ...event } = audit.events[0];
  assert.equal(eventHash, await digest(canonical(event)));
  assert.equal(eventHash, audit.witness.head);
  assert.deepEqual(await restoreAudit({ input, audit }, audit.witness), audit);
  const changed = structuredClone(audit);
  changed.decisions[0].preOrder.size.quantity++;
  await assert.rejects(restoreAudit({ input, audit: changed }, audit.witness), /evidence differs/);
});
