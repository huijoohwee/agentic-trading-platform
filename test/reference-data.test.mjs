import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import catalog from 'agentic-gateway/connectors/moomoo-catalog.json' with { type: 'json' };
import { buildMoomooReferenceDataArguments, buildMoomooReferenceDataRequest, describeMoomooReferenceData } from 'agentic-gateway/connectors/moomoo-reference-data';
import { canonical, sha } from '../runtime/core.mjs';
import { openStore } from '../runtime/store.mjs';
import { createRestMarketReadAdapter } from '../runtime/rest-market-read.mjs';
import { createMcpMarketReadAdapter } from '../runtime/mcp-market-read.mjs';
import { createMarketReadBoundary } from '../runtime/market-ingestion.mjs';
import { marketPage, marketRequest, marketRestMapping, marketRestSpecs, referenceDataMcpMapping, referenceDataMcpSpecs,
  requiresMarketRest, validateReferenceMcpSource } from '../runtime/moomoo-market-rest.mjs';
import { referenceDataTools } from '../src/moomoo-research-tools.mjs';
import { coverageSummary, providerCoverage, routeInventory } from '../src/provider-coverage.mjs';

const at = '2026-11-20T15:00:00Z', now = () => Date.parse(at), candidate = sha('reference-data-test');
const scope = { environment: 'SIMULATE', profile: 'practice', account_alias: 'fixture-practice' };
const pairs = Object.fromEntries(['operator', 'integration'].map(role => [role, generateKeyPairSync('ed25519')]));
const keys = Object.fromEntries(Object.entries(pairs).map(([role, pair]) => [role, {
  role, principal: role + '-fixture', runtime: role + '-fixture', publicKey: pair.publicKey.export({ type: 'spki', format: 'pem' }),
}]));
const attestation = { key_id: 'integration', principal: 'integration-fixture', runtime: 'integration-fixture',
  privateKey: pairs.integration.privateKey.export({ type: 'pkcs8', format: 'pem' }) };
function signed(kind, extra = {}) {
  const payload = { schema: 'trading-runtime-envelope/v1', kind, scope, candidate,
    principal: keys.operator.principal, runtime: keys.operator.runtime, issued_utc: at, expires_utc: '2026-11-20T16:00:00Z', ...extra };
  return { key_id: 'operator', payload, signature: sign(null, Buffer.from(canonical(payload)), pairs.operator.privateKey).toString('base64url') };
}
function grant(mapping, tools, nonce = 'reference-data') {
  return signed('read', { nonce, tools, mapping_digest: sha(mapping), limits: { max_calls: 12, timeout_ms: 1000 },
    proofs: ['cost', 'rights', 'account'].map(kind => ({ kind, digest: sha(kind + ':' + nonce), expires_utc: '2026-11-20T16:00:00Z' })),
    cost: { hard_cap_usd: 0, deny_at_exhaustion: true, remaining_calls: 12 } });
}
function definitionFor(mapping, operation, spec, transport) {
  return { schema: 'trading-provider-definition/v1', provider: 'reference-data-fixture', adapter_version: '1',
    transport, adapter_digest: sha('adapter'), schema_digest: spec.schema_digest ?? sha(spec), mapping_digest: sha(mapping), mapping,
    operations: [operation], allowlist: [spec.tool], mode: 'account', source: 'PROVIDER',
    cost: { hard_cap_usd: 0, deny_at_exhaustion: true },
    qualification: { status: 'QUALIFIED', receipt_digest: sha('receipt'), expires_utc: '2026-11-20T16:00:00Z' } };
}
async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'trading-reference-'));
  const store = openStore(join(directory, 'state.sqlite'));
  t.after(async () => { store.close(); await rm(directory, { recursive: true, force: true }); });
  return store;
}
function fakeRest(wire) {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, method: options.method, body: options.body, redirect: options.redirect });
    return new Response(typeof wire === 'string' ? wire : JSON.stringify(wire), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  return { calls, fetchImpl };
}
async function restRead(t, operation, inputs, wire) {
  const store = await fixture(t), mapping = marketRestMapping, spec = marketRestSpecs[operation];
  const provider = definitionFor(mapping, operation, spec, { kind: 'REST', origin: 'https://webapi.moomoo.com/', protocol: '1.0' });
  const fake = fakeRest(wire);
  const adapter = createRestMarketReadAdapter({ provider, token: 'fixture-rest-token-000', mapping, attestation, scope, candidate, fetchImpl: fake.fetchImpl, now });
  const boundary = createMarketReadBoundary({ store, scope, candidate, keys, adapter, now });
  const permit = grant(mapping, [{ operation, name: spec.tool, effect: 'read', schema_digest: spec.schema_digest, inputs_digest: sha(inputs) }], operation);
  return { result: await boundary({ operation, inputs, grant: permit }), calls: fake.calls };
}
function fakeMcp(descriptor, result) {
  const calls = [];
  const fetchImpl = async (url, options) => {
    const body = JSON.parse(options.body);
    calls.push({ url, body });
    const rpc = value => Response.json({ jsonrpc: '2.0', id: body.id, result: value });
    if (body.method === 'initialize') return rpc({ protocolVersion: '2025-11-25', capabilities: { tools: {} } });
    if (body.method === 'notifications/initialized') return new Response(null, { status: 202 });
    if (body.method === 'tools/list') return rpc({ tools: [descriptor] });
    if (body.method === 'tools/call') return rpc(result);
    throw Error('Unexpected fixture method ' + body.method);
  };
  return { calls, fetchImpl };
}
async function mcpRead(t, result, inputs = { code_list: ['HK.00700', 'US.AAPL'] }) {
  const store = await fixture(t), mapping = referenceDataMcpMapping, operation = 'read.stock-basicinfo', spec = referenceDataMcpSpecs[operation];
  const descriptor = { name: spec.tool, description: 'Local stock basic info fixture', inputSchema: { type: 'object' } };
  const provider = definitionFor(mapping, operation, spec, { kind: 'MCP', origin: 'https://reference-fixture.invalid/mcp', protocol: mapping.protocol });
  provider.schema_digest = sha(descriptor);
  const fake = fakeMcp(descriptor, result);
  const adapter = createMcpMarketReadAdapter({ provider, token: 'fixture-mcp-token-00000', mapping, attestation, scope, candidate, fetchImpl: fake.fetchImpl, now });
  const boundary = createMarketReadBoundary({ store, scope, candidate, keys, adapter, now });
  const permit = grant(mapping, [{ operation, name: spec.tool, effect: 'read', schema_digest: sha(descriptor), inputs_digest: sha(inputs) }], 'mcp');
  return { result: await boundary({ operation, inputs, grant: permit }), calls: fake.calls };
}

