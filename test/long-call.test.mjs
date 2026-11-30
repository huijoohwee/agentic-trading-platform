import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateLongCall, longCallFixtureReport } from '../src/long-call.mjs';

const fixtures = await longCallFixtureReport();
const example = id => fixtures.results.find(result => result.id === id);
const sample = (id = 'lower-boundary') => structuredClone(example(id).input);
const money = (report, key) => report.sizing.preview?.[key];

test('60 and 90 calendar DTE and delta 0.70 and 0.80 pass at either combination of boundaries', async () => {
  for (const [id, dte] of [['lower-boundary', 60], ['upper-boundary', 90]]) {
    for (const delta of [0.70, 0.80]) {
      const input = sample(id);
      input.quote.delta = delta;
      const report = await evaluateLongCall(input);
      assert.deepEqual(report.eligibility, { state: 'PASS', reason: 'LONG_CALL_WINDOW_MET', dte, delta });
      assert.deepEqual(report.rules.dte.value, [60, 90]);
      assert.deepEqual(report.rules.delta.value, [0.70, 0.80]);
    }
  }
});

test('59 or 91 DTE and deltas immediately outside the interval fail without a risk preview', async () => {
  for (const [id, reason] of [
    ['below-dte', 'DTE_OUTSIDE_WINDOW'], ['above-dte', 'DTE_OUTSIDE_WINDOW'],
    ['below-delta', 'DELTA_OUTSIDE_WINDOW'], ['above-delta', 'DELTA_OUTSIDE_WINDOW'],
  ]) {
    const { eligibility, sizing } = example(id).report;
    assert.equal(eligibility.state, 'FAIL');
    assert.equal(eligibility.reason, reason);
    assert.equal(sizing.quantity, null);
    assert.equal(sizing.preview, null);
  }
  for (const delta of [0.69999999, 0.80000001]) {
    const input = sample();
    input.quote.delta = delta;
    assert.equal((await evaluateLongCall(input)).eligibility.reason, 'DELTA_OUTSIDE_WINDOW');
  }
});

test('DTE uses New York calendar dates across UTC midnight and daylight saving changes', async () => {
  const input = sample();
  input.evaluatedAt = input.quote.observedAt = '2026-11-20T02:00:00Z';
  assert.equal((await evaluateLongCall(input)).eligibility.dte, 60);
  input.evaluatedAt = input.quote.observedAt = '2026-02-20T23:00:00Z';
  input.contract.expiry = '2026-04-21';
  assert.equal((await evaluateLongCall(input)).eligibility.dte, 60);
});

test('the overlay requires buy to open, a valid call and a current quote bound to the contract', async () => {
  for (const [changes, state, reason] of [
    [{ side: 'SELL' }, 'FAIL', 'BUY_TO_OPEN_CALL_ONLY'],
    [{ effect: 'CLOSE' }, 'FAIL', 'BUY_TO_OPEN_CALL_ONLY'],
    [{ contract: { right: 'PUT' } }, 'FAIL', 'BUY_TO_OPEN_CALL_ONLY'],
    [{ contract: { currency: 'HKD' } }, 'FAIL', 'US_USD_CONTRACT_REQUIRED'],
    [{ contract: { expiry: '2027-02-30' } }, 'UNKNOWN', 'CONTRACT_EVIDENCE_REQUIRED'],
    [{ contract: { multiplier: null } }, 'UNKNOWN', 'CONTRACT_EVIDENCE_REQUIRED'],
    [{ quote: { symbol: 'OTHER.CALL' } }, 'UNKNOWN', 'CONTRACT_QUOTE_BINDING_REQUIRED'],
    [{ quote: { delta: null } }, 'UNKNOWN', 'DELTA_EVIDENCE_REQUIRED'],
    [{ quote: { freshness: 'delayed' } }, 'FAIL', 'DELAYED_QUOTE'],
    [{ quote: { observedAt: '2026-11-19T14:54:59Z' } }, 'FAIL', 'STALE_QUOTE'],
    [{ quote: { observedAt: '2026-11-19T15:00:01Z' } }, 'UNKNOWN', 'FUTURE_QUOTE'],
  ]) {
    const { contract, quote, ...top } = changes;
    const input = sample();
    const report = await evaluateLongCall({ ...input, ...top, contract: { ...input.contract, ...contract },
      quote: { ...input.quote, ...quote } });
    assert.equal(report.eligibility.state, state, reason);
    assert.equal(report.eligibility.reason, reason);
    assert.equal(report.sizing.preview, null);
  }
});

