import test from 'node:test';
import assert from 'node:assert/strict';
import { researchMapping, researchMcpMapping, researchToolArguments } from '../runtime/moomoo-research.mjs';
import { marketRestSpecs, requiresMarketRest } from '../runtime/moomoo-market-rest.mjs';
import { sha } from '../runtime/core.mjs';
import { createGateway } from '../runtime/gateway.mjs';
import { createGatewayMcp } from '../runtime/gateway-mcp.mjs';
import { createRestMarketReadAdapter } from '../runtime/rest-market-read.mjs';
import { createMarketReadBoundary } from '../runtime/market-ingestion.mjs';
import { createProviderRegistry, validateProviderDefinition } from '../runtime/provider-mapping.mjs';
import {
  adapterFor, attestation, budgetScope, calendarResponse, calendarSpec, candidate,
  definition, fakeRest, fixture, grant, inputs, keys, mapping, now,
  researchRead, responseDescriptor, scope, tools,
} from './runtime-rest-market-fixture.mjs';

test('REST calendar read preserves market-local dates, microsecond time, decimal price and null estimates on the shared $0 counter', async t => {
  const { store } = await fixture(t);
  const provider = fakeRest();
  const boundary = createMarketReadBoundary({ store, scope, candidate, keys, adapter: adapterFor(provider), now });
  const result = await boundary({ operation: 'read.calendar', inputs, grant: grant() });
  assert.equal(result.source, 'AUTHENTICATED_ADAPTER');
  assert.equal(result.rows[0].earnings_date, '2026-11-19');
  assert.equal(result.rows[0].earnings_timestamp, 1710000000000000);
  assert.equal(result.decimals[0].earnings_timestamp, '1710000000000000');
  assert.equal(result.decimals[0].price, '100.25');
  assert.equal(result.rows[0].price, 100.25);
  assert.equal(result.rows[1].eps_actual, null);
  assert.equal(result.rows[1].eps_predict, 1.3);
  assert.equal(result.cost.tool_calls, 1);
  assert.equal(provider.calls[0].method, 'GET');
  assert.equal(provider.calls[0].url, 'https://webapi.moomoo.com/api/v1.0/quote/earnings-calendar?market=US&begin_date=2026-11-19&end_date=2026-11-21&count=2');
  assert.equal(provider.calls[0].authorization, 'Bearer fixture-token-000000');
  assert.equal(store.read(budgetScope).telemetry[sha('cost:grant-one')].calls, 12);
});

test('REST schema drift, mapping drift and write-like tools are refused', async t => {
  const { store } = await fixture(t);
  const provider = fakeRest();
  const boundary = createMarketReadBoundary({ store, scope, candidate, keys, adapter: adapterFor(provider), now });
  await assert.rejects(boundary({ operation: 'read.calendar', inputs, grant: grant('drift', 'drift', { tools: [{ ...tools[0], schema_digest: sha('wrong') }] }) }), /SCHEMA_DRIFT/);
  await assert.rejects(boundary({ operation: 'read.calendar', inputs, grant: grant('map', 'map', { mapping_digest: sha('wrong') }) }), /MAPPING_DRIFT/);
  assert.throws(() => createRestMarketReadAdapter({ provider: definition, token: 'fixture-token-000000', attestation, scope, candidate, fetchImpl: provider.fetchImpl, now,
    mapping: { protocol: '1.0', operations: { 'read.calendar': { ...calendarSpec, tool: 'trading_order_place' } } } }), /SCOPE_DENIED/);
});

test('the single counter denies REST reads once the budget is exhausted', async t => {
  const { store } = await fixture(t);
  const provider = fakeRest();
  const boundary = createMarketReadBoundary({ store, scope, candidate, keys, adapter: adapterFor(provider), now });
  await boundary({ operation: 'read.calendar', inputs, grant: grant('first', 'shared') });
  await assert.rejects(boundary({ operation: 'read.calendar', inputs, grant: grant('second', 'shared') }), /BUDGET_HALT/);
});

