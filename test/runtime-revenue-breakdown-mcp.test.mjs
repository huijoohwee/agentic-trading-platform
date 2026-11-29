import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign, verify } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { canonical, sha } from '../runtime/core.mjs';
import { createMarketReadBoundary } from '../runtime/market-ingestion.mjs';
import { createMcpMarketReadAdapter } from '../runtime/mcp-market-read.mjs';
import { financialMcpArguments, financialMcpSpecs, marketPage, marketRestSpecs } from '../runtime/moomoo-market-rest.mjs';
import { researchMcpMapping } from '../runtime/moomoo-research.mjs';
import { openStore } from '../runtime/store.mjs';
import { fixtureTransport } from './research-mcp-fixture.mjs';

const scope = { environment: 'SIMULATE', profile: 'practice', account_alias: 'fixture-revenue' };
const candidate = sha('revenue-example'), keys = generateKeyPairSync('ed25519');
const attestation = { key_id: 'integration', principal: 'integration', runtime: 'integration',
  privateKey: keys.privateKey.export({ format: 'pem', type: 'pkcs8' }) };
const operator = generateKeyPairSync('ed25519');
const boundaryKeys = {
  operator: { role: 'operator', principal: 'operator', runtime: 'operator', publicKey: operator.publicKey.export({ format: 'pem', type: 'spki' }) },
  integration: { role: 'integration', principal: 'integration', runtime: 'integration', publicKey: keys.publicKey.export({ format: 'pem', type: 'spki' }) }
};
const expiry = new Date(Date.now() + 3600000).toISOString().replace(/\.\d{3}Z$/, 'Z');
const base = { schema: 'trading-provider-definition/v1', provider: 'revenue-fixture', adapter_version: '1',
  adapter_digest: sha('local-revenue'), source: 'PROVIDER', mode: 'account', cost: { hard_cap_usd: 0, deny_at_exhaustion: true },
  qualification: { status: 'QUALIFIED', receipt_digest: sha('local revenue'), expires_utc: expiry },
  transport: { kind: 'MCP', origin: 'https://revenue-fixture.invalid/mcp', protocol: researchMcpMapping.protocol } };
function setup(response, spec = financialMcpSpecs['read.revenue-breakdown']) {
  const op = 'read.revenue-breakdown';
  const mapping = { protocol: researchMcpMapping.protocol, operations: { [op]: spec } };
  const descriptor = { name: spec.tool, inputSchema: { type: 'object' } };
  const provider = { ...base, operations: [op], allowlist: [spec.tool], mapping, mapping_digest: sha(mapping), schema_digest: sha(descriptor) };
  const transport = fixtureTransport(descriptor, { structuredContent: response });
  const adapter = createMcpMarketReadAdapter({ provider, scope, candidate, token: 'local-revenue-fixture', attestation, mapping, fetchImpl: transport.fetchImpl });
  return { adapter, calls: transport.calls, mapping, descriptor, grant(parameters) {
    return { mapping_digest: sha(mapping), cost: { hard_cap_usd: 0, deny_at_exhaustion: true, remaining_calls: 4 }, tools: [{ name: spec.tool, operation: op, effect: 'read', schema_digest: sha(descriptor), inputs_digest: sha(parameters) }],
      issued_utc: new Date(Date.now() - 10000).toISOString().replace(/\.\d{3}Z$/, 'Z'), expires_utc: expiry, limits: { max_calls: 4 },
      proofs: ['cost', 'rights', 'account'].map(kind => ({ kind, digest: sha(kind), expires_utc: expiry })) };
  } };
}
function signedGrant(mapping, descriptor, parameters, overrides = {}) {
  const op = 'read.revenue-breakdown';
  const payload = { schema: 'trading-runtime-envelope/v1', kind: 'read', scope, candidate,
    principal: 'operator', runtime: 'operator', issued_utc: new Date(Date.now() - 10000).toISOString().replace(/\.\d{3}Z$/, 'Z'),
    expires_utc: expiry, nonce: 'revenue-boundary', mapping_digest: sha(mapping),
    tools: [{ name: descriptor.name, operation: op, effect: 'read', schema_digest: sha(descriptor), inputs_digest: sha(parameters) }],
    limits: { max_calls: 4, timeout_ms: 1000 }, cost: { hard_cap_usd: 0, deny_at_exhaustion: true, remaining_calls: 4 },
    proofs: ['cost', 'rights', 'account'].map(kind => ({ kind, digest: sha(kind), expires_utc: expiry })), ...overrides };
  return { key_id: 'operator', payload, signature: sign(null, Buffer.from(canonical(payload)), operator.privateKey).toString('base64url') };
}
const camel = value => {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(camel);
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key.replace(/_([a-z])/g, (_, letter) => letter.toUpperCase()), camel(item)]));
};
const revenueData = {
  period: '2025/FY', currency_code: 'HKD',
  breakdown_list: [
    { type: 1, item_list: [{ name: 'Product A', main_oper_income: '9007199254740993.1000', ratio: '62.5000' }] },
    { type: 4, item_list: [{ name: 'Region A', main_oper_income: '123456789.0000', ratio: '37.5000' }] }],
  screen_date_list: [{ date: 20251231, period_text: '2025/FY', financial_type: 1 },
    { date: 20241231, period_text: '2024/FY', financial_type: 1 }]
};

