import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign, verify } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { canonical, sha } from '../runtime/core.mjs';
import { createMarketReadBoundary } from '../runtime/market-ingestion.mjs';
import { createMcpMarketReadAdapter } from '../runtime/mcp-market-read.mjs';
import { createRestMarketReadAdapter } from '../runtime/rest-market-read.mjs';
import { marketRestSpecs, snapshotMcpMapping, snapshotMcpSpecs } from '../runtime/moomoo-market-rest.mjs';
import { openStore } from '../runtime/store.mjs';
import { readResearchPage } from '../src/research-page.mjs';
import { fixtureTransport } from './research-mcp-fixture.mjs';

const operation = 'read.market-snapshot', tool = 'quote_market_snapshot';
const restSpec = marketRestSpecs[operation], mcpSpec = snapshotMcpSpecs[operation];
const now = Date.UTC(2026, 10, 25, 12), expiry = '2026-11-25T13:00:00Z';
const scope = { environment: 'SIMULATE', profile: 'practice', account_alias: 'fixture-market-snapshot' };
const candidate = sha('market-snapshot-transport-fixture');
const pairs = Object.fromEntries(['operator', 'integration'].map(role => [role, generateKeyPairSync('ed25519')]));
const keys = Object.fromEntries(Object.entries(pairs).map(([role, pair]) => [role, {
  role, principal: role, runtime: role, publicKey: pair.publicKey.export({ type: 'spki', format: 'pem' }),
}]));
const attestation = { key_id: 'integration', principal: 'integration', runtime: 'integration',
  privateKey: pairs.integration.privateKey.export({ type: 'pkcs8', format: 'pem' }) };
const restMapping = { protocol: '1.0', operations: { [operation]: restSpec } };
const descriptor = { name: tool, inputSchema: { type: 'object', properties: {
  code_list: { type: 'array', minItems: 1, maxItems: 400, uniqueItems: true, items: { type: 'string' } },
}, required: ['code_list'] } };
const restProvider = { schema: 'trading-provider-definition/v1', provider: 'snapshot-rest-fixture', adapter_version: '1',
  adapter_digest: sha('local-snapshot-rest'), schema_digest: sha(restSpec), mapping_digest: sha(restMapping), mapping: restMapping,
  operations: [operation], allowlist: [tool], source: 'PROVIDER', mode: 'account',
  transport: { kind: 'REST', origin: 'https://webapi.moomoo.com/', protocol: '1.0' },
  cost: { hard_cap_usd: 0, deny_at_exhaustion: true },
  qualification: { status: 'QUALIFIED', receipt_digest: sha('local snapshot REST'), expires_utc: expiry } };
const mcpProvider = { schema: 'trading-provider-definition/v1', provider: 'snapshot-mcp-fixture', adapter_version: '1',
  adapter_digest: sha('local-snapshot-mcp'), schema_digest: sha(descriptor), mapping_digest: sha(snapshotMcpMapping),
  mapping: snapshotMcpMapping, operations: [operation], allowlist: [tool], source: 'PROVIDER', mode: 'account',
  transport: { kind: 'MCP', origin: 'https://snapshot-fixture.invalid/mcp', protocol: snapshotMcpMapping.protocol },
  cost: { hard_cap_usd: 0, deny_at_exhaustion: true },
  qualification: { status: 'QUALIFIED', receipt_digest: sha('local snapshot MCP'), expires_utc: expiry } };
const symbol = 'HK.00700', codes = [symbol, ...Array.from({ length: 399 }, (_, index) => 'US.S' + index)];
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
function signed(role, kind, extra = {}) {
  const payload = { schema: 'trading-runtime-envelope/v1', kind, scope, candidate,
    principal: role, runtime: role, issued_utc: '2026-11-25T11:59:00Z', expires_utc: expiry, ...extra };
  return { key_id: role, payload, signature: sign(null, Buffer.from(canonical(payload)), pairs[role].privateKey).toString('base64url') };
}
function resign(envelope) {
  envelope.signature = sign(null, Buffer.from(canonical(envelope.payload)), pairs.operator.privateKey).toString('base64url');
  return envelope;
}
const allowedFor = (inputs, spec = restSpec) => ({ operation, name: tool, effect: 'read',
  schema_digest: spec.schema_digest ?? sha(descriptor), inputs_digest: sha(inputs) });
