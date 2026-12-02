import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { canonical, sha } from '../runtime/core.mjs';
import { createMarketReadBoundary } from '../runtime/market-ingestion.mjs';
import { createMcpMarketReadAdapter } from '../runtime/mcp-market-read.mjs';
import { createRestMarketReadAdapter } from '../runtime/rest-market-read.mjs';
import { ipoMcpMapping, ipoMcpSpecs, marketRestSpecs, requiresMarketRest } from '../runtime/moomoo-market-rest.mjs';
import { openStore } from '../runtime/store.mjs';
import { readResearchPage } from '../src/research-page.mjs';
import { ipoMcpTools, ipoRestOnlyTools, regionalIpoTools } from '../src/moomoo-research-tools.mjs';
import { describeMoomooIpo } from 'agentic-gateway/connectors/moomoo-market-rest';
import { fixtureTransport } from './research-mcp-fixture.mjs';

const now = Date.UTC(2026, 10, 25, 12), expiry = '2026-11-25T13:00:00Z';
const scope = { environment: 'SIMULATE', profile: 'practice', account_alias: 'fixture-regional-ipo' };
const candidate = sha('regional-ipo-transport-fixture');
const pairs = Object.fromEntries(['operator', 'integration'].map(role => [role, generateKeyPairSync('ed25519')]));
const keys = Object.fromEntries(Object.entries(pairs).map(([role, pair]) => [role, {
  role, principal: role, runtime: role, publicKey: pair.publicKey.export({ type: 'spki', format: 'pem' }),
}]));
const attestation = { key_id: 'integration', principal: 'integration', runtime: 'integration',
  privateKey: pairs.integration.privateKey.export({ type: 'pkcs8', format: 'pem' }) };

const regions = {
  cn: { operation: 'read.ipo-cn', tool: 'quote_ipo_list_cn', requestType: 1,
    row: { code: 'SH.601077', name: 'Fixture CN', apply_code: 'SH601077', ipo_price: 12.5, winning_ratio: 0.125,
      issue_pe_rate: 23.5, apply_upper_limit: 500, apply_time: 20261120, apply_timestamp: 1792915200000,
      winning_timestamp: 1793001600000, is_estimate_apply_limit: false, is_estimate_ipo_price: true,
      is_estimate_winning_ratio: false, is_has_won: false, is_user_applied: true } },
  us: { operation: 'read.ipo-us', tool: 'quote_ipo_list_us', requestType: 11,
    row: { code: 'US.NEW', name: 'Fixture US', list_time: '2026-11-24', stock_status: 'OPEN', offer_type: 'IPO',
      ipo_price_min: 18.25, ipo_price_max: 20.5, apply_limit: 100, issue_size: 8000000, list_timestamp: 1792915200000,
      apply_start_timestamp: 1792915200000, apply_end_timestamp: 1793001600000, lucky_timestamp: 1793088000000,
      placing_apply_start_timestamp: 1793088000000, placing_apply_end_timestamp: 1793174400000 } },
  sg: { operation: 'read.ipo-sg', tool: 'quote_ipo_list_sg', requestType: 10,
    row: { code: 'SG.1V2', name: 'Fixture SG', offer_price_display: 'SGD 0.28', issue_size_display: '10m',
      ipo_price_min: 0.25, ipo_price_max: 0.28, apply_limit: 1000, issue_size: 10000000, list_timestamp: 1792915200000,
      apply_start_timestamp: 1792915200000, apply_end_timestamp: 1793001600000, is_subscribe_status: true } },
  my: { operation: 'read.ipo-my', tool: 'quote_ipo_list_my', requestType: 9,
    row: { code: 'BMS.MYIPO007', name: 'Fixture MY', currency: 'MYR', ipo_price: 0.5, fund_amount: 7500000,
      apply_limit: 2500, issue_size: 15000000, market_cap: 320000000, industry_plate_id: 42,
      list_timestamp: 1792915200000, apply_start_timestamp: 1792915200000, apply_end_timestamp: 1793001600000,
      draw_timestamp: 1793088000000, is_subscribe_status: false, support_leverage: true } },
};

