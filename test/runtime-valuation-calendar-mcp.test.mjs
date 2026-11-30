import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign, verify } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { canonical, sha } from '../runtime/core.mjs';
import { createMarketReadBoundary } from '../runtime/market-ingestion.mjs';
import { createMcpMarketReadAdapter } from '../runtime/mcp-market-read.mjs';
import { calendarMcpArguments, calendarMcpSpecs, valuationMcpArguments, valuationMcpSpecs, marketPage, marketRestSpecs } from '../runtime/moomoo-market-rest.mjs';
import { researchMcpMapping } from '../runtime/moomoo-research.mjs';
import { openStore } from '../runtime/store.mjs';
import { fixtureTransport } from './research-mcp-fixture.mjs';

const scope = { environment: 'SIMULATE', profile: 'practice', account_alias: 'fixture-valuation-calendar' };
const candidate = sha('valuation-calendar-example'), keys = generateKeyPairSync('ed25519');
const attestation = { key_id: 'integration', principal: 'integration', runtime: 'integration',
  privateKey: keys.privateKey.export({ format: 'pem', type: 'pkcs8' }) };
const operator = generateKeyPairSync('ed25519');
const boundaryKeys = {
  operator: { role: 'operator', principal: 'operator', runtime: 'operator', publicKey: operator.publicKey.export({ format: 'pem', type: 'spki' }) },
  integration: { role: 'integration', principal: 'integration', runtime: 'integration', publicKey: keys.publicKey.export({ format: 'pem', type: 'spki' }) }
};
const expiry = new Date(Date.now() + 3600000).toISOString().replace(/\.\d{3}Z$/, 'Z');
const base = { schema: 'trading-provider-definition/v1', provider: 'valuation-calendar-fixture', adapter_version: '1',
  adapter_digest: sha('local-valuation-calendar'), source: 'PROVIDER', mode: 'account', cost: { hard_cap_usd: 0, deny_at_exhaustion: true },
  qualification: { status: 'QUALIFIED', receipt_digest: sha('local valuation calendar'), expires_utc: expiry },
  transport: { kind: 'MCP', origin: 'https://valuation-calendar-fixture.invalid/mcp', protocol: researchMcpMapping.protocol } };
const plate = { symbol: 'HK.00700', name: 'Tencent', sc_name: '腾讯控股', tc_name: '騰訊控股',
  valuation_val: '9007199254740993.1000', forward_value: '-2.5000e-03',
  valuation_percentile: '12.345678901234567', market_cap: '987654321.0000' };
const event = { event_text: 'CPI year over year', previous: '0.1200%', predictive: '0.1300%', announce: '0.1250%',
  star: 3, event_time: 1780194341, country: 1, currency: 'USD', unit: '%', unique_id: 123456789,
  detail_url: 'https://example.com/events/123456789' };