test('invalid market, over-long window and provider ret_code refusals are typed; no_data is an empty observation', async t => {
  const { store } = await fixture(t);
  const boundary = createMarketReadBoundary({ store, scope, candidate, keys, adapter: adapterFor(fakeRest()), now });
  await assert.rejects(boundary({ operation: 'read.calendar', inputs: { ...inputs, market: 'XX' }, grant: grant('m', 'm') }), /INVALID_PARAMETER/);
  await assert.rejects(boundary({ operation: 'read.calendar', inputs: { ...inputs, begin_date: '2026-11-19', end_date: '2026-11-27' }, grant: grant('w', 'w') }), /INVALID_PARAMETER/);
  const rejected = createMarketReadBoundary({ store, scope, candidate, keys, adapter: adapterFor(fakeRest({ result: { ret_code: -3, ret_msg: 'invalid_parameter' } })), now });
  await assert.rejects(rejected({ operation: 'read.calendar', inputs, grant: grant('r', 'r') }), /PROVIDER_ERROR/);
  const empty = createMarketReadBoundary({ store, scope, candidate, keys, adapter: adapterFor(fakeRest({ result: { ret_code: -10, ret_msg: 'no_data' } })), now });
  const page = await empty({ operation: 'read.calendar', inputs, grant: grant('e', 'e') });
  assert.deepEqual(page.rows, []);
  assert.deepEqual(page.decimals, []);
});

test('precision loss on microsecond time and oversize pages are refused', async t => {
  const { store } = await fixture(t);
  const unsafe = { ret_code: 0, data: { items: [{ ...calendarResponse.data.items[0], earnings_timestamp: 9007199254740993 }] } };
  const loss = createMarketReadBoundary({ store, scope, candidate, keys, adapter: adapterFor(fakeRest({ result: unsafe })), now });
  await assert.rejects(loss({ operation: 'read.calendar', inputs, grant: grant('p', 'p') }), /PRECISION_UNKNOWN/);
  const largeResponse = adapterFor(fakeRest({ result: { padding: 'x'.repeat(480_000) } }));
  const limited = createMarketReadBoundary({ store, scope, candidate, keys, adapter: largeResponse, now });
  await assert.rejects(limited({ operation: 'read.calendar', inputs, grant: grant('wire', 'wire') }), /INPUT_TOO_LARGE/);
  const big = { ret_code: 0, data: { items: Array.from({ length: 601 }, () => calendarResponse.data.items[0]) } };
  const oversize = createMarketReadBoundary({ store, scope, candidate, keys, adapter: adapterFor(fakeRest({ result: big })), now });
  await assert.rejects(oversize({ operation: 'read.calendar', inputs, grant: grant('b', 'b') }), /INVALID_PAGE/);
});

test('REST transport pins are reviewed: MCP pins preserved, wrong REST protocol refused', () => {
  assert.equal(validateProviderDefinition(definition).definition.transport.kind, 'REST');
  assert.throws(() => validateProviderDefinition({ ...definition, transport: { kind: 'REST', origin: 'https://webapi.moomoo.com/', protocol: '2.0' } }), /INVALID_TRANSPORT_PIN/);
  assert.throws(() => validateProviderDefinition({ ...definition, transport: { kind: 'REST', origin: 'https://webapi.moomoo.com/', protocol: '2025-11-25' } }), /INVALID_TRANSPORT_PIN/);
  assert.throws(() => validateProviderDefinition({ ...definition, transport: { kind: 'MCP', origin: 'https://webapi.moomoo.com/', protocol: '1.0' } }), /INVALID_TRANSPORT_PIN/);
});

test('gateway admits a PROVIDER REST read with identical HTTP and MCP decisions and refuses unallowlisted tools', async t => {
  const { store } = await fixture(t);
  const provider = fakeRest();
  const boundary = createMarketReadBoundary({ store, scope, candidate, keys, adapter: adapterFor(provider), now });
  const capability = { provider: 'labelled-calendar-adapter', adapter_version: '1', adapter_digest: sha('adapter'), schema_digest: sha(responseDescriptor),
    mapping_digest: sha(mapping), transport: 'REST', protocol: '1.0', source: 'PROVIDER', mode: 'account', operations: ['read.calendar'], allowlist: ['quote.earnings-calendar'],
    cost: { hard_cap_usd: 0, deny_at_exhaustion: true }, qualification: { status: 'QUALIFIED', receipt_digest: sha('receipt'), expires_utc: '2026-11-20T16:00:00Z' } };
  const gateway = createGateway({ store, scope, candidate, capabilities: [capability], keys, audienceToken: 'fixture-audience-token-0000000000',
    providers: createProviderRegistry([definition]),
    readers: { 'read.calendar': async ({ inputs }) => boundary({ operation: 'read.calendar', inputs, grant: inputs.grant }) }, now });
  const mcp = createGatewayMcp({ gateway });
  const request = { contract_version: '1', request_id: 'req-rest-one', capability_digest: sha(capability), operation: 'read.calendar', scope,
    inputs: { ...inputs, grant: grant('gw', 'gw') }, deadline_utc: '2026-11-20T15:05:00Z' };
  const admitted = await gateway.admit(request, 'Bearer fixture-audience-token-0000000000');
  assert.equal(admitted.status, 'OK');
  assert.equal(admitted.data.source, 'AUTHENTICATED_ADAPTER');
  assert.equal(admitted.provenance.source, 'PROVIDER');
  const viaMcp = await mcp.handle({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'read.calendar', arguments: request } }, 'Bearer fixture-audience-token-0000000000');
  assert.deepEqual(viaMcp.result.structuredContent, admitted);
  const denied = await gateway.admit({ ...request, request_id: 'req-rest-two', inputs: { ...inputs, grant: grant('gw2', 'gw2', { tools: [{ ...tools[0], name: 'quote_other' }] }) } }, 'Bearer fixture-audience-token-0000000000');
  assert.equal(denied.status, 'REFUSED');
  assert.equal(denied.error.code, 'UNAUTHORIZED');
});

