import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { playbookSetupNames } from '../src/playbook-policy.mjs';
import { reviewedSetupFixture, setupFixtureReport, setupFixtures } from '../src/setup-fixtures.mjs';
import { detectLongSetup } from '../src/setups.mjs';

const fixtures = new Map((await setupFixtures()).map(row => [row.setup, row]));
const fresh = name => structuredClone(fixtures.get(name).positive);
const reasons = result => result.findings.map(finding => finding.reason);

const expectedRejections = [
  'HIGHER_TIMEFRAME_SUPPORT_REVIEW_REJECTED', 'NO_EMA_RECAPTURE', 'NO_EMA_PULLBACK_HOLD_OR_RECLAIM',
  'NO_BASE_BREAKOUT', 'BREAKOUT_VOLUME_BELOW_REQUIREMENT', 'NO_OPENING_GAP',
  'CONTINUATION_CONTEXT_REVIEW_REJECTED', 'CONTRACTION_VOLUME_NOT_DECLINING',
];

for (const [index, setup] of playbookSetupNames.entries()) {
  test(setup + ' detects a reviewed fixture, rejects its counterexample and exposes unresolved terms', async () => {
    const { positive, negative, unreviewed } = fixtures.get(setup);
    const result = await detectLongSetup(setup, positive);
    assert.equal(result.state, 'DETECTED');
    assert.ok(result.trigger.observedPrice >= result.trigger.level);
    assert.ok(result.invalidation.length);
    assert.equal(result.inputDigest, positive.review.windowDigest);
    assert.match(result.reviewDigest, /^[0-9a-f]{64}$/);
    const rejected = await detectLongSetup(setup, negative);
    assert.equal(rejected.state, 'REJECTED');
    assert.ok(reasons(rejected).includes(expectedRejections[index]));
    assert.equal(Object.hasOwn(rejected, 'trigger'), false);
    const unresolved = await detectLongSetup(setup, unreviewed);
    assert.equal(unresolved.state, 'UNDEFINED');
    assert.ok(unresolved.findings.every(finding => finding.state === 'UNDEFINED'));
    assert.equal(Object.hasOwn(unresolved, 'trigger'), false);
  });
}

test('CAN SLIM uses exact previous-volume and calendar boundaries', async () => {
  const setup = 'CAN SLIM breakout';
  const input = fresh(setup);
  const volume = input.bars.at(-1).volume;
  assert.equal(volume, 150);
  assert.equal((await detectLongSetup(setup, input)).averageVolume50, 100);
  const { observations } = input.review;

  const sixWeeksBefore = Date.parse(observations.base.end) - 6 * 7 * 86400000;
  const exact = input.sessions.findIndex(day => Date.parse(day) === sixWeeksBefore);
  assert.ok(exact >= 0);
  observations.base.start = input.sessions[exact];
  assert.equal((await detectLongSetup(setup, await reviewedSetupFixture(setup, input, observations))).state, 'DETECTED');
  observations.base.start = input.sessions[exact + 1];
  const short = await detectLongSetup(setup, await reviewedSetupFixture(setup, input, observations));
  assert.ok(reasons(short).includes('FLAT_BASE_SHORTER_THAN_SIX_WEEKS'));

  const tooShort = fresh(setup);
  tooShort.sessions = tooShort.sessions.slice(-50);
  tooShort.bars = tooShort.bars.slice(-50);
  delete tooShort.review;
  const insufficient = await detectLongSetup(setup, tooShort);
  assert.equal(insufficient.state, 'INSUFFICIENT_DATA');
  assert.ok(reasons(insufficient).includes('PRIOR_50_SESSIONS_OF_VOLUME_REQUIRED'));
});

test('the Crossback rejects a second EMA touch after the referenced Wedge Pop', async () => {
  const setup = 'EMA Crossback';
  const input = fresh(setup), { observations } = input.review;
  const earlier = input.bars.at(-3);
  Object.assign(earlier, { high: 106, close: 104 });
  observations.wedgeSession = earlier.session;
  const repeated = await detectLongSetup(setup, await reviewedSetupFixture(setup, input, observations));
  assert.equal(repeated.state, 'REJECTED');
  assert.ok(reasons(repeated).includes('PULLBACK_NOT_FIRST'));
});

test('gap invalidation is available at close and contraction uses the nested bar bounds', async () => {
  const gap = await detectLongSetup('Buyable gap-up', fresh('Buyable gap-up'));
  assert.deepEqual(gap.trigger, { basis: 'OPEN', level: 102, observedPrice: 104 });
  assert.deepEqual(gap.invalidation, [{ relation: 'AT_LEVEL', basis: 'GAP_DAY_LOW', level: 103, knownAt: 'CLOSE' }]);

  const contraction = await detectLongSetup('Volatility contraction', fresh('Volatility contraction'));
  assert.equal(contraction.insideBars, 2);
  assert.deepEqual(contraction.trigger, { basis: 'CLOSE', level: 112, observedPrice: 113 });
  assert.deepEqual(contraction.invalidation, [{ relation: 'BELOW', basis: 'CONTRACTION_LOW', level: 96 }]);
});

test('future bars, inconsistent prices, missing history and stale review fail closed', async () => {
  const setup = 'Wedge Pop';
  const stale = fresh(setup);
  stale.bars[0].volume++;
  await assert.rejects(detectLongSetup(setup, stale), /Setup review does not bind/);
  const short = fresh(setup);
  delete short.review;
  short.bars.splice(-2, 1);
  const missing = await detectLongSetup(setup, short);
  assert.equal(missing.state, 'INSUFFICIENT_DATA');
  assert.deepEqual(reasons(missing), ['MISSING_DAILY_BAR']);

  const future = fresh(setup);
  future.bars.push({ ...future.bars.at(-1), session: '2026-11-19' });
  await assert.rejects(detectLongSetup(setup, future), /Invalid, duplicate or future daily bar/);
  const badPrice = fresh(setup);
  badPrice.bars.at(-1).close = badPrice.bars.at(-1).high + 1;
  await assert.rejects(detectLongSetup(setup, badPrice), /Invalid, duplicate or future daily bar/);
  await assert.rejects(detectLongSetup('Short failure', badPrice), /Unknown long setup/);
});

test('audit CLI reports all setups and reads a bounded local fixture file', async t => {
  const temp = mkdtempSync(join(tmpdir(), 'trading-setup-cli-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const run = args => JSON.parse(execFileSync(process.execPath, ['scripts/audit.mjs', '--playbook-pb6', ...args],
    { encoding: 'utf8', timeout: 8000, maxBuffer: 500_000 }));
  assert.deepEqual(run([]), await setupFixtureReport());
  const file = join(temp, 'window.json');
  const setup = 'CAN SLIM breakout';
  const window = fresh(setup);
  writeFileSync(file, JSON.stringify({ setup, window }));
  assert.deepEqual(run([file]), await detectLongSetup(setup, window));
});
