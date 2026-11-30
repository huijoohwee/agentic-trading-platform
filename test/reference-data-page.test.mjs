import test from 'node:test';
import assert from 'node:assert/strict';
import { describeMoomooReferenceData } from 'agentic-gateway/connectors/moomoo-reference-data';
import { marketPage, marketRestSpecs } from '../runtime/moomoo-market-rest.mjs';
import { referenceDataTools } from '../src/moomoo-research-tools.mjs';
import { researchDisplaySchema } from '../src/research-display-schema.mjs';
import { readResearchPage } from '../src/research-page.mjs';

const at = Date.UTC(2026, 10, 24);
function gateway(operation, rows, decimals = rows.map(() => ({})), metadata = {}) {
  return { status: 'OK', request_id: 'reference-data-page', ledger_revision: 3,
    provenance: { provider: 'local-reference-data', source: 'PROVIDER', operation },
    data: { source: 'AUTHENTICATED_ADAPTER', at, rows, decimals, ...metadata } };
}
const searchRow = { market: 'HK', code: 'HK.00700', name: 'Tencent', sc_name: '腾讯控股', tc_name: '騰訊控股',
  sec_type: 'EQUITY', stock_id: '9007199254740993' };
const basicRow = { code: 'HK.00700', name: 'Tencent', lot_size: 100, stock_type: 'STOCK', listing_date: 20261120,
  stock_id: '9007199254740993', suspension: false, state: 'NORMAL', contract_size: null, main_contract: true,
  stock_child_type: 'EQUITY', sc_name: '腾讯控股', tc_name: '騰訊控股', exchange: 'HK', stock_owner: 'TENCENT' };
const historicalRow = { symbol: 'HK.00700', date: '2026-11-20', code: '00700', src_code: 'HK.00700', exchange: 'HK',
  name: 'Tencent', sc_name: '腾讯控股', tc_name: '騰訊控股', listing_time: 1780000000000, delisting_flag: false,
  delisting_time: 1780000000000 };

test('reference-data display schemas follow Gateway descriptors, exact fields, nullability and row limits', () => {
  for (const [operation, tool] of Object.entries(referenceDataTools)) {
    const descriptor = describeMoomooReferenceData(tool), schema = researchDisplaySchema[operation];
    assert.deepEqual([...schema.columns, ...(schema.optional ?? [])].sort(), Object.keys(descriptor.fields).sort());
    assert.deepEqual(schema.decimalText ?? [], descriptor.decimal_text ?? []);
    assert.deepEqual(schema.integers ?? [], descriptor.integers ?? []);
    assert.deepEqual(schema.booleans ?? [], descriptor.booleans ?? []);
    assert.deepEqual(schema.nullable ?? [], descriptor.nullable ?? []);
    assert.equal(schema.rowLimit, descriptor.row_limit ? descriptor.params[descriptor.row_limit.input].integer[1] : descriptor.series_limit);
    assert.ok(schema.units);
  }
  assert.equal(researchDisplaySchema['read.search-quote'].rowLimit, 100);
  assert.equal(researchDisplaySchema['read.stock-basicinfo'].rowLimit, 400);
  assert.equal(researchDisplaySchema['read.historical-info'].rowLimit, 600);
});

test('saved search results preserve exact identifiers, localized names and optional absence', async () => {
  const operation = 'read.search-quote';
  const page = await readResearchPage(gateway(operation, [searchRow]));
  assert.deepEqual(page.rows, [searchRow]);
  assert.equal(page.pagination, null);
  const { stock_id, ...withoutId } = searchRow;
  assert.deepEqual((await readResearchPage(gateway(operation, [withoutId]))).rows, [withoutId]);
  assert.deepEqual((await readResearchPage(gateway(operation, []))).rows, []);
  for (const invalid of [
    { ...searchRow, code: 'bad symbol' }, { ...searchRow, sec_type: -1 }, { ...searchRow, sec_type: 1.5 },
    { ...searchRow, sec_type: 9007199254740993 }, { ...searchRow, stock_id: 9007199254740993 },
    { ...searchRow, stock_id: '-1' }, { ...searchRow, stock_id: '1.5' }, { ...searchRow, stock_id: '9'.repeat(97) },
  ]) await assert.rejects(readResearchPage(gateway(operation, [invalid])), /invalid research result|security type|exact identifier|search symbol|precision/i);
  await assert.rejects(readResearchPage(gateway(operation, Array(101).fill(searchRow))), /invalid research result/i);
});