const camel = value => {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(camel);
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [
    key.replace(/_([a-z])/g, (_, letter) => letter.toUpperCase()), camel(item)]));
};
function expectedRow(tool, row) {
  const { decimalFields, integerFields } = describeMoomooIpo(tool);
  const result = {};
  for (const [key, value] of Object.entries(row)) {
    if (['is_user_applied'].includes(key)) continue;
    result[key] = [...decimalFields, ...integerFields].includes(key) && value !== null ? String(value) : value;
  }
  return result;
}
function signed(role, kind, extra = {}) {
  const payload = { schema: 'trading-runtime-envelope/v1', kind, scope, candidate,
    principal: role, runtime: role, issued_utc: '2026-11-25T11:59:00Z', expires_utc: expiry, ...extra };
  return { key_id: role, payload, signature: sign(null, Buffer.from(canonical(payload)), pairs[role].privateKey).toString('base64url') };
}
function resign(envelope) {
  envelope.signature = sign(null, Buffer.from(canonical(envelope.payload)), pairs.operator.privateKey).toString('base64url');
  return envelope;
}
function restFixture(operation, wire) {
  const spec = marketRestSpecs[operation], tool = spec.tool;
  const mapping = { protocol: '1.0', operations: { [operation]: spec } };
  const calls = [];
  const provider = { schema: 'trading-provider-definition/v1', provider: 'ipo-rest-fixture', adapter_version: '1',
    adapter_digest: sha('local-ipo-rest'), schema_digest: sha(spec), mapping_digest: sha(mapping), mapping,
    operations: [operation], allowlist: [tool], source: 'PROVIDER', mode: 'account',
    transport: { kind: 'REST', origin: 'https://webapi.moomoo.com/', protocol: '1.0' },
    cost: { hard_cap_usd: 0, deny_at_exhaustion: true },
    qualification: { status: 'QUALIFIED', receipt_digest: sha('local IPO REST'), expires_utc: expiry } };
  const fetchImpl = async (url, options) => {
    calls.push({ url, method: options.method, body: options.body && JSON.parse(options.body),
      authorization: options.headers.Authorization, redirect: options.redirect });
    return new Response(typeof wire === 'function' ? wire() : wire, { headers: { 'content-type': 'application/json' } });
  };
  const adapter = createRestMarketReadAdapter({ provider, token: 'fixture-ipo-rest-token',
    mapping, attestation, scope, candidate, fetchImpl, now: () => now });
  return { adapter, calls, mapping, spec, tool };
}
function mcpFixture(operation, response, options = {}) {
  const mapped = options.mapped ?? ipoMcpSpecs[operation], boundOperation = options.boundOperation ?? operation;
  const tool = mapped.tool, descriptor = options.descriptor ?? { name: tool, inputSchema: { type: 'object', properties: {} } };
  const mapping = { protocol: ipoMcpMapping.protocol, operations: { [boundOperation]: mapped } };
  const provider = { schema: 'trading-provider-definition/v1', provider: 'ipo-mcp-fixture', adapter_version: '1',
    adapter_digest: sha('local-ipo-mcp'), mapping_digest: sha(mapping), mapping, operations: [boundOperation],
    allowlist: [tool], schema_digest: sha(descriptor), source: 'PROVIDER', mode: 'account',
    transport: { kind: 'MCP', origin: 'https://ipo-fixture.invalid/mcp', protocol: mapping.protocol },
    cost: { hard_cap_usd: 0, deny_at_exhaustion: true },
    qualification: { status: 'QUALIFIED', receipt_digest: sha('local IPO MCP'), expires_utc: expiry } };
  const transport = fixtureTransport(descriptor, { structuredContent: response });
  const adapter = createMcpMarketReadAdapter({ provider, token: 'local-ipo-mcp-fixture', attestation,
    scope, candidate, mapping, fetchImpl: transport.fetchImpl, now: () => now });
  return { adapter, calls: transport.calls, mapping, descriptor, tool };
}
function grant(operation, inputs, fixtureValue, nonce = sha(inputs), changes = {}) {
  const spec = fixtureValue.mapping.operations[operation];
  const allowed = { operation, name: spec.tool, effect: 'read', inputs_digest: sha(inputs),
    ...(Object.hasOwn(spec, 'schema_digest') ? { schema_digest: spec.schema_digest } : { schema_digest: sha(fixtureValue.descriptor) }) };
  return signed('operator', 'read', { nonce, mapping_digest: sha(fixtureValue.mapping), tools: [allowed],
    limits: { max_calls: 4, timeout_ms: 10000 },
    proofs: ['cost', 'rights', 'account'].map(kind => ({ kind, digest: sha(kind + nonce), expires_utc: expiry })),
    cost: { hard_cap_usd: 0, deny_at_exhaustion: true, remaining_calls: 4 }, ...changes });
}
async function store(t) {
  const directory = await mkdtemp(join(tmpdir(), 'trading-ipo-'));
  const opened = openStore(join(directory, 'state.sqlite'));
  t.after(async () => { opened.close(); await rm(directory, { recursive: true, force: true }); });
  return opened;
}
function savedEnvelope(operation, result, inputs) {
  return { status: 'OK', ledger_revision: 1,
    provenance: { provider: 'ipo-fixture', source: 'PROVIDER', operation },
    data: { ...result, at: now, market: { request_type: inputs.request_type } } };
}

