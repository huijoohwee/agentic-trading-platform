import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { exitEscalationFixtureReport } from '../src/exit-escalation-fixtures.mjs';

const base = JSON.parse(readFileSync(new URL('../src/audit-fixture.json', import.meta.url)));
const report = await exitEscalationFixtureReport(base);
function scenario(id) {
  const result = report.results.find(result => result.id === id);
  assert.ok(result, id);
  return result;
}

test('PB8 starts with the witnessed PB7 stop alert and replays deterministically without network or order effects', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', () => { throw Error('Unexpected network call'); });
  assert.deepEqual(await exitEscalationFixtureReport(base), report);
  assert.equal(fetch.mock.callCount(), 0);
  assert.equal(report.source, 'SYNTHETIC');
  assert.equal(report.profile, 'desk');
  assert.equal(report.alert.trigger, 'STOP_BREACH');
  assert.equal(report.alert.basis, 'close');
  assert.match(report.auditWitness.head, /^[a-f0-9]{64}$/);
  assert.equal(report.cost.providerCalls, 0);
  assert.deepEqual(report.effects, { brokerCalls: 0, ordersPlaced: 0, ordersModified: 0, ordersCancelled: 0 });
  assert.equal(report.results.length, 9);
  for (const { trace, observations } of report.results) {
    assert.equal(trace[0].step, 'STOP_ALERT');
    assert.equal(observations[0].status, 'WORKING');
    assert.ok(observations.every(o => /^[a-f0-9]{64}$/.test(o.witness.head)));
    const checkedTimes = observations.map(o => o.checkedAt);
    assert.deepEqual(checkedTimes, [...new Set(checkedTimes)].sort());
  }
});

test('resting target placement, cancellation and a new exit limit require independent N4b authority', () => {
  assert.deepEqual(report.simulatorWrites.steps, ['PLACE_RESTING_TARGET', 'CANCEL_RESTING_TARGET', 'AGGRESSIVE_SELL_LIMIT']);
  assert.equal(report.simulatorWrites.state, 'BLOCKED');
  assert.match(report.simulatorWrites.prerequisites.join(' '), /N4b.*alias.*signed grant.*independent paper approval.*\$0/);
  const waiting = scenario('working-target');
  assert.equal(waiting.trace.at(-1).reason, 'N4B_CANCEL_AUTHORITY_REQUIRED');
  const confirmed = scenario('confirmed-cancel');
  assert.equal(confirmed.observations.at(-1).status, 'CANCELLED');
  assert.equal(confirmed.observations.at(-1).filledQty, 0);
  assert.equal(confirmed.observations.at(-1).match, 'PARTIAL_CLOSED');
  assert.equal(confirmed.trace.at(-1).reason, 'N4B_LIMIT_PLACEMENT_AUTHORITY_REQUIRED');
});

test('missing or wrong-account cancel evidence prevents a replacement', () => {
  for (const id of ['ambiguous-cancel', 'wrong-account-cancel']) {
    const { trace, observations } = scenario(id);
    const observation = observations.at(-1);
    assert.equal(observation.match, 'ORDER_NOT_FOUND');
    assert.equal(observation.status, null);
    assert.equal(trace.at(-1).reason, 'TARGET_CANCEL_UNCONFIRMED');
    assert.ok(!trace.some(step => step.step === 'AGGRESSIVE_SELL_LIMIT'));
  }
  assert.deepEqual(scenario('wrong-account-cancel').observations.at(-1).rowsRejected,
    [{ sheet: 'IN_Orders', row: 1, reason: 'WRONG_SCOPE' }]);
});

test('fills during cancel review either close the fixture or require review of the residual position', () => {
  const filled = scenario('target-filled');
  assert.equal(filled.observations.at(-1).match, 'MATCHED');
  assert.equal(filled.trace.at(-1).state, 'CLOSED');
  assert.ok(!filled.trace.some(step => step.step === 'AGGRESSIVE_SELL_LIMIT'));

  const partial = scenario('cancel-with-fill');
  assert.equal(partial.observations.at(-1).match, 'PARTIAL_CLOSED');
  assert.equal(partial.trace.at(-1).reason, 'TARGET_CANCEL_WITH_FILLS');
  assert.equal(partial.trace.at(-1).remainingQuantity, 6);
  assert.ok(!partial.trace.some(step => step.step === 'AGGRESSIVE_SELL_LIMIT'));
});

test('first check separates zero fills from partial fills and blocks market fallback while the limit is working', () => {
  for (const [id, state, filledQty, remainingQuantity] of [
    ['limit-unfilled', 'UNFILLED', 0, 10],
    ['limit-partial', 'PARTIALLY_FILLED', 4, 6],
  ]) {
    const { trace, observations } = scenario(id);
    assert.equal(observations.length, 3);
    assert.equal(observations.at(-1).filledQty, filledQty);
    const [check, reconcile, fallback] = trace.slice(-3);
    assert.equal(check.step, 'CHECK_EXIT_LIMIT');
    assert.equal(check.state, state);
    assert.equal(check.remainingQuantity, remainingQuantity);
    assert.equal(reconcile.reason, 'EXIT_LIMIT_STILL_WORKING');
    assert.equal(fallback.step, 'MARKET_FALLBACK');
    assert.equal(fallback.state, 'BLOCKED');
    assert.equal(fallback.reason, 'OD_10_MARKET_ESCALATION_UNDECIDED');
    assert.match(fallback.detail, /LIMIT-only.*simulator write authority/);
  }
  assert.equal(report.ownerDecision.id, 'OD-10');
  assert.match(report.ownerDecision.detail, /whether partial fills count/);
});

test('fully filled exit limit closes the fixture and never reaches market fallback', () => {
  const { trace, observations } = scenario('limit-filled');
  assert.equal(observations.at(-1).match, 'MATCHED');
  assert.equal(trace.at(-1).state, 'CLOSED');
  assert.equal(trace.at(-1).remainingQuantity, 0);
  assert.ok(!trace.some(step => step.step === 'MARKET_FALLBACK'));
});
