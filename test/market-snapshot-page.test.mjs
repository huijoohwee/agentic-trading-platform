import test from 'node:test';
import assert from 'node:assert/strict';
import { describeMoomooMarketSnapshot, marketRestRoutes } from 'agentic-gateway/connectors/moomoo-market-rest';
import { marketPage, marketRequest, marketRestSpecs, requiresMarketRest, snapshotMcpSpecs } from '../runtime/moomoo-market-rest.mjs';
import { researchMapping } from '../runtime/moomoo-research.mjs';
import { sha } from '../runtime/core.mjs';
import { researchDisplaySchema } from '../src/research-display-schema.mjs';
import { readResearchPage } from '../src/research-page.mjs';

const operation = 'read.market-snapshot', spec = marketRestSpecs[operation], descriptor = describeMoomooMarketSnapshot();
const symbol = 'HK.00700', at = Date.UTC(2026, 10, 24);
const snapshotRow = (code = symbol) => ({
  symbol: code, code, name: 'TENCENT', update_time: 1792915200, data_date: '2026-11-24',
  last_price: '9007199254740993.100000000000000001', open_price: '484.000000000000000001',
  high_price: '484.500000000000000001', low_price: '483.750000000000000001',
  prev_close_price: '481.600000000000000001', volume: '9007199254740993',
  turnover: '656062000.000000000000000001', suspension: false,
  bid_vol: '9223372036854775807', ask_vol: '0', future_last_settle_price: '481.625000000000000001',
  future_position: '9007199254740993', future_position_change: '-9007199254740993',
  future_ex_data: { last_settle_price: '481.625000000000000001', position: '9223372036854775807',
    position_change: '-9223372036854775808' },
  event_contract_ex_data: { settle_result: 0, settle_value: '0.000000000000000001', settle_time: 1792915200,
    open_interest: '9007199254740993', liquidity: '42' },
});
function gateway(rows, codeList = [symbol, 'US.AAPL']) {
  return { status: 'OK', request_id: 'fixture-market-snapshot', ledger_revision: 2,
    provenance: { provider: 'local-test', source: 'PROVIDER', operation },
    data: { source: 'AUTHENTICATED_ADAPTER', at, market: { code_list: codeList }, rows,
      decimals: rows.map(() => ({})) } };
}
const open = (rows, codeList) => readResearchPage(gateway(rows, codeList));

test('market snapshot REST, MCP and display schemas follow the pinned batch contract', () => {
  assert.equal(spec.method + ' ' + spec.path, marketRestRoutes[spec.tool]);
  assert.equal(spec.method + ' ' + spec.path, 'POST /api/v1.0/quote/snapshot');
  assert.equal(requiresMarketRest(operation, spec.tool), false);
  assert.equal(Object.hasOwn(researchMapping.operations, operation), false);
  assert.equal(snapshotMcpSpecs[operation].tool, spec.tool);
  assert.equal(snapshotMcpSpecs[operation].projection_digest, sha(descriptor));
  const schema = researchDisplaySchema[operation];
  assert.deepEqual(schema.columns, Object.keys(descriptor.fields));
  assert.deepEqual(schema.optional, descriptor.optional);
  assert.deepEqual(schema.text, descriptor.text);
  assert.deepEqual(schema.integers, descriptor.integers);
  assert.deepEqual(schema.integerText, descriptor.integer_text);
  assert.deepEqual(schema.booleans, descriptor.booleans);
  assert.deepEqual(schema.decimalText, descriptor.decimal_text);
  assert.equal(schema.rowLimit, 400);
  assert.deepEqual(schema.objects.future_ex_data.integerText, ['position', 'position_change']);
  assert.deepEqual(schema.objects.event_contract_ex_data.integers, ['settle_result', 'settle_time']);
  assert.deepEqual(schema.objects.event_contract_ex_data.integerText, ['open_interest', 'liquidity']);
});

test('market snapshot request binding accepts 1 and 400 unique symbols and refuses malformed or oversized batches', () => {
  const request = code_list => marketRequest(spec, { code_list }, { name: spec.tool,
    schema_digest: spec.schema_digest, inputs_digest: sha({ code_list }) });
  assert.deepEqual(request([symbol]).body, { code_list: [symbol] });
  const codes = Array.from({ length: 400 }, (_, index) => 'US.S' + index);
  assert.deepEqual(request(codes).body, { code_list: codes });
  for (const code_list of [[], [symbol, symbol], ['hk.00700'], ['../HK.00700'], ['A'.repeat(33) + '.X'],
    [...codes, 'US.EXTRA'], 'HK.00700', [1], null]) {
    assert.throws(() => request(code_list), /INVALID_PARAMETER/);
  }
  assert.throws(() => marketRequest(spec, { code_list: [symbol], limit: 1 }, { name: spec.tool,
    schema_digest: spec.schema_digest, inputs_digest: sha({ code_list: [symbol], limit: 1 }) }), /INVALID_PARAMETER/);
});