test('intraday flow binds the symbol and session, preserving signed amounts and local currency units', async t => {
  const point = { capital_flow_item_time: 1780536660000, in_flow: '-312.0500', super_in_flow: -312.05,
    big_in_flow: 0, mid_in_flow: 0, sml_in_flow: 0 };
  const result = await researchRead(t, 'read.capital-flow', { symbol: 'HK.00700', section: 'NORMAL' },
    { ret_code: 0, data: { flow_list: [point], last_valid_time: point.capital_flow_item_time } },
    calls => assert.deepEqual(calls.map(c => c.url), ['https://webapi.moomoo.com/api/v1.0/quote/HK.00700/capital-flow?section=NORMAL']));
  assert.equal(result.decimals[0].in_flow, '-312.0500');
  assert.equal(result.last_valid_time_ms, point.capital_flow_item_time);
  const empty = await researchRead(t, 'read.capital-flow', { symbol: 'HK.00700' },
    { ret_code: 0, data: { flow_list: [], last_valid_time: null } });
  assert.deepEqual(empty.rows, []);
  assert.equal(empty.last_valid_time_ms, null);
  await assert.rejects(researchRead(t, 'read.capital-flow', { symbol: 'no symbol' }, {},
    calls => assert.equal(calls.length, 0)), /INVALID_PARAMETER/);
});

test('analyst consensus binds the symbol, preserves the rating scale, ratios, prices and seconds clock, and propagates provider errors', async t => {
  const inputs = { symbol: 'HK.00700' };
  const data = { rating: 5, total: 44, strong_buy: '0.5000', buy: '0.2500', hold: '0.1500', underperform: '0.0500',
    sell: '0.0500', average: '9007199254740993.1000', highest: '20.0000', lowest: '8.0000',
    num_of_target_analysts: 38, update_time: 1780194341, update_time_str: '2026-05-31' };
  const result = await researchRead(t, 'read.analyst-consensus', inputs, { ret_code: 0, data },
    calls => assert.deepEqual(calls.map(c => c.url), ['https://webapi.moomoo.com/api/v1.0/quote/HK.00700/research/analyst-consensus']));
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].symbol, 'HK.00700');
  assert.equal(result.rows[0].rating, 5);
  assert.equal(result.rows[0].total, 44);
  assert.equal(result.rows[0].strong_buy, '0.5000');
  assert.equal(result.rows[0].average, '9007199254740993.1000');
  assert.equal(result.rows[0].num_of_target_analysts, 38);
  assert.equal(result.rows[0].update_time, 1780194341);
  assert.equal(result.rows[0].update_time_str, '2026-05-31');
  assert.equal(result.pagination, undefined);
  await assert.rejects(researchRead(t, 'read.analyst-consensus', inputs, { ret_code: -10 }), /NO_DATA/);
  await assert.rejects(researchRead(t, 'read.analyst-consensus', inputs, { ret_code: -9 }), /PERMISSION_DENIED/);
  await assert.rejects(researchRead(t, 'read.analyst-consensus', { symbol: 'no symbol' }, {},
    calls => assert.equal(calls.length, 0)), /INVALID_PARAMETER/);
});

