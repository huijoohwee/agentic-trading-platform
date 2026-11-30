import test from 'node:test';
import assert from 'node:assert/strict';
import base from '../src/audit-fixture.json' with { type: 'json' };
import { auditSnapshot } from '../src/local-audit.mjs';
import { playbookManagementFixture } from '../src/playbook-management-fixture.mjs';

const fixture = profile => playbookManagementFixture(base, profile);
const events = input => input.playbook.management.journal.events;
const assess = async input => (await auditSnapshot(input)).playbook.management.killSwitch;

function capital(input, equity, dayStartEquity, peakEquity) {
  input.IN_Balance[0].cash += equity - input.IN_Balance[0].total_assets;
  input.IN_Balance[0].total_assets = equity;
  Object.assign(events(input).at(-1).data, { equity, dayStartEquity, peakEquity });
}
function closedOutcomes(input, pnls) {
  const sample = events(input).pop();
  const prototype = events(input)[0].data;
  for (const [i, pnl] of pnls.entries()) {
    const positionId = 'closed-' + i;
    const at = '2026-11-18T22:00:00Z';
    events(input).push({ id: 'open-' + positionId, type: 'POSITION_OPENED', at,
      data: { ...prototype, positionId, symbol: 'CLOSED.' + i } },
    { id: 'close-' + positionId, type: 'POSITION_REVISED', at,
      data: { positionId, quantity: 0, entryPrice: prototype.entryPrice, stop: prototype.stop, realizedPnl: pnl } });
  }
  events(input).push(sample);
}

test('exact 2% daily loss and 10% peak drawdown respect per-profile comparisons', async () => {
  const cloud = await fixture('cloud');
  const desk = await fixture('desk');
  assert.equal((await assess(cloud)).outcome, 'RUN');
  assert.equal((await assess(desk)).reason, 'DAILY_LOSS_HALT');

  for (const input of [cloud, desk]) capital(input, 9000, 9000, 10000);
  assert.equal((await assess(cloud)).outcome, 'RUN');
  assert.equal((await assess(desk)).reason, 'PEAK_DRAWDOWN_HALT');
  capital(cloud, 8999, 9000, 10000);
  assert.deepEqual((await assess(cloud)).triggers, [{
    reason: 'PEAK_DRAWDOWN_HALT', at: cloud.evaluated_utc, restart: 'OWNER_DECISION',
    posture: 'DEFENSE', writtenReviewRequired: true,
  }]);
  capital(cloud, 9799, 10000, 10000);
  assert.equal((await assess(cloud)).reason, 'DAILY_LOSS_HALT');
});

test('a hard halt stays latched after recovery while missing current capital requires review', async () => {
  const desk = await fixture('desk');
  events(desk).splice(-1, 0, { ...structuredClone(events(desk).at(-1)), id: 'earlier-loss', at: '2026-11-19T14:45:00Z' });
  capital(desk, 10000, 10000, 10000);
  assert.equal((await assess(desk)).triggers[0].at, '2026-11-19T14:45:00Z');

  const cloud = await fixture('cloud');
  events(cloud).pop();
  const audit = await auditSnapshot(cloud);
  assert.equal(audit.decisions[0].outcome, 'REVIEW');
  assert.equal(audit.playbook.management.killSwitch.reason, 'CAPITAL_EVIDENCE_UNBOUND');
});

test('three losses halve the computed new position size and only Cloud has a winning-streak reset', async () => {
  const cloud = await fixture('cloud');
  capital(cloud, 10000, 10000, 10000);
  cloud.policy.maxPositionPct = 4;
  cloud.tickets[0].qty = 7;
  closedOutcomes(cloud, [-5, -1, -3]);
  const reduced = await auditSnapshot(cloud);
  assert.equal(reduced.playbook.management.killSwitch.sizeMultiplier, 0.5);
  assert.equal(reduced.decisions[0].preOrder.size.quantity, 8);
  assert.equal(reduced.decisions[0].outcome, 'PASS');

  for (const profile of ['cloud', 'desk']) {
    const input = await fixture(profile);
    capital(input, 10000, 10000, 10000);
    closedOutcomes(input, [-1, -1, -1, 2, 2]);
    const result = await assess(input);
    assert.equal(result.sizeMultiplier, profile === 'cloud' ? 1 : 0.5);
    assert.equal(result.reductionReset, profile === 'cloud' ? null : 'OWNER_DECISION');
  }
});