test('revenue-breakdown MCP dispatch is signed, binds fiscal selectors and matches the shared REST projection', async () => {
  const op = 'read.revenue-breakdown', inputs = { symbol: 'HK.00700', date: 20251231, financial_type: 1, currency_code: 'HKD' };
  const response = camel({ ret_code: 0, data: revenueData });
  const { adapter, grant, calls } = setup(response);
  const signed = grant(inputs), allowed = signed.tools[0], spec = financialMcpSpecs[op];
  assert.deepEqual(financialMcpArguments(spec, inputs, allowed), inputs);
  assert.throws(() => adapter.validateInputs(op, { ...inputs, unexpected: true }, allowed), /SCOPE_DENIED/);
  assert.throws(() => adapter.validateInputs(op, inputs, { ...allowed, inputs_digest: undefined }), /SCOPE_DENIED/);
  assert.equal(calls.length, 0);
  adapter.validateInputs(op, inputs, allowed);
  await adapter.open({ grant: signed, operation: op, inputs });
  const envelope = await adapter.read({ operation: op, inputs });
  assert.deepEqual(calls.at(-1).body.params.arguments, inputs);
  assert.deepEqual(calls.map(call => call.body.method), ['initialize', 'notifications/initialized', 'tools/list', 'tools/call']);
  const restWire = JSON.stringify({ ret_code: 0, data: revenueData });
  assert.deepEqual(envelope.payload.rows, marketPage(marketRestSpecs[op], inputs, restWire).rows);
  assert.equal(envelope.payload.pagination, undefined);
  assert.ok(verify(null, Buffer.from(canonical(envelope.payload)), keys.publicKey, Buffer.from(envelope.signature, 'base64url')));
  const [row] = envelope.payload.rows;
  assert.deepEqual(row, { symbol: inputs.symbol, ...revenueData });
  assert.equal(row.breakdown_list[0].item_list[0].main_oper_income, '9007199254740993.1000');
  assert.equal(row.breakdown_list[0].item_list[0].ratio, '62.5000');
  assert.deepEqual(row.screen_date_list.map(entry => entry.date), [20251231, 20241231]);
});

test('revenue-breakdown signed operator admission enforces signature, input binding and $0 budget before dispatch', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'trading-revenue-mcp-'));
  const store = openStore(join(directory, 'state.sqlite'));
  t.after(async () => { store.close(); await rm(directory, { recursive: true, force: true }); });
  const op = 'read.revenue-breakdown', inputs = { symbol: 'HK.00700', date: 20251231, financial_type: 1, currency_code: 'HKD' };
  const response = camel({ ret_code: 0, data: revenueData });
  const { adapter, calls, mapping, descriptor } = setup(response);
  const boundary = createMarketReadBoundary({ store, scope, candidate, keys: boundaryKeys, adapter });
  const grant = signedGrant(mapping, descriptor, inputs);
  const result = await boundary({ operation: op, inputs, grant });
  assert.equal(result.source, 'AUTHENTICATED_ADAPTER');
  assert.deepEqual(result.rows, marketPage(marketRestSpecs[op], inputs, JSON.stringify({ ret_code: 0, data: revenueData })).rows);
  assert.equal(result.pagination, undefined);
  assert.equal(result.cost.tool_calls, 4);
  const dispatched = calls.length;
  await assert.rejects(boundary({ operation: op, inputs, grant: { ...grant, signature: 'A'.repeat(86) } }), /INVALID_SIGNATURE/);
  await assert.rejects(boundary({ operation: op, inputs: { ...inputs, financial_type: 2 }, grant }), /SCOPE_DENIED/);
  const exhausted = signedGrant(mapping, descriptor, inputs,
    { cost: { hard_cap_usd: 0, deny_at_exhaustion: true, remaining_calls: 3 } });
  await assert.rejects(boundary({ operation: op, inputs, grant: exhausted }), /BUDGET_HALT/);
  assert.equal(calls.length, dispatched);
});

test('revenue-breakdown MCP accepts empty dimension lists, distinguishes no-data and refuses invalid selectors or mapping drift before a provider call', async () => {
  const op = 'read.revenue-breakdown', inputs = { symbol: 'HK.00700' };
  const empty = setup(camel({ ret_code: 0, data: { period: '2025/FY', currency_code: 'HKD', breakdown_list: [], screen_date_list: [] } }));
  const emptyGrant = empty.grant(inputs);
  await empty.adapter.open({ grant: emptyGrant, operation: op, inputs });
  const page = await empty.adapter.read({ operation: op, inputs });
  assert.deepEqual(page.payload.rows, [{ symbol: inputs.symbol, period: '2025/FY', currency_code: 'HKD', breakdown_list: [], screen_date_list: [] }]);
  const noData = setup({ retCode: -10 });
  await noData.adapter.open({ grant: noData.grant(inputs), operation: op, inputs });
  await assert.rejects(noData.adapter.read({ operation: op, inputs }), /NO_DATA/);

  const { adapter, grant, calls } = setup({});
  for (const bad of [{ ...inputs, date: -1 }, { ...inputs, date: 100000000000 }, { ...inputs, date: 1.5 },
    { ...inputs, financial_type: 9 }, { ...inputs, financial_type: '1' }, { ...inputs, currency_code: 'hkd' },
    { ...inputs, currency_code: 'X'.repeat(11) }, { ...inputs, unexpected: true }, { symbol: 'hk.00700' }]) {
    assert.throws(() => adapter.validateInputs(op, bad, grant(bad).tools[0]), /INVALID_PARAMETER/);
  }
  assert.throws(() => adapter.validateInputs(op, inputs, grant({ ...inputs, date: 20251231 }).tools[0]), /SCOPE_DENIED/);
  for (const spec of [{ ...financialMcpSpecs[op], tool: 'quote_capital_distribution' }, { tool: 'custom', rows_path: [] },
    { ...financialMcpSpecs[op], projection_digest: sha('other') }])
    assert.throws(() => setup({}, spec), /INVALID_MAPPING/);
  assert.equal(calls.length, 0);
});