const searchInputs = { keyword: 'Tencent', page_size: 1 };
const searchItem = { market: 'HK', code: 'HK.00700', name: 'Tencent', sc_name: '腾讯控股', tc_name: '騰訊控股', sec_type: 1, stock_id: 'idToken' };
const basicItem = { code: 'HK.00700', name: 'Tencent', lot_size: 100, stock_type: 'STOCK', listing_date: 20261120,
  stock_id: '9007199254740993', suspension: false, state: 'NORMAL', contract_size: null, main_contract: true, stock_child_type: 'EQUITY' };
const historicalItem = { code: '00700', src_code: 'HK.00700', exchange: 'HK', name: 'Tencent', sc_name: '腾讯控股', tc_name: '騰訊控股',
  listing_time: 1780000000000, delisting_flag: false, delisting_time: 1780000000000 };

test('reference-data specs register three fixed routes and keep search and historical lookup REST-only', () => {
  assert.deepEqual(Object.keys(referenceDataTools), ['read.search-quote', 'read.stock-basicinfo', 'read.historical-info']);
  for (const [operation, tool] of Object.entries(referenceDataTools)) {
    const spec = marketRestSpecs[operation], descriptor = describeMoomooReferenceData(tool);
    assert.equal(spec.tool, tool);
    assert.equal(spec.method + ' ' + spec.path, descriptor.route);
    assert.equal(requiresMarketRest(operation, tool), operation !== 'read.stock-basicinfo');
  }
  assert.deepEqual(Object.keys(referenceDataMcpSpecs), ['read.stock-basicinfo']);
  assert.equal(referenceDataMcpMapping.protocol, '2025-11-25');
  assert.throws(() => buildMoomooReferenceDataArguments('quote_search_quote', searchInputs), /INVALID_MAPPING/);
  assert.throws(() => buildMoomooReferenceDataArguments('quote_historical_info', { symbol: 'HK.00700', date: '2026-11-20' }), /INVALID_MAPPING/);
});

