import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import catalog from 'agentic-gateway/connectors/moomoo-catalog.json' with { type: 'json' };
import { buildMoomooSearchDiscoveryArguments, buildMoomooSearchDiscoveryRequest, describeMoomooSearchDiscovery } from 'agentic-gateway/connectors/moomoo-search-discovery';
import { canonical, sha } from '../runtime/core.mjs';
import { openStore } from '../runtime/store.mjs';
import { createRestMarketReadAdapter } from '../runtime/rest-market-read.mjs';
import { createMcpMarketReadAdapter } from '../runtime/mcp-market-read.mjs';
import { createMarketReadBoundary } from '../runtime/market-ingestion.mjs';
import { marketPage, marketRequest, marketRestMapping, marketRestSpecs, searchDiscoveryMcpMapping,
  searchDiscoveryMcpSpecs, requiresMarketRest } from '../runtime/moomoo-market-rest.mjs';
import { searchDiscoveryTools } from '../src/moomoo-research-tools.mjs';
import { coverageSummary, providerCoverage, routeInventory } from '../src/provider-coverage.mjs';

const at = '2026-11-20T15:00:00Z', now = () => Date.parse(at), candidate = sha('search-discovery-test');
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
function grant(mapping, tools, nonce = 'search-discovery') {
  return signed('read', { nonce, tools, mapping_digest: sha(mapping), limits: { max_calls: 12, timeout_ms: 1000 },
    proofs: ['cost', 'rights', 'account'].map(kind => ({ kind, digest: sha(kind + ':' + nonce), expires_utc: '2026-11-20T16:00:00Z' })),
    cost: { hard_cap_usd: 0, deny_at_exhaustion: true, remaining_calls: 12 } });
}
function definitionFor(mapping, operation, spec, transport) {
  return { schema: 'trading-provider-definition/v1', provider: 'search-discovery-fixture', adapter_version: '1',
    transport, adapter_digest: sha('adapter'), schema_digest: spec.schema_digest ?? sha(spec), mapping_digest: sha(mapping), mapping,
    operations: [operation], allowlist: [spec.tool], mode: 'account', source: 'PROVIDER',
    cost: { hard_cap_usd: 0, deny_at_exhaustion: true },
    qualification: { status: 'QUALIFIED', receipt_digest: sha('receipt'), expires_utc: '2026-11-20T16:00:00Z' } };
}
async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'trading-search-discovery-'));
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
async function mcpRead(t, result, inputs) {
  const store = await fixture(t), mapping = searchDiscoveryMcpMapping, operation = 'read.community-search', spec = searchDiscoveryMcpSpecs[operation];
  const descriptor = { name: spec.tool, description: 'Local community search fixture', inputSchema: { type: 'object' } };
  const provider = definitionFor(mapping, operation, spec, { kind: 'MCP', origin: 'https://search-fixture.invalid/mcp', protocol: mapping.protocol });
  provider.schema_digest = sha(descriptor);
  const fake = fakeMcp(descriptor, result);
  const adapter = createMcpMarketReadAdapter({ provider, token: 'fixture-mcp-token-00000', mapping, attestation, scope, candidate, fetchImpl: fake.fetchImpl, now });
  const boundary = createMarketReadBoundary({ store, scope, candidate, keys, adapter, now });
  const permit = grant(mapping, [{ operation, name: spec.tool, effect: 'read', schema_digest: sha(descriptor), inputs_digest: sha(inputs) }], 'mcp');
  return { result: await boundary({ operation, inputs, grant: permit }), calls: fake.calls };
}

const communityInputs = { keyword: 'AI chips', community_type: 'FEED', sort_type: 'HEAT', lang: 'en', page_size: 2 };
const communityItem = { id: 'community-1', community_type: 'FEED', title: 'Fixture AI discussion', publish_time: 1799999999000,
  url: 'https://example.com/community/1', cover_image: 'https://example.com/cover/1.png' };
const hotStockInputs = { market: '1', count: 2 };
const hotStockItems = [
  { code: 'US.TSLA', market: 'US', name: 'Tesla', sc_name: '特斯拉', tc_name: '特斯拉', sec_type: 0 },
  { code: 'HK.00700', market: 'HK', name: 'Tencent', sc_name: '腾讯控股', tc_name: '騰訊控股', sec_type: 'EQUITY' },
];
const hotTopicItem = { item_id: 'topic-1', text: 'Fixture trending topic', hot_value: '9007199254740993.1000', url_scheme: 'moomoo://topic/1' };