const cases = [
  { operation: 'read.plate-stocks', spec: valuationMcpSpecs['read.plate-stocks'], args: valuationMcpArguments,
    inputs: { symbol: 'HK.LIST2517', valuation_type: 2, next_key: '1', limit: 2, sort_type: 'desc', sort_id: 'valuation' },
    data: { stock_list: [plate] }, cursor: '2', invalid: [{ symbol: 'hk.list2517' }, { limit: 51 }, { next_key: 'opaque/1' }] },
  { operation: 'read.economic-calendar-hot', spec: calendarMcpSpecs['read.economic-calendar-hot'], args: calendarMcpArguments,
    inputs: { limit: 2, next_key: 'next/+2', date: '20260603', timezone: 'Asia/Shanghai' },
    data: [event], cursor: 'next/3', invalid: [{ date: '20260230' }, { limit: 21 }, { next_key: 'x'.repeat(21) }] },
  { operation: 'read.economic-calendar-search', spec: calendarMcpSpecs['read.economic-calendar-search'], args: calendarMcpArguments,
    inputs: { keyword: 'CPI inflation', search_type: 2, limit: 2, next_key: 'next/+2', time_order_type: 1 },
    data: [event], cursor: 'next/3', invalid: [{ keyword: '' }, { search_type: 5 }, { limit: 31 }] },
];
function setup(entry, response, spec = entry.spec) {
  const operation = entry.operation;
  const mapping = { protocol: researchMcpMapping.protocol, operations: { [operation]: spec } };
  const descriptor = { name: spec.tool, inputSchema: { type: 'object' } };
  const provider = { ...base, operations: [operation], allowlist: [spec.tool], mapping, mapping_digest: sha(mapping), schema_digest: sha(descriptor) };
  const transport = fixtureTransport(descriptor, { structuredContent: response });
  const adapter = createMcpMarketReadAdapter({ provider, scope, candidate, token: 'local-valuation-calendar-fixture', attestation, mapping, fetchImpl: transport.fetchImpl });
  return { adapter, calls: transport.calls, mapping, descriptor, grant(parameters) {
    return { mapping_digest: sha(mapping), cost: { hard_cap_usd: 0, deny_at_exhaustion: true, remaining_calls: 4 }, tools: [{ name: spec.tool, operation, effect: 'read', schema_digest: sha(descriptor), inputs_digest: sha(parameters) }],
      issued_utc: new Date(Date.now() - 10000).toISOString().replace(/\.\d{3}Z$/, 'Z'), expires_utc: expiry, limits: { max_calls: 4 },
      proofs: ['cost', 'rights', 'account'].map(kind => ({ kind, digest: sha(kind), expires_utc: expiry })) };
  } };
}
function signedGrant(mapping, descriptor, parameters, operation, overrides = {}) {
  const payload = { schema: 'trading-runtime-envelope/v1', kind: 'read', scope, candidate,
    principal: 'operator', runtime: 'operator', issued_utc: new Date(Date.now() - 10000).toISOString().replace(/\.\d{3}Z$/, 'Z'),
    expires_utc: expiry, nonce: 'valuation-calendar-boundary', mapping_digest: sha(mapping),
    tools: [{ name: descriptor.name, operation, effect: 'read', schema_digest: sha(descriptor), inputs_digest: sha(parameters) }],
    limits: { max_calls: 4, timeout_ms: 1000 }, cost: { hard_cap_usd: 0, deny_at_exhaustion: true, remaining_calls: 4 },
    proofs: ['cost', 'rights', 'account'].map(kind => ({ kind, digest: sha(kind), expires_utc: expiry })), ...overrides };
  return { key_id: 'operator', payload, signature: sign(null, Buffer.from(canonical(payload)), operator.privateKey).toString('base64url') };
}
const camel = value => {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(camel);
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key.replace(/_([a-z])/g, (_, letter) => letter.toUpperCase()), camel(item)]));
};

for (const entry of cases) test(entry.operation + ' MCP dispatch preserves source fields, exact decimals and signed continuation', async () => {
  const response = camel({ ret_code: 0, data: entry.data, pagination: { has_more: true, next_key: entry.cursor,
    ...(entry.operation === 'read.plate-stocks' && { total: 100 }) } });
  const { adapter, grant, calls } = setup(entry, response);
  const signed = grant(entry.inputs), allowed = signed.tools[0];
  assert.deepEqual(entry.args(entry.spec, entry.inputs, allowed), entry.inputs);
  assert.throws(() => adapter.validateInputs(entry.operation, { ...entry.inputs, unexpected: true }, allowed), /SCOPE_DENIED/);
  assert.throws(() => adapter.validateInputs(entry.operation, entry.inputs, { ...allowed, inputs_digest: undefined }), /SCOPE_DENIED/);
  assert.equal(calls.length, 0);
  await adapter.open({ grant: signed, operation: entry.operation, inputs: entry.inputs });
  const envelope = await adapter.read({ operation: entry.operation, inputs: entry.inputs });
  assert.deepEqual(calls.at(-1).body.params.arguments, entry.inputs);
  assert.deepEqual(calls.map(call => call.body.method), ['initialize', 'notifications/initialized', 'tools/list', 'tools/call']);
  const wire = JSON.stringify({ ret_code: 0, data: entry.data, pagination: { has_more: true, next_key: entry.cursor,
    ...(entry.operation === 'read.plate-stocks' && { total: 100 }) } });
  const projected = marketPage(marketRestSpecs[entry.operation], entry.inputs, wire);
  assert.deepEqual(envelope.payload.rows, projected.rows);
  assert.deepEqual(envelope.payload.pagination, projected.pagination);
  assert.ok(verify(null, Buffer.from(canonical(envelope.payload)), keys.publicKey, Buffer.from(envelope.signature, 'base64url')));
});