test('reference-data request builders enforce fixed methods, paths, bounds and input shapes before dispatch', () => {
  const search = marketRestSpecs['read.search-quote'];
  assert.deepEqual(marketRequest(search, { ...searchInputs, grant: {} }, { name: search.tool, schema_digest: search.schema_digest, inputs_digest: sha(searchInputs) }),
    { method: 'GET', path: '/api/v1.0/quote/search-quote?keyword=Tencent&page_size=1' });
  assert.deepEqual(buildMoomooReferenceDataRequest('quote_search_quote', { keyword: 'A B' }),
    { method: 'GET', path: '/api/v1.0/quote/search-quote?keyword=A+B' });
  for (const inputs of [{}, { keyword: '' }, { keyword: 'x', page_size: 0 }, { keyword: 'x', page_size: 101 }, { keyword: 'x', extra: true }])
    assert.throws(() => buildMoomooReferenceDataRequest('quote_search_quote', inputs), /INVALID_PARAMETER/);
  const basicInputs = { code_list: ['HK.00700'] };
  assert.deepEqual(buildMoomooReferenceDataRequest('quote_stock_basicinfo', basicInputs),
    { method: 'POST', path: '/api/v1.0/quote/stock-basicinfo', body: basicInputs });
  assert.deepEqual(buildMoomooReferenceDataArguments('quote_stock_basicinfo', basicInputs), basicInputs);
  for (const code_list of [[], Array(401).fill('HK.00700'), ['HK.00700', 'HK.00700'], ['bad symbol']])
    assert.throws(() => buildMoomooReferenceDataRequest('quote_stock_basicinfo', { code_list }), /INVALID_PARAMETER/);
  assert.deepEqual(buildMoomooReferenceDataRequest('quote_historical_info', { symbol: 'HK.00700', date: '2026-11-20' }),
    { method: 'GET', path: '/api/v1.0/quote/HK.00700/historical-info?date=2026-11-20' });
  for (const inputs of [{ symbol: 'bad', date: '2026-11-20' }, { symbol: 'HK.00700', date: '2026-02-30' }, { symbol: 'HK.00700', date: '2026-11-20', page_size: 1 }])
    assert.throws(() => buildMoomooReferenceDataRequest('quote_historical_info', inputs), /INVALID_PARAMETER/);
});

test('signed REST search preserves an exact large stock identifier and the bounded query', async t => {
  const wire = JSON.stringify({ ret_code: 0, data: { items: [searchItem] } }).replace('"idToken"', '9007199254740993');
  const { result, calls } = await restRead(t, 'read.search-quote', searchInputs, wire);
  assert.equal(result.rows[0].stock_id, '9007199254740993');
  assert.equal(result.rows[0].code, 'HK.00700');
  assert.deepEqual(result.decimals, [{}]);
  assert.equal(result.cost.tool_calls, 1);
  assert.equal(calls[0].method, 'GET');
  assert.equal(calls[0].url, 'https://webapi.moomoo.com/api/v1.0/quote/search-quote?keyword=Tencent&page_size=1');
});

test('signed REST stock basic info accepts partial valid results, nullable contract size and exact identifiers', async t => {
  const inputs = { code_list: ['HK.00700', 'US.AAPL'] };
  const { result, calls } = await restRead(t, 'read.stock-basicinfo', inputs, { ret_code: 0, data: { basic_list: [basicItem] } });
  assert.deepEqual(result.rows, [basicItem]);
  assert.equal(result.cost.tool_calls, 1);
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].url, 'https://webapi.moomoo.com/api/v1.0/quote/stock-basicinfo');
  assert.deepEqual(JSON.parse(calls[0].body), inputs);
  const empty = await restRead(t, 'read.stock-basicinfo', inputs, { ret_code: 0, data: { basic_list: [] } });
  assert.deepEqual(empty.result.rows, []);
});

test('signed REST historical lookup binds symbol and date to every saved row and accepts no matches', async t => {
  const inputs = { symbol: 'HK.00700', date: '2026-11-20' };
  const { result, calls } = await restRead(t, 'read.historical-info', inputs, { ret_code: 0, data: { items: [historicalItem] } });
  assert.deepEqual(result.rows, [{ ...historicalItem, symbol: inputs.symbol, date: inputs.date }]);
  assert.equal(calls[0].url, 'https://webapi.moomoo.com/api/v1.0/quote/HK.00700/historical-info?date=2026-11-20');
  const empty = await restRead(t, 'read.historical-info', inputs, { ret_code: 0, data: { items: [] } });
  assert.deepEqual(empty.result.rows, []);
});