test('search-discovery specs register three fixed routes and only community search over MCP', () => {
  assert.deepEqual(Object.keys(searchDiscoveryTools), ['read.community-search', 'read.search-hot-stocks', 'read.search-hot-topics']);
  for (const [operation, tool] of Object.entries(searchDiscoveryTools)) {
    const spec = marketRestSpecs[operation], descriptor = describeMoomooSearchDiscovery(tool);
    assert.equal(spec.tool, tool);
    assert.equal(spec.method + ' ' + spec.path, descriptor.route);
    assert.equal(requiresMarketRest(operation, tool), operation !== 'read.community-search');
  }
  assert.deepEqual(Object.keys(searchDiscoveryMcpSpecs), ['read.community-search']);
  assert.equal(searchDiscoveryMcpMapping.protocol, '2025-11-25');
  assert.throws(() => buildMoomooSearchDiscoveryArguments('quote_search_hot_stocks', hotStockInputs), /INVALID_MAPPING/);
  assert.throws(() => buildMoomooSearchDiscoveryArguments('quote_search_hot_topics', {}), /INVALID_MAPPING/);
});

test('search-discovery request builders enforce fixed methods, paths, bounds and input shapes', () => {
  const community = marketRestSpecs['read.community-search'];
  assert.deepEqual(marketRequest(community, { ...communityInputs, grant: {} },
    { name: community.tool, schema_digest: community.schema_digest, inputs_digest: sha(communityInputs) }),
    { method: 'GET', path: '/api/v1.0/quote/community-search?keyword=AI+chips&community_type=FEED&sort_type=HEAT&lang=en&page_size=2' });
  assert.deepEqual(buildMoomooSearchDiscoveryRequest('quote_community_search', { keyword: 'A B' }),
    { method: 'GET', path: '/api/v1.0/quote/community-search?keyword=A+B' });
  for (const inputs of [{}, { keyword: '' }, { keyword: '   ' }, { keyword: 'x', page_size: 0 }, { keyword: 'x', page_size: 51 },
    { keyword: 'x', community_type: 'USER' }, { keyword: 'x', sort_type: 'RANDOM' }, { keyword: 'x', lang: 'fr' }, { keyword: 'x', extra: true }])
    assert.throws(() => buildMoomooSearchDiscoveryRequest('quote_community_search', inputs), /INVALID_PARAMETER/);
  assert.deepEqual(buildMoomooSearchDiscoveryRequest('quote_search_hot_stocks', hotStockInputs),
    { method: 'GET', path: '/api/v1.0/quote/search-hot-stocks?market=1&count=2' });
  assert.deepEqual(buildMoomooSearchDiscoveryRequest('quote_search_hot_stocks', {}),
    { method: 'GET', path: '/api/v1.0/quote/search-hot-stocks' });
  for (const inputs of [{ market: '' }, { market: 'bad market' }, { count: 0 }, { count: 51 }, { count: 1.5 }, { keyword: 'x' }])
    assert.throws(() => buildMoomooSearchDiscoveryRequest('quote_search_hot_stocks', inputs), /INVALID_PARAMETER/);
  assert.deepEqual(buildMoomooSearchDiscoveryRequest('quote_search_hot_topics', {}),
    { method: 'GET', path: '/api/v1.0/quote/search-hot-topics' });
  assert.throws(() => buildMoomooSearchDiscoveryRequest('quote_search_hot_topics', { count: 1 }), /INVALID_PARAMETER/);
});

test('signed REST community search preserves source text, URLs and millisecond clocks', async t => {
  const { result, calls } = await restRead(t, 'read.community-search', communityInputs,
    { ret_code: 0, data: { items: [communityItem] } });
  assert.deepEqual(result.rows, [communityItem]);
  assert.deepEqual(result.decimals, [{}]);
  assert.equal(result.cost.tool_calls, 1);
  assert.equal(calls[0].method, 'GET');
  assert.equal(calls[0].url, 'https://webapi.moomoo.com/api/v1.0/quote/community-search?keyword=AI+chips&community_type=FEED&sort_type=HEAT&lang=en&page_size=2');
});

test('signed REST hot stocks preserve mixed security types without inferring market-prefix equality', async t => {
  const { result, calls } = await restRead(t, 'read.search-hot-stocks', hotStockInputs,
    { ret_code: 0, data: { items: hotStockItems } });
  assert.deepEqual(result.rows, hotStockItems);
  assert.equal(result.rows[0].sec_type, 0);
  assert.equal(result.rows[1].sec_type, 'EQUITY');
  assert.equal(calls[0].url, 'https://webapi.moomoo.com/api/v1.0/quote/search-hot-stocks?market=1&count=2');
});

test('signed REST hot topics preserve exact heat text and URL schemes', async t => {
  const { result, calls } = await restRead(t, 'read.search-hot-topics', {}, { ret_code: 0, data: { items: [hotTopicItem] } });
  assert.deepEqual(result.rows, [hotTopicItem]);
  assert.equal(result.rows[0].hot_value, '9007199254740993.1000');
  assert.equal(calls[0].url, 'https://webapi.moomoo.com/api/v1.0/quote/search-hot-topics');
});

