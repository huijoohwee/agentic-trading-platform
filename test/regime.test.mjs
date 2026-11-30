import test from 'node:test';
import assert from 'node:assert/strict';
import base from '../src/audit-fixture.json' with { type: 'json' };
import { playbookFixture, playbookFixtureHistory } from '../src/playbook-fixture.mjs';
import { playbookProfile } from '../src/playbook-policy.mjs';
import { inspectDirective, recordDirective, regimeReading } from '../src/regime.mjs';
import { sectorStrength } from '../src/sector-strength.mjs';

test('20 EMA agrees with independently expanded weights and detects equality', async () => {
  const history = playbookFixtureHistory();
  const closes = history.series.QQQ;
  const decay = 19 / 21;
  const seedWeight = decay ** (closes.length - 20) / 20;
  const ema = closes.reduce((sum, price, index) =>
    sum + price * (index < 20 ? seedWeight : 2 / 21 * decay ** (closes.length - index - 1)), 0);
  const reading = await regimeReading(history);
  assert.ok(Math.abs(reading.ema20 - ema) < 1e-10);
  assert.equal(reading.position, 'ABOVE');
  assert.equal(reading.asOfSession, history.sessions.at(-1));
  assert.deepEqual(await regimeReading(history), reading);
  history.series.QQQ.fill(30);
  assert.equal((await regimeReading(history)).position, 'EQUAL');
  history.series.QQQ = [30];
  assert.equal(await regimeReading(history), null);
});

test('directive binds regime, sector evidence, profile and expiry', async () => {
  const { playbook, evaluated_utc: now } = await playbookFixture(base, 'cloud');
  const { history, directive } = playbook;
  const profile = await playbookProfile('cloud');
  const sectors = await sectorStrength(history);
  const reading = await regimeReading(history);
  assert.equal(await inspectDirective(directive, reading, sectors, profile, now), null);
  assert.equal(await inspectDirective(directive, reading, sectors, profile, directive.expiresAt), 'DIRECTIVE_EXPIRED');
  assert.equal(await inspectDirective({ ...directive, authorKey: 'other' }, reading, sectors, profile, now), 'DIRECTIVE_INVALID');
  const desk = await playbookProfile('desk');
  assert.equal(await inspectDirective(directive, reading, sectors, desk, now), 'DIRECTIVE_STALE');
  history.series.QQQ.reverse();
  const below = await regimeReading(history);
  assert.equal(below.position, 'BELOW');
  assert.equal(await inspectDirective(directive, below, sectors, profile, now), 'DIRECTIVE_STALE');
  await assert.rejects(recordDirective(directive, below, sectors, profile), /inconsistent/);
});
