import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { checkMonitoringWatchdog, runMonitoringCycle } from '../runtime/playbook-monitor.mjs';
import { appendEvent, openStore } from '../runtime/store.mjs';
import { auditSnapshot, restoreAudit } from '../src/local-audit.mjs';
import { monitoringEvidence } from '../src/monitoring-cycle.mjs';
import { monitoringFixtureInputs, playbookMonitoringFixture } from '../src/playbook-monitoring-fixture.mjs';
import { canonical, digest } from '../src/rules.mjs';

const base = JSON.parse(readFileSync(new URL('../src/audit-fixture.json', import.meta.url)));
const fixture = scenario => playbookMonitoringFixture(base, scenario);
const inputs = scenario => monitoringFixtureInputs(base, scenario);
const alerts = audit => audit.playbook.management.positions.flatMap(position => position.alerts);
const expectedAlerts = ['STOP_BREACH', 'SECOND_EXTENSION', 'WEDGE_DROP', 'PROFIT_R_TARGET'];

function verifyBlocked(audit, reason) {
  const { monitoring } = audit.playbook;
  const [decision] = audit.decisions;
  assert.equal(decision.outcome, 'HALT');
  assert.deepEqual(decision.preOrder.checks['PB-C06'], { state: 'FAIL', reason });
  assert.equal(decision.checks.R07, 'PASS');
  assert.equal(monitoring.entriesBlocked, true);
  assert.equal(monitoring.alert.recipientRole, 'operator');
  assert.equal(monitoring.alert.reason, reason);
  assert.match(monitoring.alert.protection, /absent between checks/);
  assert.equal(audit.cost.providerCalls, 0);
}

function temporaryStorePath(t) {
  const directory = mkdtempSync(join(tmpdir(), 'trading-pb7-'));
  t.after(() => rmSync(directory, { force: true, recursive: true }));
  return join(directory, 'monitor.sqlite');
}

test('stale monitoring halts an otherwise passing entry while the same four exit alerts continue', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', () => { throw Error('Unexpected network access'); });
  const fresh = await auditSnapshot(await fixture('fresh'));
  const stale = await auditSnapshot(await fixture('stale'));
  assert.equal(fresh.playbook.monitoring.state, 'CURRENT');
  assert.equal(fresh.playbook.monitoring.ageSeconds, 30);
  assert.equal(fresh.playbook.monitoring.alert, null);
  assert.equal(fresh.decisions[0].outcome, 'PASS');
  assert.equal(stale.playbook.monitoring.state, 'STALE');
  assert.equal(stale.playbook.monitoring.ageSeconds, 90);
  assert.equal(stale.playbook.management.killSwitch.outcome, 'RUN');
  verifyBlocked(stale, 'MONITORING_HEARTBEAT_STALE');
  assert.deepEqual(alerts(stale), alerts(fresh));
  assert.deepEqual(alerts(stale).map(alert => alert.trigger), expectedAlerts);
  assert.equal(fetch.mock.callCount(), 0);
});

test('watchdog fails closed on absent policy or heartbeat, tampering, a different account or profile, and future evidence', async () => {
  const input = await fixture('fresh');
  const bound = input.playbook.monitoring.heartbeat;
  const withChanges = async changes => {
    const { digest: originalDigest, ...fields } = bound;
    const record = { ...fields, ...changes };
    return { ...record, digest: await digest(canonical(record)) };
  };
  const cases = [
    [null, 'MONITORING_POLICY_REQUIRED'],
    [monitoringEvidence(0, bound), 'MONITORING_POLICY_REQUIRED'],
    [monitoringEvidence(60, null), 'MONITORING_HEARTBEAT_MISSING'],
    [monitoringEvidence(60, { ...bound, checkedAt: '2026-11-19T14:59:31Z' }), 'MONITORING_HEARTBEAT_INVALID'],
    [monitoringEvidence(60, await withChanges({ accountAlias: 'unrelated-fixture' })), 'MONITORING_HEARTBEAT_INVALID'],
    [monitoringEvidence(60, await withChanges({ profileDigest: '0'.repeat(64) })), 'MONITORING_HEARTBEAT_INVALID'],
    [monitoringEvidence(60, await withChanges({ checkedAt: '2026-11-19T15:00:01Z' })), 'MONITORING_HEARTBEAT_FUTURE'],
  ];
  for (const [evidence, reason] of cases) {
    input.playbook.monitoring = evidence;
    const audit = await auditSnapshot(input);
    verifyBlocked(audit, reason);
    assert.deepEqual(alerts(audit).map(alert => alert.trigger), expectedAlerts);
  }
  input.playbook.monitoring = monitoringEvidence(30, bound);
  assert.equal((await auditSnapshot(input)).decisions[0].outcome, 'PASS');
  input.playbook.monitoring = monitoringEvidence(29, bound);
  verifyBlocked(await auditSnapshot(input), 'MONITORING_HEARTBEAT_STALE');
});