test('market snapshot projection preserves exact JSON number tokens and nested objects', () => {
  const row = snapshotRow();
  row.last_price = '__EXACT_LAST__';
  row.volume = '__EXACT_VOLUME__';
  const wire = JSON.stringify({ ret_code: 0, data: { snapshot_list: [row] } })
    .replace('"__EXACT_LAST__"', '9007199254740993.100000000000000001')
    .replace('"__EXACT_VOLUME__"', '9007199254740993');
  const projected = marketPage(spec, { code_list: [symbol] }, wire).rows[0];
  assert.equal(projected.last_price, '9007199254740993.100000000000000001');
  assert.equal(projected.volume, '9007199254740993');
  assert.deepEqual(projected.future_ex_data, row.future_ex_data);
  assert.deepEqual(projected.event_contract_ex_data, row.event_contract_ex_data);
  assert.equal(projected.future_last_settle_price, row.future_last_settle_price);
  assert.equal(projected.future_position, row.future_position);
  assert.equal(projected.future_position_change, row.future_position_change);
});

test('saved market snapshot preserves exact fields, partial results, empty results and nested objects', async () => {
  const rows = [snapshotRow()];
  const page = await open(rows);
  assert.deepEqual(page.rows, rows);
  assert.equal(page.pagination, null);
  assert.match(page.units, /1–400 unique requested symbols/);
  assert.match(page.units, /exact decimal and integer text/);
  assert.deepEqual((await open([], [symbol, 'US.AAPL'])).rows, []);
  const { future_ex_data, event_contract_ex_data, bid_vol, ...minimal } = rows[0];
  assert.deepEqual((await open([minimal])).rows, [minimal]);
});

test('saved market snapshot enforces request binding, row bounds and unique requested identities', async () => {
  const row = snapshotRow();
  const missing = gateway([row]); delete missing.data.market.code_list;
  await assert.rejects(readResearchPage(missing), /snapshot request|market symbol/i);
  for (const codeList of [[], [symbol, symbol], ['hk.00700'], Array.from({ length: 401 }, (_, i) => 'US.S' + i)])
    await assert.rejects(open([row], codeList), /snapshot request|market symbol/i);
  await assert.rejects(open([{ ...row, code: 'US.AAPL' }]), /mismatched symbols/);
  await assert.rejects(open([{ ...row, symbol: 'US.AAPL', code: 'US.AAPL' }], [symbol]), /not requested/);
  await assert.rejects(open([row, row]), /Duplicate saved snapshot row/);
  await assert.rejects(open(Array.from({ length: 401 }, (_, i) => snapshotRow('US.S' + i)),
    Array.from({ length: 401 }, (_, i) => 'US.S' + i)), /invalid research result/i);
});

test('saved market snapshot rejects decimal, integer, date and nested shape drift', async () => {
  const row = snapshotRow();
  for (const invalid of [
    { ...row, last_price: 484.125 }, { ...row, last_price: '1e999' }, { ...row, last_price: '9'.repeat(97) },
    { ...row, volume: 9007199254740993 }, { ...row, volume: '-1' },
    { ...row, volume: '9223372036854775808' }, { ...row, future_position_change: '9223372036854775808' },
    { ...row, update_time: -1 }, { ...row, update_time: 1.5 }, { ...row, suspension: 0 },
    { ...row, data_date: '2026-02-30' }, { ...row, data_date: '20261124' },
    { ...row, future_ex_data: { ...row.future_ex_data, position_change: '-9223372036854775809' } },
    { ...row, future_ex_data: { ...row.future_ex_data, last_settle_price: 481.625 } },
    { ...row, event_contract_ex_data: { ...row.event_contract_ex_data, open_interest: '9007199254740993.1' } },
    { ...row, event_contract_ex_data: { settle_result: 0, settle_value: '1', settle_time: 1792915200,
      open_interest: '1' } },
  ]) await assert.rejects(open([invalid]), /invalid research result|snapshot|precision/i);
});