function grant(inputs, nonce = sha(inputs), changes = {}) {
  return signed('operator', 'read', { nonce, mapping_digest: sha(restMapping),
    tools: [allowedFor(inputs)], limits: { max_calls: 4, timeout_ms: 10000 },
    proofs: ['cost', 'rights', 'account'].map(kind => ({ kind, digest: sha(kind + nonce), expires_utc: expiry })),
    cost: { hard_cap_usd: 0, deny_at_exhaustion: true, remaining_calls: 4 }, ...changes });
}
async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'trading-snapshot-'));
  const store = openStore(join(directory, 'state.sqlite'));
  t.after(async () => { store.close(); await rm(directory, { recursive: true, force: true }); });
  return store;
}
function wireResponse(rows, extra = {}) {
  const row = rows[0] ? { ...rows[0], last_price: '__EXACT_LAST__', volume: '__EXACT_VOLUME__' } : undefined;
  return JSON.stringify({ ret_code: 0, data: { snapshot_list: rows.length ? [row] : [] }, ...extra })
    .replace('"__EXACT_LAST__"', '9007199254740993.100000000000000001')
    .replace('"__EXACT_VOLUME__"', '9007199254740993');
}
function restFixture(wire) {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, method: options.method, body: options.body && JSON.parse(options.body),
      authorization: options.headers.Authorization, redirect: options.redirect });
    return new Response(typeof wire === 'function' ? wire() : wire, { headers: { 'content-type': 'application/json' } });
  };
  const adapter = createRestMarketReadAdapter({ provider: restProvider, token: 'fixture-snapshot-rest-token',
    mapping: restMapping, attestation, scope, candidate, fetchImpl, now: () => now });
  return { adapter, calls };
}
const camel = value => {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(camel);
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [
    key.replace(/_([a-z])/g, (_, letter) => letter.toUpperCase()), camel(item)]));
};
function mcpFixture(response, options = {}) {
  const mapped = options.mapped ?? mcpSpec, boundOperation = options.boundOperation ?? operation;
  const mapping = { protocol: snapshotMcpMapping.protocol, operations: { [boundOperation]: mapped } };
  const listed = options.descriptor ?? descriptor;
  const provider = { ...mcpProvider, mapping, mapping_digest: sha(mapping), operations: [boundOperation],
    allowlist: [mapped.tool], schema_digest: sha(listed) };
  const transport = fixtureTransport(listed, { structuredContent: response });
  const adapter = createMcpMarketReadAdapter({ provider, token: 'local-snapshot-mcp-fixture', attestation,
    scope, candidate, mapping, fetchImpl: transport.fetchImpl, now: () => now });
  return { adapter, calls: transport.calls, mapping, descriptor: listed };
}
function mcpGrant(inputs, nonce = sha(inputs), fixtureValue = mcpFixture({}), changes = {}) {
  return signed('operator', 'read', { nonce, mapping_digest: sha(fixtureValue.mapping),
    tools: [{ ...allowedFor(inputs), schema_digest: sha(fixtureValue.descriptor) }],
    limits: { max_calls: 4, timeout_ms: 10000 },
    proofs: ['cost', 'rights', 'account'].map(kind => ({ kind, digest: sha(kind + nonce), expires_utc: expiry })),
    cost: { hard_cap_usd: 0, deny_at_exhaustion: true, remaining_calls: 4 }, ...changes });
}
function savedEnvelope(result, codeList) {
  return { status: 'OK', ledger_revision: 1,
    provenance: { provider: 'snapshot-fixture', source: 'PROVIDER', operation },
    data: { ...result, at: now, market: { code_list: codeList } } };
}

