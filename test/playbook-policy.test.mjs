import test from 'node:test';
import assert from 'node:assert/strict';
import base from '../src/audit-fixture.json' with { type: 'json' };
import { auditSnapshot } from '../src/local-audit.mjs';
import { playbookFixture } from '../src/playbook-fixture.mjs';
import { playbookProfile, policyValue } from '../src/playbook-policy.mjs';
import { canonical, digest } from '../src/rules.mjs';

test('profiles independently retain dated source references and conflicting values', async () => {
  const cloud = await playbookProfile('cloud');
  const desk = await playbookProfile('desk');
  assert.notEqual(cloud.digest, desk.digest);
  for (const profile of [cloud, desk]) {
    const { digest: hash, ...body } = profile;
    assert.equal(await digest(canonical(body)), hash);
    assert.equal(profile.source.checkedOn, '2026-11-13');
    assert.match(profile.source.sha256, /^[0-9a-f]{64}$/);
    for (const entry of Object.values(profile.keys)) {
      assert.ok(entry.section);
      assert.ok(Object.hasOwn(entry, 'value'));
    }
  }
  assert.deepEqual(policyValue(cloud, 'entryRiskPct'), [0.5, 1]);
  assert.equal(policyValue(desk, 'entryRiskPct'), 0.75);
  assert.equal(policyValue(cloud, 'riskOffLongs'), null);
  assert.equal(policyValue(desk, 'riskOffLongs'), false);
  assert.equal(policyValue(cloud, 'stopBasisStock'), null);
  assert.equal(policyValue(desk, 'stopBasisStock'), 'close');
  assert.equal(policyValue(cloud, 'dailyOrders'), null);
  assert.equal(policyValue(desk, 'dailyOrders'), 10);
  await assert.rejects(playbookProfile('constructor'), /Choose the cloud or desk/);
});

test('undefined no-chasing distance produces UNKNOWN and REVIEW', async () => {
  const input = await playbookFixture(base, 'cloud');
  input.tickets[0].limit_price = 25.10;
  const { decisions: [decision] } = await auditSnapshot(input);
  assert.ok(Object.values(decision.checks).every(state => state === 'PASS'));
  assert.deepEqual(decision.preOrder.checks['PB-C04'], { state: 'UNKNOWN', reason: 'NO_CHASING_DISTANCE_UNDEFINED' });
  assert.equal(decision.outcome, 'REVIEW');
  input.playbook.profileRevision = 'unknown-revision';
  await assert.rejects(auditSnapshot(input), /revision differs/);
});
