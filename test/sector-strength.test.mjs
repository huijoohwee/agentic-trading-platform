import test from 'node:test';
import assert from 'node:assert/strict';
import { playbookFixtureHistory } from '../src/playbook-fixture.mjs';
import { playbookReadPlan } from '../src/playbook-checks.mjs';
import { playbookSectors, sectorStrength } from '../src/sector-strength.mjs';

test('eleven independent composites, mean ranks, stage overlays and tiers', async () => {
  const history = playbookFixtureHistory();
  history.series.XLC = [...history.series.XLY];
  history.series.XLB.reverse();
  history.series.XLRE[259] = 102;
  const score = symbol => {
    const prices = history.series[symbol], spy = history.series.SPY;
    return [252, 126, 63, 21].reduce((acc, ago, i) => {
      const index = 259 - ago;
      const relative = 100 * ((prices[259] - prices[index]) / prices[index] - (spy[259] - spy[index]) / spy[index]);
      return acc + relative * (i < 2 ? 0.3 : 0.2);
    }, 0);
  };
  const ranking = [...playbookSectors].sort((a, b) => score(a) - score(b));
  const scored = await sectorStrength(history);
  assert.equal(scored.rows.length, 11);
  for (const row of scored.rows) {
    const { symbol } = row;
    const equal = ranking.map((fund, i) => score(fund) === score(symbol) ? i + 1 : 0).filter(Boolean);
    const rank = equal.reduce((a, b) => a + b, 0) / equal.length;
    const average = sessions => history.series[symbol].slice(260 - sessions).reduce((a, b) => a + b / sessions, 0);
    const cap = average(50) < average(200);
    const drop = !cap && average(50) > average(200) && history.series[symbol][259] < average(50);
    const nominal = 10 * (rank - 1);
    assert.ok(Math.abs(row.composite - score(symbol)) < 1e-10);
    assert.equal(row.rank, rank);
    assert.equal(row.score, cap ? Math.min(nominal, 30) : nominal - (drop ? 10 : 0));
    assert.equal(row.tier, cap || rank <= 4 ? 'WEAK' : rank >= 9 ? 'STRONG' : 'NEUTRAL');
  }
  assert.equal(scored.rows.find(row => row.symbol === 'XLB').stageAdjustment, 'CAP_30');
  assert.equal(scored.rows.find(row => row.symbol === 'XLRE').stageAdjustment, 'MINUS_10');
});

test('252 closes, unadjusted data and partial coverage fail closed; grants stay bounded', async () => {
  const history = playbookFixtureHistory();
  await assert.doesNotReject(sectorStrength(history));
  assert.equal(await sectorStrength({ ...history, adjusted: false }), null);
  for (const symbol of Object.keys(history.series)) history.series[symbol] = history.series[symbol].slice(-252);
  assert.equal(await sectorStrength({ ...history, sessions: history.sessions.slice(-252) }), null);
  const incomplete = playbookFixtureHistory();
  delete incomplete.series.XLU;
  assert.equal(await sectorStrength(incomplete), null);
  assert.deepEqual(playbookReadPlan.map(grant => grant.maxCalls), [12, 1]);
  assert.equal(new Set(playbookReadPlan.flatMap(grant => grant.symbols)).size, 13);
});