test('Cloud sizes only by the full premium and floors whole contracts at the exact risk budget', async () => {
  const input = sample();
  input.sizing.stopPremium = 1.5;
  const report = await evaluateLongCall(input);
  assert.deepEqual(report.sizing.preview, { scope: 'ENTRY_RISK_ONLY', riskPct: 0.5, riskBudgetUsd: 500,
    fullPremiumUsd: 250, riskPerContractUsd: 250, maxContracts: 2 });
  input.contract.multiplier = 50;
  assert.equal(money(await evaluateLongCall(input), 'maxContracts'), 4);
  input.contract.multiplier = 100;
  input.sizing.entryPremium = 2.5001;
  assert.equal(money(await evaluateLongCall(input), 'maxContracts'), 1);
  input.sizing.entryPremium = 5.01;
  assert.equal(money(await evaluateLongCall(input), 'maxContracts'), 0);
  input.sizing.riskPct = 1;
  assert.equal(money(await evaluateLongCall(input), 'riskBudgetUsd'), 1000);
});

test('Desk previews its own premium-to-stop risk and still reports the full premium debit', async () => {
  const { sizing } = example('desk-stop').report;
  assert.equal(sizing.basis, 'entry-to-stop-times-multiplier');
  assert.deepEqual(sizing.preview, { scope: 'ENTRY_RISK_ONLY', riskPct: 0.75, riskBudgetUsd: 750,
    fullPremiumUsd: 250, riskPerContractUsd: 100, maxContracts: 7 });
  assert.deepEqual(sizing.ownerDecisions.map(item => item.decision), ['OD-01', 'OD-03']);
  const input = sample('desk-stop');
  input.sizing.riskPct = 0.5;
  assert.equal(money(await evaluateLongCall(input), 'maxContracts'), 5);
  input.sizing.stopPremium = input.sizing.entryPremium;
  assert.equal((await evaluateLongCall(input)).sizing.reason, 'INVALID_DESK_OPTION_STOP');
});

test('OD-01 blocks a missing Cloud selection or Desk stop and OD-03 blocks all final quantities', async () => {
  for (const [id, reason] of [
    ['cloud-risk-missing', 'ENTRY_RISK_SELECTION_REQUIRED'], ['desk-stop-missing', 'DESK_OPTION_STOP_REQUIRED'],
  ]) {
    const { eligibility, sizing } = example(id).report;
    assert.equal(eligibility.state, 'PASS');
    assert.equal(sizing.state, 'UNKNOWN');
    assert.equal(sizing.reason, reason);
    assert.equal(sizing.preview, null);
    assert.deepEqual(sizing.ownerDecisions.map(item => item.decision), ['OD-01', 'OD-03']);
  }
  for (const [id, riskPct] of [['lower-boundary', 0.4999], ['upper-boundary', 1.0001], ['desk-stop', 0.7501]]) {
    const input = sample(id);
    input.sizing.riskPct = riskPct;
    assert.equal((await evaluateLongCall(input)).sizing.reason, 'ENTRY_RISK_OUT_OF_RANGE');
  }
  for (const { report: { sizing } } of fixtures.results) {
    assert.equal(sizing.quantity, null);
    assert.ok(sizing.ownerDecisions.some(item => item.decision === 'OD-03'));
  }
});

test('PB9 is deterministic, synthetic-only and uses no network', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', () => { throw Error('Unexpected network call'); });
  assert.deepEqual(await longCallFixtureReport(), fixtures);
  assert.equal(fetch.mock.callCount(), 0);
  await assert.rejects(evaluateLongCall({ ...sample(), source: 'PROVIDER' }), /synthetic/);
  await assert.rejects(evaluateLongCall({ ...sample(), orderGrant: 'other' }), /synthetic/);
});
