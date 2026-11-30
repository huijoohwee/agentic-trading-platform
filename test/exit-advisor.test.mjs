import test from 'node:test';
import assert from 'node:assert/strict';
import base from '../src/audit-fixture.json' with { type: 'json' };
import { auditSnapshot, restoreAudit } from '../src/local-audit.mjs';
import { playbookManagementFixture } from '../src/playbook-management-fixture.mjs';

const fixture = (profile = 'desk') => playbookManagementFixture(base, profile);
const results = audit => audit.playbook.management.positions;
const alerts = audit => results(audit).flatMap(position => position.alerts);

test('stop breach, second extension, wedge drop and +5R remain advisory while entries halt', async () => {
  const input = await fixture();
  const audit = await auditSnapshot(input);
  const record = audit.playbook.management;
  assert.equal(audit.decisions[0].outcome, 'HALT');
  assert.equal(audit.decisions[0].checks.R07, 'PASS');
  assert.equal(audit.decisions[0].preOrder.checks['PB-C06'].reason, 'DAILY_LOSS_HALT');
  assert.deepEqual(alerts(audit).map(alert => alert.trigger),
    ['STOP_BREACH', 'SECOND_EXTENSION', 'WEDGE_DROP', 'PROFIT_R_TARGET']);
  for (const alert of alerts(audit)) {
    assert.equal(alert.schema, 'exit-alert/v1');
    assert.equal(alert.basis, 'close');
    assert.equal(alert.observedAt, '2026-11-18T21:00:00Z');
    assert.equal(alert.checkedAt, input.evaluated_utc);
    assert.match(alert.protection, /absent between checks/);
    assert.equal(Object.hasOwn(alert, 'intent'), false);
  }
  assert.equal(results(audit)[3].originalRisk, 10);
  assert.equal(results(audit)[3].rMultiple, 5);
  assert.equal(audit.cost.providerCalls, 0);
  assert.equal(audit.events[0].managementDigest, record.digest);
  assert.equal(audit.events[1].previous, audit.events[0].hash);
  assert.deepEqual(await restoreAudit({input, audit}, audit.witness), audit);
  const modified = structuredClone(audit);
  modified.playbook.management.positions[0].alerts[0].basis = 'intraday';
  await assert.rejects(restoreAudit({input, audit: modified}, audit.witness), /evidence differs/);
});

test('unknown Cloud stop basis and an intraday Desk stock mark cannot confirm a stop breach', async () => {
  const cloud = await auditSnapshot(await fixture('cloud'));
  assert.equal(results(cloud)[0].stopStatus, 'STOP_BASIS_UNDEFINED');
  assert.ok(!alerts(cloud).some(alert => alert.trigger === 'STOP_BREACH'));
  assert.equal(cloud.playbook.management.ownerDecisions[0].id, 'OD-06');

  const input = await fixture();
  const [mark] = input.playbook.management.observations;
  Object.assign(mark, { basis: 'intraday', freshness: 'realtime', observedAt: '2026-11-19T14:59:00Z' });
  let audit = await auditSnapshot(input);
  assert.equal(results(audit)[0].stopStatus, 'STOP_BASIS_OBSERVATION_REQUIRED');
  assert.equal(results(audit)[0].observedPrice, 22);

  input.playbook.management.journal.events[0].data.asset = 'OPTION';
  input.playbook.management.journal.events[0].data.multiplier = 100;
  audit = await auditSnapshot(input);
  assert.equal(results(audit)[0].originalRisk, 2000);
  assert.equal(results(audit)[0].alerts[0].basis, 'intraday');
  mark.freshness = 'delayed';
  assert.equal(results(await auditSnapshot(input))[0].alerts.length, 0);
});

test('marks and reviewed patterns must bind a current registered position', async () => {
  const input = await fixture();
  const management = input.playbook.management;
  management.observations[1].signals = [];
  assert.ok(!alerts(await auditSnapshot(input)).some(alert => alert.trigger === 'SECOND_EXTENSION'));
  input.IN_Positions[0].qty--;
  assert.equal(results(await auditSnapshot(input))[0].reconciled, false);
  assert.equal(results(await auditSnapshot(input))[0].alerts.length, 0);
  management.observations[1].observedAt = '2026-11-20T21:00:00Z';
  await assert.rejects(auditSnapshot(input), /ambiguous fixture mark/);
});
