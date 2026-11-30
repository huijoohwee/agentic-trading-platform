import test from 'node:test';
import assert from 'node:assert/strict';
import { describeMoomooIndicators } from 'agentic-gateway/connectors/moomoo-market-rest';
import { marketPage, marketRestSpecs } from '../runtime/moomoo-market-rest.mjs';
import { indicatorTools } from '../src/moomoo-research-tools.mjs';
import { researchDisplaySchema } from '../src/research-display-schema.mjs';
import { readResearchPage } from '../src/research-page.mjs';

const at = Date.UTC(2026, 10, 25);
function gateway(operation, rows, decimals = rows.map(() => ({})), metadata = {}) {
  return { status: 'OK', request_id: 'indicator-page', ledger_revision: 4,
    provenance: { provider: 'local-indicators', source: 'PROVIDER', operation },
    data: { source: 'AUTHENTICATED_ADAPTER', at, rows, decimals, ...metadata } };
}
const backtestRow = {
  symbol: 'US.AAPL', indicator_id: 7, polarity: 'OVER_SOLD', period: 'DAY_1',
  occurs_total: 12, occurs_up: 8, occurs_down: 4,
  probability_up: '66.666666666666666667', probability_down: '33.333333333333333333',
  avg_change_pct: '1.234567890123456789', max_up_pct: '9.876543210987654321', max_down_pct: '-4.321098765432109876',
};
const polarityRow = {
  symbol: 'US.AAPL', period: 'HOUR_1', overall_score: '-12.34567890123456789', update_time: 1792915200123,
  items: [
    { indicator_id: 1, indicator_name: 'RSI', polarity: 'OVER_SOLD', values: ['20.123456789012345678', '30.000000000000000001'] },
    { indicator_id: 15, indicator_name: 'MACD', polarity: 'NEUTRAL', values: [] },
  ],
};

function assertShape(schema, descriptor) {
  assert.deepEqual(schema.columns, Object.keys(descriptor.fields));
  assert.deepEqual(schema.text ?? [], descriptor.text ?? []);
  assert.deepEqual(schema.integers ?? [], descriptor.integers ?? []);
  assert.deepEqual(schema.decimalText ?? [], descriptor.decimal_text ?? []);
  assert.deepEqual(schema.decimalArrays ?? [], descriptor.decimal_arrays ?? []);
  assert.equal(schema.rowLimit, descriptor.series_limit);
  if (descriptor.value_limit) assert.deepEqual(schema.decimalArrayLimits, { values: descriptor.value_limit });
  for (const [field, child] of Object.entries(descriptor.nested ?? {})) assertShape(schema.nested[field], child);
}

test('indicator display schemas follow Gateway descriptors, exact fields, nested arrays and row limits', () => {
  for (const [operation, tool] of Object.entries(indicatorTools)) {
    const descriptor = describeMoomooIndicators(tool), schema = researchDisplaySchema[operation];
    assert.equal(marketRestSpecs[operation].method, 'GET');
    assert.equal(marketRestSpecs[operation].path, descriptor.route.slice(4));
    assertShape(schema, descriptor);
    assert.ok(schema.units);
  }
  assert.equal(researchDisplaySchema['read.indicator-backtest'].rowLimit, 1);
  assert.equal(researchDisplaySchema['read.indicator-polarity'].nested.items.rowLimit, 15);
  assert.deepEqual(researchDisplaySchema['read.indicator-polarity'].nested.items.decimalArrayLimits, { values: 600 });
});

test('saved indicator backtests preserve exact percentages and reject invalid aggregates or symbol drift', async () => {
  const operation = 'read.indicator-backtest';
  const page = await readResearchPage(gateway(operation, [backtestRow]));
  assert.deepEqual(page.rows, [backtestRow]);
  assert.equal(page.symbol, 'US.AAPL');
  assert.equal(page.pagination, null);
  const bound = await readResearchPage(gateway(operation, [backtestRow], [{}], { market: { symbol: 'US.AAPL' } }));
  assert.equal(bound.symbol, 'US.AAPL');
  for (const invalid of [
    { ...backtestRow, symbol: 'bad symbol' }, { ...backtestRow, indicator_id: 0 }, { ...backtestRow, indicator_id: 16 },
    { ...backtestRow, indicator_id: 1.5 }, { ...backtestRow, indicator_id: '7' }, { ...backtestRow, period: 'DAY' },
    { ...backtestRow, polarity: 'OVER_SOLD ' }, { ...backtestRow, occurs_total: -1 }, { ...backtestRow, occurs_up: 1.5 },
    { ...backtestRow, occurs_down: Number.MAX_SAFE_INTEGER + 1 }, { ...backtestRow, occurs_up: 9 },
    { ...backtestRow, occurs_up: Number.MAX_SAFE_INTEGER, occurs_total: Number.MAX_SAFE_INTEGER },
    { ...backtestRow, probability_up: '-0.0001' }, { ...backtestRow, probability_down: '100.0001' },
    { ...backtestRow, probability_up: 66.67 }, { ...backtestRow, avg_change_pct: 'NaN' },
    { ...backtestRow, max_up_pct: '1e999' }, { ...backtestRow, max_down_pct: 0 },
  ]) await assert.rejects(readResearchPage(gateway(operation, [invalid])), /invalid research result|symbol|indicator|occurrence|probability|percentage|precision/i);
  await assert.rejects(readResearchPage(gateway(operation, [backtestRow], [{}], { market: { symbol: 'US.TSLA' } })), /wrong symbol/i);
  await assert.rejects(readResearchPage(gateway(operation, [])), /one aggregate row/i);
  await assert.rejects(readResearchPage(gateway(operation, [backtestRow, backtestRow])), /invalid research result/i);
});