test('signed MCP regional IPO reads bind request_type and match the shared REST projection', async t => {
  for (const fixtureValue of Object.values(regions)) {
    const { operation, tool, requestType, row } = fixtureValue, inputs = { request_type: requestType };
    const mcp = mcpFixture(operation, camel({ ret_code: 0, data: [row] }));
    const result = await createMarketReadBoundary({ store: await store(t), scope, candidate, keys, adapter: mcp.adapter, now: () => now })(
      { operation, inputs, grant: grant(operation, inputs, mcp) });
    assert.deepEqual(mcp.calls.map(call => call.body.method), ['initialize', 'notifications/initialized', 'tools/list', 'tools/call']);
    assert.deepEqual(mcp.calls.at(-1).body.params, { name: tool, arguments: inputs });
    assert.deepEqual(result.rows, [expectedRow(tool, row)]);
    assert.deepEqual(result.decimals, [{}]);
    assert.equal(result.cost.tool_calls, 4);
    const rest = restFixture(operation, JSON.stringify({ ret_code: 0, data: [row] }));
    const restResult = await createMarketReadBoundary({ store: await store(t), scope, candidate, keys, adapter: rest.adapter, now: () => now })(
      { operation, inputs, grant: grant(operation, inputs, rest) });
    assert.deepEqual(rest.calls, [{ url: 'https://webapi.moomoo.com/api/v1.0/quote/ipo-list/' + fixtureValue.operation.split('-').at(-1) + '?request_type=' + requestType,
      method: 'GET', body: undefined, authorization: 'Bearer fixture-ipo-rest-token', redirect: 'error' }]);
    for (const key of ['rows', 'decimals', 'observed_utc']) assert.deepEqual(result[key], restResult[key], operation + ' ' + key);
    const page = await readResearchPage(savedEnvelope(operation, result, inputs));
    assert.deepEqual(page.rows, [expectedRow(tool, row)]);
  }
});

test('regional IPO MCP selectors follow each region request_type set and bind exactly', async t => {
  assert.deepEqual(Object.keys(ipoMcpSpecs), Object.keys(ipoMcpTools));
  assert.deepEqual(Object.keys(ipoRestOnlyTools), ['read.ipo-jp']);
  assert.equal(ipoMcpSpecs['read.ipo-jp'], undefined);
  assert.deepEqual(ipoMcpMapping, { protocol: '2025-11-25', operations: ipoMcpSpecs });
  for (const fixtureValue of Object.values(regions)) {
    const { operation, requestType, tool } = fixtureValue;
    const provider = mcpFixture(operation, camel({ ret_code: 0, data: [] }));
    assert.equal(requiresMarketRest(operation, tool), false);
    assert.ok(marketRestSpecs[operation]);
    for (const valid of [{}, { request_type: requestType }]) {
      provider.adapter.validateInputs(operation, valid, { name: tool, effect: 'read', inputs_digest: sha(valid) });
    }
    for (const invalid of [{ request_type: 999 }, { request_type: '1' }, { request_type: 1, account: 'other' }]) {
      assert.throws(() => provider.adapter.validateInputs(operation, invalid, { name: tool, effect: 'read', inputs_digest: sha(invalid) }),
        /INVALID_PARAMETER|SCOPE_DENIED/);
    }
    assert.equal(provider.calls.length, 0);
  }
  for (const [operation, type] of [['read.ipo-cn', 9], ['read.ipo-us', 5], ['read.ipo-sg', 1], ['read.ipo-my', 2]]) {
    const provider = mcpFixture(operation, camel({ ret_code: 0, data: [] }));
    const inputs = { request_type: type };
    assert.throws(() => provider.adapter.validateInputs(operation, inputs,
      { name: provider.tool, effect: 'read', inputs_digest: sha(inputs) }), /INVALID_PARAMETER/);
  }
});