test('owner plate shares a REST projection, binds one symbol and preserves sector names, plate identity, type and optional translations', async t => {
  const operation = 'read.owner-plate', spec = marketRestSpecs[operation], inputs = { symbol: 'HK.00700' };
  assert.equal(requiresMarketRest(operation, spec.tool), false);
  assert.equal(Object.hasOwn(researchMapping.operations, operation), false);
  assert.equal(Object.hasOwn(researchMcpMapping.operations, operation), false);
  assert.throws(() => researchToolArguments(operation, inputs), /INVALID_MAPPING/);
  const sector = { name: '富途控股', sc_name: '富途控股', tc_name: '富途控股', plate_code: 'US.LIST2517',
    plate_name: 'Popular Chinese Concept Stocks', plate_sc_name: '热门中概股', plate_tc_name: '熱門中概股', plate_type: 'CONCEPT' };
  const result = await researchRead(t, operation, inputs, { ret_code: 0, data: { sectors: [sector] } }, calls =>
    assert.deepEqual(calls.map(call => call.url), ['https://webapi.moomoo.com/api/v1.0/quote/HK.00700/owner-plate']));
  assert.deepEqual(result.rows, [{ symbol: inputs.symbol, ...sector }]);
  assert.deepEqual(result.decimals, [{}]);
  assert.equal(result.pagination, undefined);
  const minimal = { name: '富途控股', plate_code: 'US.LIST2260', plate_name: '资本市场', plate_type: 'INDUSTRY' };
  assert.deepEqual((await researchRead(t, operation, inputs, { ret_code: 0, data: { sectors: [minimal] } })).rows,
    [{ symbol: inputs.symbol, ...minimal }]);
  assert.deepEqual((await researchRead(t, operation, inputs, { ret_code: 0, data: { sectors: [] } })).rows, []);
  for (const [code, reason] of [[-3, 'INVALID_PARAMETER'], [-7, 'INVALID_SYMBOL'], [-4, 'PROVIDER_ERROR']])
    await assert.rejects(researchRead(t, operation, inputs, { ret_code: code }), new RegExp(reason));
  for (const data of [{ sectors: null }, { sectors: [{ ...minimal, plate_type: 'INDUSTRY ' }] },
    { sectors: [{ ...minimal, sc_name: null }] }, { sectors: Array.from({ length: 601 }, () => minimal) }])
    await assert.rejects(researchRead(t, operation, inputs, { ret_code: 0, data }), /INVALID_PAGE/);
  await assert.rejects(researchRead(t, operation, { symbol: 'hk.00700' }, {}, calls => assert.equal(calls.length, 0)),
    /INVALID_PARAMETER/);
  await assert.rejects(researchRead(t, operation, { ...inputs, limit: 1 }, {}, calls => assert.equal(calls.length, 0)),
    /INVALID_PARAMETER/);
});

test('rt-data binds symbol and session over REST, preserving sections, clocks, exact decimals and scaled volume', async t => {
  const operation = 'read.rt-data', spec = marketRestSpecs[operation], inputs = { symbol: 'HK.00700', request_section: 'FULL' };
  assert.equal(requiresMarketRest(operation, spec.tool), false);
  assert.equal(Object.hasOwn(researchMapping.operations, operation), false);
  assert.equal(Object.hasOwn(researchMcpMapping.operations, operation), false);
  const point = { time: 1780450200000, open: 484, high: 484.5, low: 483.75, cur_price: 484.125,
    volume: 1355500, turnover: 656062000 };
  const section = { code: inputs.symbol, name: 'TENCENT', sc_name: '腾讯控股', tc_name: '騰訊控股',
    trade_section: 'MORNING', last_close: 481.6, point_list: [point] };
  const data = { volume_precision: 3, section_list: [section, { ...section, trade_section: 'AFTERNOON', point_list: [] }] };
  const result = await researchRead(t, operation, inputs, { ret_code: 0, data }, calls =>
    assert.deepEqual(calls.map(call => call.url), ['https://webapi.moomoo.com/api/v1.0/quote/HK.00700/rt-data?request_section=FULL']));
  assert.equal(result.rows.length, 2);
  assert.equal(result.rows[0].symbol, inputs.symbol);
  assert.equal(result.rows[0].request_section, 'FULL');
  assert.equal(result.rows[0].last_close, '481.6');
  assert.equal(result.rows[0].point_list[0].time, 1780450200000);
  assert.equal(result.rows[0].point_list[0].cur_price, '484.125');
  assert.equal(result.rows[0].point_list[0].raw_volume, 1355500);
  assert.equal(result.rows[0].point_list[0].volume, '1355.500');
  assert.deepEqual(result.rows[1].point_list, []);
  assert.deepEqual(result.decimals, [{}, {}]);
  assert.equal(result.pagination, undefined);
  const defaults = await researchRead(t, operation, { symbol: inputs.symbol }, { ret_code: 0, data }, calls =>
    assert.equal(calls[0].url, 'https://webapi.moomoo.com/api/v1.0/quote/HK.00700/rt-data'));
  assert.equal(defaults.rows[0].request_section, 'NORMAL');
  const empty = await researchRead(t, operation, inputs, { ret_code: 0, data: { volume_precision: 0, section_list: [] } });
  assert.deepEqual(empty.rows, []);
  for (const [code, reason] of [[-3, 'INVALID_PARAMETER'], [-4, 'PROVIDER_ERROR'], [-5, 'PROVIDER_ERROR'], [-6, 'PROVIDER_ERROR'], [1, 'PROVIDER_ERROR']])
    await assert.rejects(researchRead(t, operation, inputs, { ret_code: code }), new RegExp(reason));
  const zeroCalls = calls => assert.equal(calls.length, 0);
  for (const bad of [{ symbol: 'hk.00700' }, { ...inputs, request_section: 'normal' }, { ...inputs, request_section: 'CLOSED' },
    { ...inputs, limit: 1 }]) await assert.rejects(researchRead(t, operation, bad, {}, zeroCalls), /INVALID_PARAMETER/);
  await assert.rejects(researchRead(t, operation, { symbol: inputs.symbol }, { ret_code: 0, data }, zeroCalls, inputs), /SCOPE_DENIED/);
  for (const malformed of [
    { volume_precision: 19, section_list: [] },
    { volume_precision: 3, section_list: [{ ...section, code: 'US.AAPL' }] },
    { volume_precision: 3, section_list: [{ ...section, trade_section: 'CLOSED' }] },
    { volume_precision: 3, section_list: [section, section] },
    { volume_precision: 3, section_list: [{ ...section, point_list: [point, point] }] },
    { volume_precision: 3, section_list: [{ ...section, point_list: [{ ...point, volume: -1 }] }] },
    { volume_precision: 3, section_list: [{ ...section, point_list: [{ ...point, time: 9007199254740993 }] }] },
  ]) await assert.rejects(researchRead(t, operation, inputs, { ret_code: 0, data: malformed }),
    /INVALID_PAGE|SECURITY_MISMATCH|PRECISION_UNKNOWN/);
});