test('signed REST snapshot dispatch binds 1–400 symbols and preserves exact partial results', async t => {
  const store = await fixture(t), provider = restFixture(wireResponse([snapshotRow()]));
  const boundary = createMarketReadBoundary({ store, scope, candidate, keys, adapter: provider.adapter, now: () => now });
  const inputs = { code_list: codes }, result = await boundary({ operation, inputs, grant: grant(inputs) });
  assert.deepEqual(provider.calls, [{ url: 'https://webapi.moomoo.com/api/v1.0/quote/snapshot', method: 'POST',
    body: { code_list: codes }, authorization: 'Bearer fixture-snapshot-rest-token', redirect: 'error' }]);
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].volume, '9007199254740993');
  assert.equal(result.rows[0].last_price, '9007199254740993.100000000000000001');
  assert.deepEqual(result.decimals, [{}]);
  assert.equal(result.cost.tool_calls, 1);
  const attestation = result.market_attestation;
  assert.ok(verify(null, Buffer.from(canonical({ ...attestation.header, rows: result.rows, decimals: result.decimals })),
    pairs.integration.publicKey, Buffer.from(attestation.signature, 'base64url')));
  const page = await readResearchPage(savedEnvelope(result, codes));
  assert.equal(page.rows[0].last_price, '9007199254740993.100000000000000001');
  assert.deepEqual(page.rows[0].future_ex_data, snapshotRow().future_ex_data);
  assert.deepEqual(page.rows[0].event_contract_ex_data, snapshotRow().event_contract_ex_data);
});

test('signed REST snapshot accepts an empty complete page and refuses invalid batches before dispatch', async t => {
  const store = await fixture(t), provider = restFixture(wireResponse([]));
  const boundary = createMarketReadBoundary({ store, scope, candidate, keys, adapter: provider.adapter, now: () => now });
  const inputs = { code_list: [symbol] }, result = await boundary({ operation, inputs, grant: grant(inputs) });
  assert.deepEqual(result.rows, []); assert.deepEqual(result.decimals, []);
  assert.deepEqual((await readResearchPage(savedEnvelope(result, inputs.code_list))).rows, []);
  const before = provider.calls.length;
  for (const code_list of [[], [symbol, symbol], ['hk.00700'], [...codes, 'US.EXTRA'], [1], 'HK.00700']) {
    const invalid = { code_list }, allowed = allowedFor(invalid);
    assert.throws(() => provider.adapter.validateInputs(operation, invalid, allowed), /INVALID_PARAMETER/);
  }
  assert.throws(() => provider.adapter.validateInputs(operation, { code_list: codes, limit: 1 },
    allowedFor({ code_list: codes, limit: 1 })), /INVALID_PARAMETER/);
  assert.equal(provider.calls.length, before);
});

test('signed REST snapshot propagates provider refusals and rejects incomplete or malformed pages', async t => {
  const store = await fixture(t), inputs = { code_list: [symbol] };
  for (const [ret_code, code] of [[-3, 'INVALID_PARAMETER'], [-7, 'INVALID_SYMBOL'], [1, 'PROVIDER_ERROR']]) {
    const provider = restFixture(JSON.stringify({ ret_code }));
    const boundary = createMarketReadBoundary({ store, scope, candidate, keys, adapter: provider.adapter, now: () => now });
    await assert.rejects(boundary({ operation, inputs, grant: grant(inputs, sha('ret-' + ret_code)) }), new RegExp(code));
  }
  const row = snapshotRow();
  const malformed = [
    [JSON.stringify({ ret_code: 0, pagination: { has_more: true }, data: { snapshot_list: [row] } }), /INCOMPLETE_PAGE/],
    [JSON.stringify({ ret_code: 0, data: { snapshot_list: [{ ...row, code: 'US.AAPL', symbol: 'US.AAPL' }] } }), /SECURITY_MISMATCH/],
    [JSON.stringify({ ret_code: 0, data: { snapshot_list: [row, row] } }), /INVALID_PAGE/],
    [JSON.stringify({ ret_code: 0, data: { snapshot_list: Array.from({ length: 401 }, () => row) } }), /INVALID_PAGE/],
    [JSON.stringify({ ret_code: 0, data: { snapshot_list: [{ ...row, update_time: 9007199254740993 }] } }), /PRECISION_UNKNOWN/],
    [JSON.stringify({ ret_code: 0, data: { snapshot_list: [{ ...row, data_date: '2026-02-30' }] } }), /INVALID_PAGE/],
  ];
  for (const [index, [wire, error]] of malformed.entries()) {
    const provider = restFixture(wire);
    const boundary = createMarketReadBoundary({ store, scope, candidate, keys, adapter: provider.adapter, now: () => now });
    await assert.rejects(boundary({ operation, inputs, grant: grant(inputs, sha('bad-rest-' + index)) }), error);
  }
});