test('saved stock basic info accepts partial sets and nullable contracts while rejecting duplicates and unsafe integers', async () => {
  const operation = 'read.stock-basicinfo';
  const page = await readResearchPage(gateway(operation, [basicRow]));
  assert.deepEqual(page.rows, [basicRow]);
  assert.equal(page.rows[0].contract_size, null);
  const { sc_name, tc_name, exchange, stock_owner, ...minimal } = basicRow;
  assert.deepEqual((await readResearchPage(gateway(operation, [minimal]))).rows, [minimal]);
  assert.deepEqual((await readResearchPage(gateway(operation, []))).rows, []);
  for (const invalid of [
    { ...basicRow, lot_size: -1 }, { ...basicRow, lot_size: 1.5 }, { ...basicRow, listing_date: -1 },
    { ...basicRow, listing_date: 9007199254740993 }, { ...basicRow, stock_id: 42 }, { ...basicRow, stock_id: '-1' },
    { ...basicRow, suspension: 0 }, { ...basicRow, main_contract: 'true' }, { ...basicRow, contract_size: -1 },
    { ...basicRow, contract_size: 1.5 },
  ]) await assert.rejects(readResearchPage(gateway(operation, [invalid])), /invalid research result|lot size|listing date|exact identifier|contract|precision/i);
  await assert.rejects(readResearchPage(gateway(operation, [basicRow, basicRow])), /duplicate stock-basicinfo/i);
  await assert.rejects(readResearchPage(gateway(operation, Array(401).fill({ ...basicRow, code: 'HK.' + String(1).padStart(5, '0') }))), /invalid research result/i);
});

test('saved historical lookup binds one symbol and date, preserves optional clocks and accepts empty results', async () => {
  const operation = 'read.historical-info';
  const page = await readResearchPage(gateway(operation, [historicalRow]));
  assert.deepEqual(page.rows, [historicalRow]);
  assert.equal(page.symbol, 'HK.00700');
  const { listing_time, delisting_flag, delisting_time, ...minimal } = historicalRow;
  assert.deepEqual((await readResearchPage(gateway(operation, [minimal]))).rows, [minimal]);
  assert.deepEqual((await readResearchPage(gateway(operation, []))).rows, []);
  const emptyBound = await readResearchPage(gateway(operation, [], [], { market: { symbol: 'HK.00700' } }));
  assert.equal(emptyBound.symbol, 'HK.00700');
  for (const invalid of [
    { ...historicalRow, symbol: 'bad' }, { ...historicalRow, date: '2026-02-30' },
    { ...historicalRow, listing_time: -1 }, { ...historicalRow, listing_time: 8.64e12 + 1 },
    { ...historicalRow, delisting_time: 1.5 }, { ...historicalRow, delisting_flag: 0 },
  ]) await assert.rejects(readResearchPage(gateway(operation, [invalid])), /invalid research result|symbol|market date|listing clock|delisting/i);
  await assert.rejects(readResearchPage(gateway(operation, [historicalRow, { ...historicalRow, date: '2026-11-21' }])), /mixed historical-info/i);
  await assert.rejects(readResearchPage(gateway(operation, [historicalRow, { ...historicalRow, symbol: 'US.AAPL' }])), /mixed historical-info/i);
  await assert.rejects(readResearchPage(gateway(operation, [historicalRow], [{}], { market: { symbol: 'US.AAPL' } })), /wrong symbol/i);
  await assert.rejects(readResearchPage(gateway(operation, Array(601).fill(historicalRow))), /invalid research result/i);
});

test('Gateway-projected reference rows round-trip through the saved-result viewer as plain exact values', async () => {
  const cases = [
    ['read.search-quote', { keyword: 'Tencent' }, { ret_code: 0, data: { items: [{ ...searchRow, stock_id: 'idToken' }] } }, '9007199254740993'],
    ['read.stock-basicinfo', { code_list: ['HK.00700', 'US.AAPL'] }, { ret_code: 0, data: { basic_list: [basicRow] } }, '9007199254740993'],
    ['read.historical-info', { symbol: 'HK.00700', date: '2026-11-20' }, { ret_code: 0, data: { items: [historicalRow] } }, 'HK.00700'],
  ];
  for (const [operation, inputs, response, expected] of cases) {
    const wire = operation === 'read.search-quote' ? JSON.stringify(response).replace('"idToken"', '9007199254740993') : JSON.stringify(response);
    const projected = marketPage(marketRestSpecs[operation], inputs, wire);
    const page = await readResearchPage(gateway(operation, projected.rows, projected.decimals));
    assert.equal(page.rows.length, 1);
    assert.ok(Object.values(page.rows[0]).every(value => value === null || ['string', 'number', 'boolean'].includes(typeof value)));
    assert.deepEqual(JSON.parse(JSON.stringify(page.rows)), page.rows);
    if (operation === 'read.historical-info') assert.equal(page.rows[0].symbol, expected);
    else assert.equal(page.rows[0].stock_id, expected);
  }
});