test('the monitoring gate is entry-only and remains independent of the position risk switches', async () => {
  const stale = await fixture('stale');
  stale.tickets[0].side = 'SELL';
  const sellAudit = await auditSnapshot(stale);
  assert.equal(sellAudit.playbook.monitoring.entriesBlocked, true);
  assert.equal(sellAudit.decisions[0].outcome, 'FAIL');
  assert.equal(sellAudit.decisions[0].preOrder.checks['PB-C01'].reason, 'LONG_STOCK_ONLY');
  assert.notEqual(sellAudit.decisions[0].preOrder.checks['PB-C06'].reason, 'MONITORING_HEARTBEAT_STALE');
  assert.deepEqual(alerts(sellAudit).map(alert => alert.trigger), expectedAlerts);

  const fresh = await fixture('fresh');
  fresh.IN_Balance[0].cash -= 200;
  fresh.IN_Balance[0].total_assets -= 200;
  fresh.playbook.management.journal.events.at(-1).data.equity -= 200;
  const audit = await auditSnapshot(fresh);
  assert.equal(audit.playbook.monitoring.state, 'CURRENT');
  assert.equal(audit.playbook.management.killSwitch.outcome, 'HALT');
  assert.equal(audit.decisions[0].outcome, 'HALT');
});

test('a watchdog check with no entry tickets retains a witnessed report and detects archive edits', async () => {
  const input = await fixture('stale');
  input.tickets = [];
  const audit = await auditSnapshot(input);
  assert.equal(audit.decisions.length, 0);
  assert.equal(audit.events.length, 2);
  assert.equal(audit.events[0].monitoringDigest, audit.playbook.monitoring.digest);
  assert.equal(audit.events[1].managementDigest, audit.playbook.management.digest);
  assert.deepEqual(await restoreAudit({ input, audit }, audit.witness), audit);
  const changed = structuredClone(input);
  changed.playbook.monitoring.heartbeat.checkedAt = '2026-11-19T14:59:45Z';
  await assert.rejects(restoreAudit({ input: changed, audit }, audit.witness), /retained witness/);
});

test('SQLite keeps one completed evaluation per cycle across retries and restart, with zero orders or intents', async t => {
  const path = temporaryStorePath(t);
  const { cycle, check, maxAgeSeconds } = await inputs('stale');
  const store = openStore(path);
  let scope, first, audit;
  const recordingStore = { ...store, transaction(observedScope, ...args) {
    scope = observedScope;
    return store.transaction(observedScope, ...args);
  } };
  try {
    const simultaneous = await Promise.allSettled([runMonitoringCycle(recordingStore, cycle), runMonitoringCycle(recordingStore, cycle)]);
    first = simultaneous.find(result => result.status === 'fulfilled')?.value;
    assert.ok(first);
    for (const result of simultaneous) {
      if (result.status === 'fulfilled') assert.deepEqual(result.value, first);
      else assert.equal(result.reason.code, 'MONITORING_CYCLE_PENDING');
    }
    assert.equal(first.heartbeat.status, 'COMPLETED');
    assert.deepEqual(first.exitAlerts.map(alert => alert.trigger), expectedAlerts);
    audit = await checkMonitoringWatchdog(store, check, maxAgeSeconds);
    verifyBlocked(audit, 'MONITORING_HEARTBEAT_STALE');
  } finally { store.close(); }
  const reopened = openStore(path);
  try {
    const before = reopened.read(scope);
    assert.deepEqual(await runMonitoringCycle(reopened, cycle), first);
    assert.deepEqual(await checkMonitoringWatchdog(reopened, check, maxAgeSeconds), audit);
    const after = reopened.read(scope);
    assert.deepEqual(after, before);
    assert.deepEqual(after.events.map(event => event.type), [
      'MONITORING_CYCLE_STARTED', 'MONITORING_CYCLE_FINISHED', 'MONITORING_WATCHDOG_CHECKED',
    ]);
    assert.deepEqual(after.intents, {});
    assert.deepEqual(after.usedApprovals, {});
    assert.deepEqual(after.snapshots, {});
    assert.deepEqual(audit, await auditSnapshot(await fixture('stale')));
    const conflicting = structuredClone(cycle);
    conflicting.halt = 'HALT';
    await assert.rejects(runMonitoringCycle(reopened, conflicting), { code: 'MONITORING_CYCLE_CONFLICT' });
  } finally { reopened.close(); }
});