test('signed MCP snapshot dispatch binds the same batch, signs the shared projection and accepts partial or empty pages', async t => {
  const store = await fixture(t), inputs = { code_list: codes }, payload = camel({ ret_code: 0, data: { snapshot_list: [snapshotRow()] } });
  const provider = mcpFixture(payload), admitted = mcpGrant(inputs, sha(inputs), provider);
  const boundary = createMarketReadBoundary({ store, scope, candidate, keys, adapter: provider.adapter, now: () => now });
  const result = await boundary({ operation, inputs, grant: admitted });
  assert.deepEqual(provider.calls.map(call => call.body.method), ['initialize', 'notifications/initialized', 'tools/list', 'tools/call']);
  assert.deepEqual(provider.calls.at(-1).body.params, { name: tool, arguments: inputs });
  assert.equal(result.rows[0].last_price, '9007199254740993.100000000000000001');
  assert.deepEqual(result.decimals, [{}]);
  assert.equal(result.rows[0].volume, '9007199254740993');
  assert.equal(result.cost.tool_calls, 4);
  const restProvider = restFixture(wireResponse([snapshotRow()]));
  const rest = await createMarketReadBoundary({ store, scope, candidate, keys, adapter: restProvider.adapter, now: () => now })(
    { operation, inputs, grant: grant(inputs, sha('rest-parity')) });
  for (const key of ['rows', 'decimals', 'pagination', 'last_valid_time_ms', 'observed_utc']) assert.deepEqual(result[key], rest[key]);
  const page = await readResearchPage(savedEnvelope(result, codes));
  assert.equal(page.rows[0].last_price, '9007199254740993.100000000000000001');
  const emptyProvider = mcpFixture(camel({ ret_code: 0, data: { snapshot_list: [] } }));
  const empty = await createMarketReadBoundary({ store, scope, candidate, keys, adapter: emptyProvider.adapter, now: () => now })(
    { operation, inputs, grant: mcpGrant(inputs, sha('mcp-empty'), emptyProvider) });
  assert.deepEqual(empty.rows, []); assert.deepEqual(empty.decimals, []);
  assert.deepEqual((await readResearchPage(savedEnvelope(empty, codes))).rows, []);
});

test('MCP snapshot refuses unsafe exact-number reprojection but accepts safe integer values', async t => {
  const store = await fixture(t), inputs = { code_list: [symbol] }, row = snapshotRow();
  for (const [index, invalid] of [
    { ...row, last_price: 9007199254740993 }, { ...row, volume: 9007199254740993 },
    { ...row, future_ex_data: { ...row.future_ex_data, position: 9007199254740993 } },
    { ...row, event_contract_ex_data: { ...row.event_contract_ex_data, open_interest: 9007199254740993 } },
  ].entries()) {
    const provider = mcpFixture(camel({ ret_code: 0, data: { snapshot_list: [invalid] } }));
    const boundary = createMarketReadBoundary({ store, scope, candidate, keys, adapter: provider.adapter, now: () => now });
    await assert.rejects(boundary({ operation, inputs, grant: mcpGrant(inputs, sha('unsafe-' + index), provider) }), /INVALID_PAGE/);
  }
  const provider = mcpFixture(camel({ ret_code: 0, data: { snapshot_list: [{ ...row, last_price: 484 }] } }));
  const result = await createMarketReadBoundary({ store, scope, candidate, keys, adapter: provider.adapter, now: () => now })(
    { operation, inputs, grant: mcpGrant(inputs, sha('safe-integer'), provider) });
  assert.equal(result.rows[0].last_price, '484');
  assert.deepEqual(result.decimals, [{}]);
});