test('regional IPO MCP refuses unsafe numbers and malformed rows instead of laundering precision', async t => {
  const { operation, tool, row, requestType } = regions.cn, inputs = { request_type: requestType };
  for (const [index, invalid] of [
    { ...row, ipo_price: 9007199254740993 },
    { ...row, apply_upper_limit: 9007199254740993 },
    { ...row, apply_upper_limit: 1.5 },
    { ...row, ipo_price: '12.5' },
    { ...row, is_has_won: 1 },
  ].entries()) {
    const provider = mcpFixture(operation, camel({ ret_code: 0, data: [invalid] }));
    await assert.rejects(createMarketReadBoundary({ store: await store(t), scope, candidate, keys, adapter: provider.adapter, now: () => now })(
      { operation, inputs, grant: grant(operation, inputs, provider, sha('unsafe-' + index)) }), /INVALID_PAGE/);
  }
  const long = { ...row, ipo_price: '__LONG__' };
  const longWire = JSON.stringify({ ret_code: 0, data: [long] }).replace('"__LONG__"', '9007199254740993.1000');
  const rest = restFixture(operation, longWire);
  const result = await createMarketReadBoundary({ store: await store(t), scope, candidate, keys, adapter: rest.adapter, now: () => now })(
    { operation, inputs, grant: grant(operation, inputs, rest) });
  assert.equal(result.rows[0].ipo_price, '9007199254740993.1000');
  const quoted = { ...row, ipo_price: '12.5' };
  const badRest = restFixture(operation, JSON.stringify({ ret_code: 0, data: [quoted] }));
  await assert.rejects(createMarketReadBoundary({ store: await store(t), scope, candidate, keys, adapter: badRest.adapter, now: () => now })(
    { operation, inputs, grant: grant(operation, inputs, badRest, sha('quoted')) }), /PRECISION_UNKNOWN|INVALID_PAGE/);
});

test('regional IPO pages replay in order, reject duplicate or foreign rows and propagate typed refusals', async t => {
  const { operation, tool, requestType } = regions.us, inputs = { request_type: requestType };
  const second = { ...regions.us.row, code: 'US.OTHER', name: 'Other' };
  const provider = mcpFixture(operation, camel({ ret_code: 0, data: [regions.us.row, second] }));
  const result = await createMarketReadBoundary({ store: await store(t), scope, candidate, keys, adapter: provider.adapter, now: () => now })(
    { operation, inputs, grant: grant(operation, inputs, provider) });
  assert.deepEqual(result.rows.map(item => item.code), ['US.NEW', 'US.OTHER']);
  const page = await readResearchPage(savedEnvelope(operation, result, inputs));
  assert.deepEqual(page.rows, result.rows);
  for (const [index, data] of [
    [regions.us.row, regions.us.row],
    [{ ...regions.us.row, code: 'SG.1V2' }],
  ].entries()) {
    const invalid = mcpFixture(operation, camel({ ret_code: 0, data }));
    await assert.rejects(createMarketReadBoundary({ store: await store(t), scope, candidate, keys, adapter: invalid.adapter, now: () => now })(
      { operation, inputs, grant: grant(operation, inputs, invalid, sha('rows-' + index)) }), /INVALID_PAGE|SECURITY_MISMATCH/);
  }
  const empty = mcpFixture(operation, camel({ ret_code: 0, data: [] }));
  const emptyResult = await createMarketReadBoundary({ store: await store(t), scope, candidate, keys, adapter: empty.adapter, now: () => now })(
    { operation, inputs, grant: grant(operation, inputs, empty, sha('empty')) });
  assert.deepEqual(emptyResult.rows, []);
  assert.deepEqual((await readResearchPage(savedEnvelope(operation, emptyResult, inputs))).rows, []);
  for (const [ret_code, code] of [[-10, 'NO_DATA'], [-9, 'PERMISSION_DENIED'], [-11, 'RATE_LIMITED'], [-3, 'INVALID_PARAMETER']]) {
    const refused = mcpFixture(operation, camel({ ret_code }));
    await assert.rejects(createMarketReadBoundary({ store: await store(t), scope, candidate, keys, adapter: refused.adapter, now: () => now })(
      { operation, inputs, grant: grant(operation, inputs, refused, sha('ret-' + ret_code)) }), new RegExp(code));
  }
});