test('indicator backtest is REST-only, binds string selectors and preserves exact aggregate percentages', async t => {
  const operation = 'read.indicator-backtest', spec = marketRestSpecs[operation];
  const inputs = { symbol: 'US.AAPL', indicator_id: 7, polarity: 'OVER_BOUGHT', period: 'MINUTE_1' };
  assert.equal(requiresMarketRest(operation, spec.tool), true);
  assert.equal(Object.hasOwn(researchMapping.operations, operation), false);
  assert.equal(Object.hasOwn(researchMcpMapping.operations, operation), false);
  assert.throws(() => researchToolArguments(operation, inputs), /INVALID_MAPPING/);
  const data = { occurs_total: 12, occurs_up: 8, occurs_down: 4,
    probability_up: '66.666666666666666667', probability_down: '33.333333333333333333',
    avg_change_pct: '1.234567890123456789', max_up_pct: '9.876543210987654321', max_down_pct: '-4.321098765432109876' };
  const result = await researchRead(t, operation, inputs, { ret_code: 0, data }, calls =>
    assert.deepEqual(calls.map(call => call.url), ['https://webapi.moomoo.com/api/v1.0/quote/US.AAPL/indicator-backtest?indicator_id=7&polarity=OVER_BOUGHT&period=MINUTE_1']));
  assert.deepEqual(result.rows, [{ symbol: inputs.symbol, indicator_id: 7, polarity: 'OVER_BOUGHT', period: 'MINUTE_1', ...data }]);
  assert.deepEqual(result.decimals, [{}]);
  assert.equal(result.pagination, undefined);
  const defaults = await researchRead(t, operation, { symbol: inputs.symbol, indicator_id: 7 }, { ret_code: 0, data }, calls =>
    assert.equal(calls[0].url, 'https://webapi.moomoo.com/api/v1.0/quote/US.AAPL/indicator-backtest?indicator_id=7'));
  assert.equal(defaults.rows[0].polarity, 'OVER_SOLD');
  assert.equal(defaults.rows[0].period, 'DAY_1');
  for (const [code, reason] of [[-3, 'INVALID_PARAMETER'], [-7, 'INVALID_SYMBOL'], [-8, 'UNSUPPORTED'],
    [-9, 'PERMISSION_DENIED|SCOPE_DENIED'], [-10, 'NO_DATA'], [-11, 'RATE_LIMITED'], [-2, 'PROVIDER_ERROR']])
    await assert.rejects(researchRead(t, operation, inputs, { ret_code: code }), new RegExp(reason));
  const zeroCalls = calls => assert.equal(calls.length, 0);
  for (const bad of [{ symbol: 'us.aapl' }, { ...inputs, indicator_id: 0 }, { ...inputs, indicator_id: 16 },
    { ...inputs, indicator_id: '7' }, { ...inputs, polarity: 1 }, { ...inputs, period: 'DAY' }, { ...inputs, account: 'private' }])
    await assert.rejects(researchRead(t, operation, bad, {}, zeroCalls), /INVALID_PARAMETER/);
  await assert.rejects(researchRead(t, operation, { ...inputs, period: 'DAY_1' }, { ret_code: 0, data }, zeroCalls, inputs), /SCOPE_DENIED/);
  await assert.rejects(researchRead(t, operation, inputs, { ret_code: 0, data, pagination: { has_more: true } }), /INCOMPLETE_PAGE/);
  for (const malformed of [
    { occurs_total: 11, occurs_up: 8, occurs_down: 4 },
    { ...data, occurs_total: '12' }, { ...data, probability_up: '100.0001' }, { ...data, avg_change_pct: 'NaN' },
  ]) await assert.rejects(researchRead(t, operation, inputs, { ret_code: 0, data: malformed }), /INVALID_PAGE|PRECISION_UNKNOWN/);
});