for (const entry of cases) test(entry.operation + ' MCP admission rejects signature, input and budget drift before dispatch', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'trading-valuation-calendar-mcp-'));
  const store = openStore(join(directory, 'state.sqlite'));
  t.after(async () => { store.close(); await rm(directory, { recursive: true, force: true }); });
  const response = camel({ ret_code: 0, data: entry.data, pagination: { has_more: false, next_key: entry.operation === 'read.plate-stocks' ? '' : '-1' } });
  const { adapter, calls, mapping, descriptor } = setup(entry, response);
  const boundary = createMarketReadBoundary({ store, scope, candidate, keys: boundaryKeys, adapter });
  const grant = signedGrant(mapping, descriptor, entry.inputs, entry.operation);
  const result = await boundary({ operation: entry.operation, inputs: entry.inputs, grant });
  assert.equal(result.source, 'AUTHENTICATED_ADAPTER');
  assert.deepEqual(result.pagination, { completed: true, next_cursor: null, next_page_token: null });
  assert.equal(result.cost.tool_calls, 4);
  const dispatched = calls.length;
  await assert.rejects(boundary({ operation: entry.operation, inputs: entry.inputs, grant: { ...grant, signature: 'A'.repeat(86) } }), /INVALID_SIGNATURE/);
  await assert.rejects(boundary({ operation: entry.operation, inputs: { ...entry.inputs, limit: 1 }, grant }), /SCOPE_DENIED/);
  const exhausted = signedGrant(mapping, descriptor, entry.inputs, entry.operation,
    { cost: { hard_cap_usd: 0, deny_at_exhaustion: true, remaining_calls: 3 } });
  await assert.rejects(boundary({ operation: entry.operation, inputs: entry.inputs, grant: exhausted }), /BUDGET_HALT/);
  assert.equal(calls.length, dispatched);
});

test('valuation and calendar MCP families accept empty terminal pages and reject malformed sources and mapping drift offline', async () => {
  for (const entry of cases) {
    const empty = setup(entry, camel({ ret_code: 0, data: entry.operation === 'read.plate-stocks' ? { stock_list: [] } : [],
      pagination: { has_more: false, next_key: entry.operation === 'read.plate-stocks' ? '' : '-1' } }));
    await empty.adapter.open({ grant: empty.grant(entry.inputs), operation: entry.operation, inputs: entry.inputs });
    const page = await empty.adapter.read({ operation: entry.operation, inputs: entry.inputs });
    assert.deepEqual(page.payload.rows, []);
    assert.deepEqual(page.payload.pagination, { completed: true, next_cursor: null, next_page_token: null, next_time: undefined });
    const malformed = setup(entry, camel({ ret_code: 0, data: entry.operation === 'read.plate-stocks' ? { stock_list: [{ ...plate, valuation_percentile: '101' }] }
      : [{ ...event, star: 6 }], pagination: { has_more: false, next_key: '' } }));
    await malformed.adapter.open({ grant: malformed.grant(entry.inputs), operation: entry.operation, inputs: entry.inputs });
    await assert.rejects(malformed.adapter.read({ operation: entry.operation, inputs: entry.inputs }), /INVALID_PAGE/);
    const { adapter, grant, calls } = setup(entry, {});
    for (const bad of entry.invalid)
      assert.throws(() => adapter.validateInputs(entry.operation, bad, grant(bad).tools[0]), /INVALID_PARAMETER/);
    for (const spec of [{ ...entry.spec, tool: 'quote_capital_distribution' }, { tool: 'custom', rows_path: [] }])
      assert.throws(() => setup(entry, {}, spec), /INVALID_MAPPING/);
    assert.equal(calls.length, 0);
  }
  const noData = setup(cases[0], { retCode: -10 });
  await noData.adapter.open({ grant: noData.grant(cases[0].inputs), operation: cases[0].operation, inputs: cases[0].inputs });
  await assert.rejects(noData.adapter.read({ operation: cases[0].operation, inputs: cases[0].inputs }), /NO_DATA/);
  const unsupported = setup(cases[0], { retCode: -8 });
  await unsupported.adapter.open({ grant: unsupported.grant(cases[0].inputs), operation: cases[0].operation, inputs: cases[0].inputs });
  await assert.rejects(unsupported.adapter.read({ operation: cases[0].operation, inputs: cases[0].inputs }), /UNSUPPORTED/);
});