test('MCP snapshot propagates typed refusals and rejects malformed provider pages', async t => {
  const store = await fixture(t), inputs = { code_list: [symbol] }, row = snapshotRow();
  for (const [ret_code, code] of [[-3, 'INVALID_PARAMETER'], [-7, 'INVALID_SYMBOL'], [1, 'PROVIDER_ERROR']]) {
    const provider = mcpFixture(camel({ ret_code }));
    const boundary = createMarketReadBoundary({ store, scope, candidate, keys, adapter: provider.adapter, now: () => now });
    await assert.rejects(boundary({ operation, inputs, grant: mcpGrant(inputs, sha('mcp-ret-' + ret_code), provider) }), new RegExp(code));
  }
  for (const [index, invalid] of [
    { ret_code: 0, pagination: { hasMore: true }, data: { snapshotList: [row] } },
    { ret_code: 0, data: { snapshotList: [{ ...row, code: 'US.AAPL', symbol: 'US.AAPL' }] } },
    { ret_code: 0, data: { snapshotList: [row, row] } },
    { ret_code: 0, data: { snapshotList: Array.from({ length: 401 }, () => row) } },
    { ret_code: 0, data: { snapshotList: [{ ...row, dataDate: '2026-02-30' }] } },
  ].entries()) {
    const provider = mcpFixture(camel(invalid));
    const boundary = createMarketReadBoundary({ store, scope, candidate, keys, adapter: provider.adapter, now: () => now });
    await assert.rejects(boundary({ operation, inputs, grant: mcpGrant(inputs, sha('mcp-bad-' + index), provider) }),
      /INCOMPLETE_PAGE|SECURITY_MISMATCH|INVALID_PAGE/);
  }
});

test('snapshot transports refuse selector, descriptor, mapping and budget drift before provider dispatch', async t => {
  const store = await fixture(t), inputs = { code_list: codes };
  for (const invalid of [{ code_list: [] }, { code_list: [symbol, symbol] }, { code_list: [...codes, 'US.EXTRA'] },
    { ...inputs, limit: 1 }]) {
    const provider = mcpFixture(camel({ ret_code: 0, data: { snapshot_list: [] } })), admitted = mcpGrant(invalid, sha(invalid), provider);
    assert.throws(() => provider.adapter.validateInputs(operation, invalid, admitted.payload.tools[0]), /INVALID_PARAMETER/);
    assert.equal(provider.calls.length, 0);
  }
  const schemaDrift = mcpFixture(camel({ ret_code: 0, data: { snapshot_list: [] } }));
  const schemaGrant = mcpGrant(inputs, sha('schema-drift'), schemaDrift);
  schemaGrant.payload.tools[0].schema_digest = '0'.repeat(64); resign(schemaGrant);
  await assert.rejects(createMarketReadBoundary({ store, scope, candidate, keys, adapter: schemaDrift.adapter, now: () => now })(
    { operation, inputs, grant: schemaGrant }), /SCHEMA_DRIFT/);
  assert.deepEqual(schemaDrift.calls.map(call => call.body.method), ['initialize', 'notifications/initialized', 'tools/list']);
  const mappingDrift = mcpFixture(camel({ ret_code: 0, data: { snapshot_list: [] } }));
  const mappingGrant = mcpGrant(inputs, sha('mapping-drift'), mappingDrift);
  mappingGrant.payload.mapping_digest = '0'.repeat(64); resign(mappingGrant);
  await assert.rejects(createMarketReadBoundary({ store, scope, candidate, keys, adapter: mappingDrift.adapter, now: () => now })(
    { operation, inputs, grant: mappingGrant }), /MAPPING_DRIFT/);
  assert.equal(mappingDrift.calls.length, 0);
  const budgetDrift = mcpFixture(camel({ ret_code: 0, data: { snapshot_list: [] } }));
  const budgetGrant = mcpGrant(inputs, sha('budget-drift'), budgetDrift);
  budgetGrant.payload.cost.hard_cap_usd = 1; resign(budgetGrant);
  await assert.rejects(createMarketReadBoundary({ store, scope, candidate, keys, adapter: budgetDrift.adapter, now: () => now })(
    { operation, inputs, grant: budgetGrant }), /BUDGET_HALT/);
  assert.equal(budgetDrift.calls.length, 0);
  for (const mapped of [{ ...mcpSpec, tool: 'quote_stock_quote' }, { ...mcpSpec, profile: 'custom' }, { tool: 'custom', rows_path: [] }])
    assert.throws(() => mcpFixture({}, { mapped }), /INVALID_MAPPING/);
  assert.throws(() => mcpFixture({}, { boundOperation: 'read.depth' }), /INVALID_MAPPING/);
});