test('failed and incomplete cycles displace earlier evidence while valid remaining exit alerts continue', async t => {
  const store = openStore(temporaryStorePath(t));
  try {
    const { cycle: old } = await inputs('stale');
    const { cycle, check, maxAgeSeconds } = await inputs('fresh');
    await runMonitoringCycle(store, old);
    cycle.playbook.management.observations.pop();
    const failed = await runMonitoringCycle(store, cycle);
    assert.equal(failed.heartbeat.status, 'FAILED');
    assert.equal(failed.heartbeat.failure, 'MONITORING_MARKS_UNAVAILABLE');
    assert.deepEqual(failed.exitAlerts.map(alert => alert.trigger), expectedAlerts.slice(0, 3));
    const audit = await checkMonitoringWatchdog(store, check, maxAgeSeconds);
    assert.equal(audit.playbook.monitoring.state, 'FAILED');
    verifyBlocked(audit, 'MONITORING_MARKS_UNAVAILABLE');
    assert.deepEqual(alerts(audit).map(alert => alert.trigger), expectedAlerts);
    const bad = structuredClone(cycle);
    bad.run_id = 'invalid-cycle';
    bad.evaluated_utc = '2026-11-19T14:59:45Z';
    bad.playbook.management.journal.schema = 'invalid';
    const invalid = await runMonitoringCycle(store, bad);
    assert.equal(invalid.heartbeat.failure, 'MONITORING_EVALUATION_FAILED');
    const later = { ...check, run_id: 'failed-watch-check' };
    for (const sheet of ['IN_Quotes', 'IN_Positions', 'IN_Balance'])
      later[sheet] = check[sheet].map(row => ({ ...row, run_id: later.run_id }));
    verifyBlocked(await checkMonitoringWatchdog(store, later, maxAgeSeconds), 'MONITORING_EVALUATION_FAILED');
  } finally { store.close(); }
});

test('an interrupted cycle blocks entries until a newer cycle completes', async t => {
  const store = openStore(temporaryStorePath(t));
  try {
    const stale = await inputs('stale');
    const fresh = await inputs('fresh');
    const interrupted = { ...store, transaction(scope, mutate, revision, options) {
      if (!options) throw Error('simulated interruption');
      return store.transaction(scope, mutate, revision, options);
    } };
    await assert.rejects(runMonitoringCycle(interrupted, stale.cycle), /simulated interruption/);
    const pending = await checkMonitoringWatchdog(store, stale.check, stale.maxAgeSeconds);
    verifyBlocked(pending, 'MONITORING_HEARTBEAT_MISSING');
    assert.deepEqual(alerts(pending).map(alert => alert.trigger), expectedAlerts);
    await assert.rejects(runMonitoringCycle(store, stale.cycle), { code: 'MONITORING_CYCLE_PENDING' });
    assert.equal((await runMonitoringCycle(store, fresh.cycle)).heartbeat.status, 'COMPLETED');
    const audit = await checkMonitoringWatchdog(store, fresh.check, fresh.maxAgeSeconds);
    assert.equal(audit.decisions[0].outcome, 'PASS');
  } finally { store.close(); }
});

test('a newer claim fences a late heartbeat and preserves the entry block', async t => {
  const store = openStore(temporaryStorePath(t));
  try {
    const stale = await inputs('stale');
    const withInterleavedClaim = { ...store, transaction(scope, mutate, revision, options) {
      if (!options) {
        store.transaction(scope, state => appendEvent(state, { id: 'MONITORING_CYCLE_STARTED:other-cycle',
          type: 'MONITORING_CYCLE_STARTED', at: '2026-11-19T14:59:00Z',
          data: { cycleId: 'other-cycle', inputDigest: '0'.repeat(64), role: 'coordinator' } }));
      }
      return store.transaction(scope, mutate, revision, options);
    } };
    await assert.rejects(runMonitoringCycle(withInterleavedClaim, stale.cycle), { code: 'MONITORING_CYCLE_SUPERSEDED' });
    verifyBlocked(await checkMonitoringWatchdog(store, stale.check, stale.maxAgeSeconds), 'MONITORING_HEARTBEAT_MISSING');
  } finally { store.close(); }
});