test('stock-basicinfo MCP uses the reviewed argument shape and rejects rounded exact identifiers', async t => {
  const { result, calls } = await mcpRead(t, { structuredContent: { ret_code: 0, data: { basic_list: [basicItem] } } });
  assert.deepEqual(result.rows, [basicItem]);
  assert.equal(result.cost.tool_calls, 4);
  assert.deepEqual(calls.at(-1).body.params, { name: 'quote_stock_basicinfo', arguments: { code_list: ['HK.00700', 'US.AAPL'] } });
  await assert.rejects(mcpRead(t, { structuredContent: { ret_code: 0, data: { basic_list: [{ ...basicItem, stock_id: 9007199254740993 }] } } }), /INVALID_PAGE/);
  assert.throws(() => validateReferenceMcpSource(referenceDataMcpSpecs['read.stock-basicinfo'], { data: { basic_list: [{ stock_id: 9007199254740993 }] } }), /INVALID_PAGE/);
});

test('direct MCP mappings for search and historical lookup fail closed', () => {
  for (const operation of ['read.search-quote', 'read.historical-info']) {
    const spec = marketRestSpecs[operation], mapping = { protocol: '2025-11-25', operations: { [operation]: spec } };
    const provider = definitionFor(mapping, operation, spec, { kind: 'MCP', origin: 'https://reference-fixture.invalid/mcp', protocol: mapping.protocol });
    assert.throws(() => createMcpMarketReadAdapter({ provider, token: 'fixture-mcp-token-00000', mapping, attestation, scope, candidate, now }), /INVALID_MAPPING/);
  }
});

test('typed provider errors remain refusals and malformed reference pages fail closed', () => {
  for (const [operation, inputs] of [['read.search-quote', searchInputs], ['read.stock-basicinfo', { code_list: ['HK.00700'] }],
    ['read.historical-info', { symbol: 'HK.00700', date: '2026-11-20' }]]) {
    const spec = marketRestSpecs[operation];
    for (const [code, reason] of [[-3, 'INVALID_PARAMETER'], [-7, 'INVALID_SYMBOL'], [-9, 'PERMISSION_DENIED'], [-10, 'NO_DATA'], [-11, 'RATE_LIMITED'], [-4, 'PROVIDER_ERROR']])
      assert.throws(() => marketPage(spec, inputs, JSON.stringify({ ret_code: code })), new RegExp(reason));
  }
  assert.throws(() => marketPage(marketRestSpecs['read.stock-basicinfo'], { code_list: ['HK.00700'] },
    JSON.stringify({ ret_code: 0, data: { basic_list: [basicItem, basicItem] } })), /INVALID_PAGE/);
  assert.throws(() => marketPage(marketRestSpecs['read.stock-basicinfo'], { code_list: ['HK.00700'] },
    JSON.stringify({ ret_code: 0, data: { basic_list: [{ ...basicItem, code: 'US.AAPL' }] } })), /INVALID_PAGE/);
});

test('provider coverage reconciles the three REST routes and the stock-basicinfo MCP tool', () => {
  const family = providerCoverage.find(entry => entry.id === 'reference-data');
  assert.equal(family.status, 'mapped');
  assert.equal(family.transport, 'MCP+REST');
  assert.deepEqual(family.operations, Object.keys(referenceDataTools));
  assert.deepEqual(family.mcp, ['quote_stock_basicinfo']);
  const routes = routeInventory(catalog);
  for (const label of ['GET /api/v1.0/quote/search-quote', 'POST /api/v1.0/quote/stock-basicinfo', 'GET /api/v1.0/quote/{symbol}/historical-info']) {
    const route = routes.find(item => item.transport === 'REST' && item.label === label);
    assert.deepEqual([route.status, route.scope, route.evidence], ['mapped', 'quote:read', 'Signed local market REST fixture']);
  }
  const mcp = routes.find(item => item.transport === 'MCP' && item.label === 'quote_stock_basicinfo');
  assert.deepEqual([mcp.status, mcp.scope, mcp.evidence], ['mapped', 'quote:read', 'Signed local stock-basicinfo MCP fixture']);
  const summary = coverageSummary();
  for (const operation of Object.keys(referenceDataTools)) assert.ok(summary.mapped_operations.includes(operation));
});