test('indicator polarity is REST-only and preserves one aggregate with bounded nested exact values', async t => {
  const operation = 'read.indicator-polarity', spec = marketRestSpecs[operation], inputs = { symbol: 'US.AAPL', period: 'HOUR_1' };
  assert.equal(requiresMarketRest(operation, spec.tool), true);
  assert.equal(Object.hasOwn(researchMapping.operations, operation), false);
  assert.equal(Object.hasOwn(researchMcpMapping.operations, operation), false);
  const data = { overall_score: '-12.34567890123456789', update_time: 1792915200123, items: [
    { indicator_id: 1, indicator_name: 'RSI', polarity: 'OVER_SOLD', values: ['20.123456789012345678', '30.000000000000000001'] },
    { indicator_id: 15, indicator_name: 'MACD', polarity: 'NEUTRAL', values: [] },
  ] };
  const result = await researchRead(t, operation, inputs, { ret_code: 0, data }, calls =>
    assert.deepEqual(calls.map(call => call.url), ['https://webapi.moomoo.com/api/v1.0/quote/US.AAPL/indicator-polarity?period=HOUR_1']));
  assert.deepEqual(result.rows, [{ symbol: inputs.symbol, period: 'HOUR_1', ...data }]);
  assert.deepEqual(result.decimals, [{}]);
  assert.equal(result.pagination, undefined);
  const defaults = await researchRead(t, operation, { symbol: inputs.symbol }, { ret_code: 0, data }, calls =>
    assert.equal(calls[0].url, 'https://webapi.moomoo.com/api/v1.0/quote/US.AAPL/indicator-polarity'));
  assert.equal(defaults.rows[0].period, 'DAY_1');
  const empty = await researchRead(t, operation, inputs, { ret_code: 0, data: { ...data, items: [] } });
  assert.deepEqual(empty.rows[0].items, []);
  for (const [code, reason] of [[-3, 'INVALID_PARAMETER'], [-7, 'INVALID_SYMBOL'], [-8, 'UNSUPPORTED'],
    [-9, 'PERMISSION_DENIED|SCOPE_DENIED'], [-10, 'NO_DATA'], [-11, 'RATE_LIMITED'], [-2, 'PROVIDER_ERROR']])
    await assert.rejects(researchRead(t, operation, inputs, { ret_code: code }), new RegExp(reason));
  const zeroCalls = calls => assert.equal(calls.length, 0);
  for (const bad of [{ symbol: 'us.aapl' }, { ...inputs, period: 'DAY' }, { ...inputs, indicator_id: 1 }])
    await assert.rejects(researchRead(t, operation, bad, {}, zeroCalls), /INVALID_PARAMETER/);
  await assert.rejects(researchRead(t, operation, { symbol: inputs.symbol }, { ret_code: 0, data }, zeroCalls, inputs), /SCOPE_DENIED/);
  await assert.rejects(researchRead(t, operation, inputs, { ret_code: 0, data, pagination: { has_more: true } }), /INCOMPLETE_PAGE/);
  for (const malformed of [
    { ...data, items: [data.items[0], data.items[0]] },
    { ...data, items: Array(16).fill(data.items[0]) },
    { ...data, items: [{ ...data.items[0], values: Array(601).fill('1') }] },
    { ...data, items: [{ ...data.items[0], values: ['NaN'] }] },
    { ...data, update_time: '1792915200123' },
  ]) await assert.rejects(researchRead(t, operation, inputs, { ret_code: 0, data: malformed }), /INVALID_PAGE|PRECISION_UNKNOWN/);
});