test('saved indicator polarity preserves nested exact values and enforces local item bounds', async () => {
  const operation = 'read.indicator-polarity';
  const page = await readResearchPage(gateway(operation, [polarityRow]));
  assert.deepEqual(page.rows, [polarityRow]);
  assert.equal(page.symbol, 'US.AAPL');
  assert.equal(page.pagination, null);
  const empty = { ...polarityRow, items: [] };
  assert.deepEqual((await readResearchPage(gateway(operation, [empty]))).rows, [empty]);
  const maximum = { ...polarityRow, items: Array.from({ length: 15 }, (_, index) => ({
    indicator_id: index + 1, indicator_name: 'I' + index, polarity: 'NEUTRAL', values: Array(600).fill('0.000000000000000001'),
  })) };
  assert.equal((await readResearchPage(gateway(operation, [maximum]))).rows[0].items.length, 15);
  for (const invalid of [
    { ...polarityRow, symbol: 'bad' }, { ...polarityRow, period: 'MINUTE' },
    { ...polarityRow, overall_score: 1 }, { ...polarityRow, overall_score: '1e999' },
    { ...polarityRow, update_time: -1 }, { ...polarityRow, update_time: 8.64e15 + 1 }, { ...polarityRow, update_time: 1.5 },
    { ...polarityRow, items: {} }, { ...polarityRow, items: Array(16).fill(polarityRow.items[0]) },
    { ...polarityRow, items: [polarityRow.items[0], polarityRow.items[0]] },
    { ...polarityRow, items: [{ ...polarityRow.items[0], indicator_id: 0 }] },
    { ...polarityRow, items: [{ ...polarityRow.items[0], indicator_id: 16 }] },
    { ...polarityRow, items: [{ ...polarityRow.items[0], indicator_name: '' }] },
    { ...polarityRow, items: [{ ...polarityRow.items[0], indicator_name: 'x'.repeat(257) }] },
    { ...polarityRow, items: [{ ...polarityRow.items[0], polarity: 'OVER_BOUGHT ' }] },
    { ...polarityRow, items: [{ ...polarityRow.items[0], values: {} }] },
    { ...polarityRow, items: [{ ...polarityRow.items[0], values: Array(601).fill('1') }] },
    { ...polarityRow, items: [{ ...polarityRow.items[0], values: [1] }] },
    { ...polarityRow, items: [{ ...polarityRow.items[0], values: ['NaN'] }] },
    { ...polarityRow, items: [{ ...polarityRow.items[0], values: ['1e999'] }] },
    { ...polarityRow, items: [null] },
  ]) await assert.rejects(readResearchPage(gateway(operation, [invalid])), /invalid research result|symbol|indicator|score|clock|items|values|decimal|precision/i);
  await assert.rejects(readResearchPage(gateway(operation, [polarityRow], [{}], { market: { symbol: 'US.TSLA' } })), /wrong symbol/i);
  await assert.rejects(readResearchPage(gateway(operation, [])), /one aggregate row/i);
});

test('Gateway-projected indicator rows round-trip through the saved-result viewer without losing decimal tokens', async () => {
  const backtestWire = JSON.stringify({ ret_code: 0, data: {
    occurs_total: 12, occurs_up: 8, occurs_down: 4,
    probability_up: 'PROB_UP', probability_down: 'PROB_DOWN', avg_change_pct: 'AVG', max_up_pct: 'MAX_UP', max_down_pct: 'MAX_DOWN',
  } }).replace('"PROB_UP"', '66.666666666666666667').replace('"PROB_DOWN"', '33.333333333333333333')
    .replace('"AVG"', '1.234567890123456789').replace('"MAX_UP"', '9.876543210987654321').replace('"MAX_DOWN"', '-4.321098765432109876');
  const polarityWire = JSON.stringify({ ret_code: 0, data: {
    overall_score: 'SCORE', update_time: 1792915200123,
    items: [{ indicator_id: 1, indicator_name: 'RSI', polarity: 'OVER_SOLD', values: ['VALUE_ONE', 'VALUE_TWO'] }],
  } }).replace('"SCORE"', '-12.34567890123456789').replace('"VALUE_ONE"', '20.123456789012345678')
    .replace('"VALUE_TWO"', '-0.000000000000000000123');
  for (const [operation, inputs, wire] of [
    ['read.indicator-backtest', { symbol: 'US.AAPL', indicator_id: 7 }, backtestWire],
    ['read.indicator-polarity', { symbol: 'US.AAPL', period: 'HOUR_1' }, polarityWire],
  ]) {
    const projected = marketPage(marketRestSpecs[operation], inputs, wire);
    const page = await readResearchPage(gateway(operation, projected.rows, projected.decimals));
    assert.equal(page.rows.length, 1);
    assert.deepEqual(JSON.parse(JSON.stringify(page.rows)), page.rows);
    if (operation === 'read.indicator-backtest') {
      assert.equal(page.rows[0].probability_up, '66.666666666666666667');
      assert.equal(page.rows[0].avg_change_pct, '1.234567890123456789');
      assert.equal(page.rows[0].period, 'DAY_1');
      assert.equal(page.rows[0].polarity, 'OVER_SOLD');
    } else {
      assert.equal(page.rows[0].overall_score, '-12.34567890123456789');
      assert.deepEqual(page.rows[0].items[0].values, ['20.123456789012345678', '-0.000000000000000000123']);
    }
  }
});