test('community-search MCP uses the reviewed argument shape and projected source fields', async t => {
  const { result, calls } = await mcpRead(t, { structuredContent: { ret_code: 0, data: { items: [communityItem] } } }, communityInputs);
  assert.deepEqual(result.rows, [communityItem]);
  assert.equal(result.cost.tool_calls, 4);
  assert.deepEqual(calls.at(-1).body.params, { name: 'quote_community_search', arguments: communityInputs });
});

test('direct MCP mappings for hot stocks and hot topics fail closed', () => {
  for (const [operation, inputs] of [['read.search-hot-stocks', hotStockInputs], ['read.search-hot-topics', {}]]) {
    const spec = marketRestSpecs[operation], mapping = { protocol: '2025-11-25', operations: { [operation]: spec } };
    const provider = definitionFor(mapping, operation, spec, { kind: 'MCP', origin: 'https://search-fixture.invalid/mcp', protocol: mapping.protocol });
    assert.throws(() => createMcpMarketReadAdapter({ provider, token: 'fixture-mcp-token-00000', mapping, attestation, scope, candidate, now }), /INVALID_MAPPING/);
  }
});

test('typed provider errors remain refusals and malformed search pages fail closed', () => {
  for (const [operation, inputs] of [['read.community-search', communityInputs], ['read.search-hot-stocks', hotStockInputs], ['read.search-hot-topics', {}]]) {
    const spec = marketRestSpecs[operation];
    for (const [code, reason] of [[-3, 'INVALID_PARAMETER'], [-7, 'INVALID_SYMBOL'], [-8, 'UNSUPPORTED'], [-9, 'PERMISSION_DENIED'], [-10, 'NO_DATA'], [-11, 'RATE_LIMITED'], [-4, 'PROVIDER_ERROR']])
      assert.throws(() => marketPage(spec, inputs, JSON.stringify({ ret_code: code })), new RegExp(reason));
  }
  assert.throws(() => marketPage(marketRestSpecs['read.community-search'], communityInputs,
    JSON.stringify({ ret_code: 0, data: { items: [{ ...communityItem, community_type: 'TOPIC' }] } })), /INVALID_PAGE/);
  assert.throws(() => marketPage(marketRestSpecs['read.community-search'], communityInputs,
    JSON.stringify({ ret_code: 0, data: { items: Array(3).fill(communityItem) } })), /INVALID_PAGE/);
  assert.throws(() => marketPage(marketRestSpecs['read.search-hot-stocks'], hotStockInputs,
    JSON.stringify({ ret_code: 0, data: { items: [{ ...hotStockItems[0], code: 'bad symbol' }] } })), /INVALID_PAGE/);
  assert.throws(() => marketPage(marketRestSpecs['read.search-hot-topics'], {},
    JSON.stringify({ ret_code: 0, data: { items: [{ ...hotTopicItem, hot_value: 1 }] } })), /INVALID_PAGE/);
});

test('provider coverage reconciles all three REST routes and the community-search MCP tool', () => {
  const family = providerCoverage.find(entry => entry.id === 'search-discovery');
  assert.equal(family.status, 'mapped');
  assert.equal(family.transport, 'MCP+REST');
  assert.deepEqual(family.operations, Object.keys(searchDiscoveryTools));
  assert.deepEqual(family.mcp, ['quote_community_search']);
  assert.deepEqual(family.sources.map(source => source.sha256), [
    'f433ca7ef88065c50eddba311a32e3247285fb7c25bf72c9d593d6e377c84ac0',
    '1dc8f3facf610ce8beee7374f2259aa6e1f932ccb3916cfe2498a9d3d9ff5c2d',
    'de5f87fb8c55b947bdfedca97e1cf33aac4e05f88bff735a80a312a49b335e31']);
  const routes = routeInventory(catalog);
  for (const [label, units] of [
    ['GET /api/v1.0/quote/community-search', /Unix-millisecond publication clock/],
    ['GET /api/v1.0/quote/search-hot-stocks', /no inferred selector-to-prefix mapping/],
    ['GET /api/v1.0/quote/search-hot-topics', /exact heat-value text/],
  ]) {
    const route = routes.find(item => item.transport === 'REST' && item.label === label);
    assert.deepEqual([route.status, route.scope, route.evidence], ['mapped', 'quote:read', 'Signed local market REST fixture']);
    assert.match(route.units, units);
  }
  const mcp = routes.find(item => item.transport === 'MCP' && item.label === 'quote_community_search');
  assert.deepEqual([mcp.status, mcp.scope, mcp.evidence], ['mapped', 'quote:read', 'Signed local community-search MCP fixture']);
  assert.match(mcp.units, /Unix-millisecond publication clock/);
  const summary = coverageSummary();
  for (const operation of Object.keys(searchDiscoveryTools)) assert.ok(summary.mapped_operations.includes(operation));
});