test('stock splits bind the symbol, preserve exact par value and share decimals, reform type and date clocks, and propagate provider errors', async t => {
  const inputs = { symbol: 'HK.00700' };
  const split = { dir_deci_pub_date: 1395158400, dir_deci_pub_date_str: '2014-03-19', reform_type: 'SPLIT', rate: '1->5',
    ex_date: 1400083200, ex_date_str: '2014-05-15', sm_deci_date: 1399996800, sm_deci_date_str: '2014-05-14',
    event_status: 'Plan Implementation', scheme_statement: 'Each existing share split into five subdivided shares.',
    new_par_value: 0.00002, temp_share_code: '02988', temp_share_abbr_name: 'Tencent', new_trade_unit: 100,
    shares_after_effect: 9319999970, temp_trade_begin_date: 1400083200, temp_trade_begin_date_str: '2014-05-15',
    simul_trade_begin_date: 1400083200, simul_trade_begin_date_str: '2014-05-15',
    simul_trade_end_date: 1400169600, simul_trade_end_date_str: '2014-05-16' };
  const result = await researchRead(t, 'read.stock-splits', inputs, { ret_code: 0, data: { split_list: [split] } },
    calls => assert.deepEqual(calls.map(c => c.url), ['https://webapi.moomoo.com/api/v1.0/quote/HK.00700/corporate-actions/splits']));
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].symbol, 'HK.00700');
  assert.equal(result.rows[0].reform_type, 'SPLIT');
  assert.equal(result.rows[0].rate, '1->5');
  assert.equal(result.rows[0].new_par_value, '0.00002');
  assert.equal(result.rows[0].shares_after_effect, '9319999970');
  assert.equal(result.rows[0].ex_date, 1400083200);
  assert.equal(result.rows[0].ex_date_str, '2014-05-15');
  assert.equal(result.rows[0].new_trade_unit, 100);
  assert.equal(result.pagination, undefined);
  const empty = await researchRead(t, 'read.stock-splits', inputs, { ret_code: 0, data: { split_list: [] } });
  assert.deepEqual(empty.rows, []);
  await assert.rejects(researchRead(t, 'read.stock-splits', inputs, { ret_code: -3 }), /INVALID_PARAMETER/);
  await assert.rejects(researchRead(t, 'read.stock-splits', inputs, { ret_code: -7 }), /INVALID_SYMBOL/);
  await assert.rejects(researchRead(t, 'read.stock-splits', inputs, { ret_code: -2 }), /PROVIDER_ERROR/);
  await assert.rejects(researchRead(t, 'read.stock-splits', { symbol: 'no symbol' }, {},
    calls => assert.equal(calls.length, 0)), /INVALID_PARAMETER/);
});