test('regional IPO MCP refuses descriptor, mapping, selector and budget drift before dispatch', async t => {
  const { operation, tool, requestType } = regions.sg, inputs = { request_type: requestType };
  const provider = mcpFixture(operation, camel({ ret_code: 0, data: [] }));
  const schemaGrant = grant(operation, inputs, provider, sha('schema-drift'));
  schemaGrant.payload.tools[0].schema_digest = '0'.repeat(64); resign(schemaGrant);
  await assert.rejects(createMarketReadBoundary({ store: await store(t), scope, candidate, keys, adapter: provider.adapter, now: () => now })(
    { operation, inputs, grant: schemaGrant }), /SCHEMA_DRIFT/);
  assert.deepEqual(provider.calls.map(call => call.body.method), ['initialize', 'notifications/initialized', 'tools/list']);
  const mapped = mcpFixture(operation, camel({ ret_code: 0, data: [] }));
  const mappingGrant = grant(operation, inputs, mapped, sha('mapping-drift'));
  mappingGrant.payload.mapping_digest = '0'.repeat(64); resign(mappingGrant);
  await assert.rejects(createMarketReadBoundary({ store: await store(t), scope, candidate, keys, adapter: mapped.adapter, now: () => now })(
    { operation, inputs, grant: mappingGrant }), /MAPPING_DRIFT/);
  assert.equal(mapped.calls.length, 0);
  const budget = mcpFixture(operation, camel({ ret_code: 0, data: [] }));
  const budgetGrant = grant(operation, inputs, budget, sha('budget-drift'));
  budgetGrant.payload.cost.hard_cap_usd = 1; resign(budgetGrant);
  await assert.rejects(createMarketReadBoundary({ store: await store(t), scope, candidate, keys, adapter: budget.adapter, now: () => now })(
    { operation, inputs, grant: budgetGrant }), /BUDGET_HALT/);
  assert.equal(budget.calls.length, 0);
  for (const invalid of [{ request_type: 999 }, { request_type: 1, extra: true }]) {
    const invalidProvider = mcpFixture(operation, camel({ ret_code: 0, data: [] }));
    const admitted = grant(operation, invalid, invalidProvider, sha(invalid));
    assert.throws(() => invalidProvider.adapter.validateInputs(operation, invalid, admitted.payload.tools[0]),
      /INVALID_PARAMETER|SCOPE_DENIED/);
    assert.equal(invalidProvider.calls.length, 0);
  }
  for (const bad of [{ ...ipoMcpSpecs[operation], tool: 'quote_stock_quote' }, { ...ipoMcpSpecs[operation], profile: 'custom' }])
    assert.throws(() => mcpFixture(operation, {}, { mapped: bad }), /INVALID_MAPPING/);
  assert.throws(() => mcpFixture(operation, {}, { boundOperation: 'read.ipo-jp' }), /INVALID_MAPPING/);
});

test('Hong Kong and Japan IPO reads stay outside the regional MCP binding', () => {
  assert.equal(ipoMcpTools['read.ipo'], undefined);
  assert.equal(ipoMcpTools['read.ipo-jp'], undefined);
  assert.equal(regionalIpoTools['read.ipo-jp'], 'rest_ipo_list_jp');
  assert.equal(requiresMarketRest('read.ipo-jp', 'rest_ipo_list_jp'), true);
  assert.ok(marketRestSpecs['read.ipo-jp']);
  assert.equal(marketRestSpecs['read.ipo'], undefined);
  assert.ok(!ipoMcpSpecs['read.ipo']);
  assert.equal(describeMoomooIpo('rest_ipo_list_jp').requestTypes.length, 0);
});