test('stock buybacks bind symbol and opaque cursor, preserve HK and A-share fields exactly, and propagate provider refusals', async t => {
  const inputs = { symbol: 'HK.00700', next_key: 'opaque/+=', limit: 2 };
  const hk = { publ_date: 1767225600000, publ_date_str: '2026-01-01', end_date: 1769904000000, end_date_str: '2026-02-01',
    currency: 'HKD', share_type: 'Ordinary Shares', buy_back_sum: 1200, cumulative_sum: 3400,
    buy_back_money: '123456789.1000', percentage: '0.123400', high_price: '345.6700', low_price: '320.0100',
    cumulative_percentage: '0.456700' };
  const a = { change_reg_date: 1767225600000, change_reg_date_str: '2026-01-01', change_date: 1767312000000, change_date_str: '2026-01-02',
    advance_date: 1767398400000, advance_date_str: '2026-01-03', meet_pass_date: 1767484800000, meet_pass_date_str: '2026-01-04',
    start_date: 1767571200000, start_date_str: '2026-01-05', end_date: 1767657600000, end_date_str: '2026-01-06',
    pay_date: 1767744000000, pay_date_str: '2026-01-07', event_proce_desc: 'Repurchase for employee incentives.',
    seller: 'Example Issuer', buy_back_mode: 'Centralized bidding', share_type: 'A Shares', buy_back_sum: 5000,
    volume_floor: 100, volume_ceiling: 10000, buy_back_money: '987654321.0000', percentage: '0.250000',
    value_floor: '1000000.00', value_ceiling: '9000000.00', price_floor: '10.0000', price_ceiling: '12.5000' };
  const data = { hk_buy_back_list: [hk], a_buy_back_list: [a] };
  const first = await researchRead(t, 'read.stock-buybacks', inputs,
    { ret_code: 0, data, pagination: { has_more: true, next_key: 'next/+2' } }, calls => {
      const url = new URL(calls[0].url);
      assert.equal(url.pathname, '/api/v1.0/quote/HK.00700/corporate-actions/buybacks');
      assert.equal(url.searchParams.get('next_key'), inputs.next_key);
      assert.equal(url.searchParams.get('limit'), '2');
    });
  assert.deepEqual(first.rows, [{ symbol: inputs.symbol, ...hk }, { symbol: inputs.symbol, ...a }]);
  assert.deepEqual(first.pagination, { completed: false, next_cursor: 'next/+2', next_page_token: 'next/+2' });
  assert.equal(first.rows[0].buy_back_sum, 1200);
  assert.equal(first.rows[0].publ_date, 1767225600000);
  assert.equal(first.rows[1].volume_ceiling, 10000);
  assert.equal(first.rows[1].pay_date_str, '2026-01-07');
  const final = await researchRead(t, 'read.stock-buybacks', { ...inputs, next_key: 'next/+2' },
    { ret_code: 0, data: { hk_buy_back_list: [], a_buy_back_list: [] }, pagination: { has_more: false, next_key: null } },
    calls => assert.equal(new URL(calls[0].url).searchParams.get('next_key'), 'next/+2'));
  assert.deepEqual(final.rows, []);
  assert.deepEqual(final.pagination, { completed: true, next_cursor: null, next_page_token: null });
  await assert.rejects(researchRead(t, 'read.stock-buybacks', inputs,
    { ret_code: 0, data: { hk_buy_back_list: null, a_buy_back_list: [] }, pagination: { has_more: false, next_key: null } }), /INVALID_PAGE/);
  await assert.rejects(researchRead(t, 'read.stock-buybacks', { ...inputs, limit: 1 },
    { ret_code: 0, data, pagination: { has_more: true, next_key: 'next/+2' } }), /INVALID_PAGE/);
  for (const [code, reason] of [[-3, 'INVALID_PARAMETER'], [-7, 'INVALID_SYMBOL'], [-8, 'UNSUPPORTED'],
    [-9, 'PERMISSION_DENIED|SCOPE_DENIED'], [-10, 'NO_DATA'], [-11, 'RATE_LIMITED'], [-2, 'PROVIDER_ERROR']])
    await assert.rejects(researchRead(t, 'read.stock-buybacks', inputs, { ret_code: code }), new RegExp(reason));
  const zeroCalls = calls => assert.equal(calls.length, 0);
  for (const bad of [{ symbol: 'hk.00700' }, { ...inputs, next_key: null }, { ...inputs, next_key: 'x'.repeat(1001) },
    { ...inputs, next_key: 'x\n' }, { ...inputs, limit: 0 }, { ...inputs, limit: 51 }, { ...inputs, account: 'private' }])
    await assert.rejects(researchRead(t, 'read.stock-buybacks', bad, {}, zeroCalls), /INVALID_PARAMETER/);
  await assert.rejects(researchRead(t, 'read.stock-buybacks', { ...inputs, next_key: 'changed' },
    { ret_code: 0, data, pagination: { has_more: true, next_key: 'next/+2' } }, zeroCalls, inputs), /SCOPE_DENIED/);
});

test('rank reads return the provider cursor, refuse a repeated cursor and preserve an empty final page', async t => {
  const row = { code: 'HK.00700', name: 'Fixture' };
  for (const field of researchMapping.operations['read.rank'].numeric) row[field] = '1.200';
  const first = await researchRead(t, 'read.rank', { market: 'HK', page_size: 1 }, {
    ret_code: 0, data: { items: [row] }, pagination: { total: 3, completed: false, page_flag: '2/+=' }
  });
  assert.equal(first.decimals[0].news_heat, '1.200');
  assert.deepEqual(first.pagination, { total: 3, completed: false, next_cursor: '2/+=' });
  const final = await researchRead(t, 'read.rank', { market: 'HK', page_flag: '2/+=' },
    { ret_code: 0, data: { items: [] }, pagination: { completed: true, page_flag: '', total: 3 } },
    calls => assert.equal(new URL(calls[0].url).searchParams.get('page_flag'), '2/+='));
  assert.equal(final.pagination.next_cursor, null);
  await assert.rejects(researchRead(t, 'read.rank', { market: 'HK', page_flag: 'a' },
    { ret_code: 0, data: { items: [] }, pagination: { completed: false, page_flag: 'a', total: 3 } }), /INVALID_PAGE/);
  await assert.rejects(researchRead(t, 'read.rank', { market: 'HK', page_size: 201 }, {},
    calls => assert.equal(calls.length, 0)), /INVALID_PARAMETER/);
});
