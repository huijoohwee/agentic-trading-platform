import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign, verify } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { canonical, sha } from '../runtime/core.mjs';
import { createMarketReadBoundary } from '../runtime/market-ingestion.mjs';
import { createMcpMarketReadAdapter } from '../runtime/mcp-market-read.mjs';
import { corporateMcpArguments, corporateMcpSpecs, marketPage, marketRestSpecs } from '../runtime/moomoo-market-rest.mjs';
import { researchMcpMapping } from '../runtime/moomoo-research.mjs';
import { openStore } from '../runtime/store.mjs';
import { fixtureTransport } from './research-mcp-fixture.mjs';

const scope = { environment: 'SIMULATE', profile: 'practice', account_alias: 'fixture-buybacks' };
const candidate = sha('buybacks-example'), keys = generateKeyPairSync('ed25519');
const attestation = { key_id: 'integration', principal: 'integration', runtime: 'integration',
  privateKey: keys.privateKey.export({ format: 'pem', type: 'pkcs8' }) };
const operator = generateKeyPairSync('ed25519');
const boundaryKeys = {
  operator: { role: 'operator', principal: 'operator', runtime: 'operator', publicKey: operator.publicKey.export({ format: 'pem', type: 'spki' }) },
  integration: { role: 'integration', principal: 'integration', runtime: 'integration', publicKey: keys.publicKey.export({ format: 'pem', type: 'spki' }) }
};
const expiry = new Date(Date.now() + 3600000).toISOString().replace(/\.\d{3}Z$/, 'Z');
const base = { schema: 'trading-provider-definition/v1', provider: 'buybacks-fixture', adapter_version: '1',
  adapter_digest: sha('local-buybacks'), source: 'PROVIDER', mode: 'account', cost: { hard_cap_usd: 0, deny_at_exhaustion: true },
  qualification: { status: 'QUALIFIED', receipt_digest: sha('local buybacks'), expires_utc: expiry },
  transport: { kind: 'MCP', origin: 'https://buybacks-fixture.invalid/mcp', protocol: researchMcpMapping.protocol } };
function setup(response, spec = corporateMcpSpecs['read.stock-buybacks']) {
  const op = 'read.stock-buybacks';
  const mapping = { protocol: researchMcpMapping.protocol, operations: { [op]: spec } };
  const descriptor = { name: spec.tool, inputSchema: { type: 'object' } };
  const provider = { ...base, operations: [op], allowlist: [spec.tool], mapping, mapping_digest: sha(mapping), schema_digest: sha(descriptor) };
  const transport = fixtureTransport(descriptor, { structuredContent: response });
  const adapter = createMcpMarketReadAdapter({ provider, scope, candidate, token: 'local-buybacks-fixture', attestation, mapping, fetchImpl: transport.fetchImpl });
  return { adapter, calls: transport.calls, mapping, descriptor, grant(parameters) {
    return { mapping_digest: sha(mapping), cost: { hard_cap_usd: 0, deny_at_exhaustion: true, remaining_calls: 4 }, tools: [{ name: spec.tool, operation: op, effect: 'read', schema_digest: sha(descriptor), inputs_digest: sha(parameters) }],
      issued_utc: new Date(Date.now() - 10000).toISOString().replace(/\.\d{3}Z$/, 'Z'), expires_utc: expiry, limits: { max_calls: 4 },
      proofs: ['cost', 'rights', 'account'].map(kind => ({ kind, digest: sha(kind), expires_utc: expiry })) };
  } };
}
function signedGrant(mapping, descriptor, parameters, overrides = {}) {
  const op = 'read.stock-buybacks';
  const payload = { schema: 'trading-runtime-envelope/v1', kind: 'read', scope, candidate,
    principal: 'operator', runtime: 'operator', issued_utc: new Date(Date.now() - 10000).toISOString().replace(/\.\d{3}Z$/, 'Z'),
    expires_utc: expiry, nonce: 'buybacks-boundary', mapping_digest: sha(mapping),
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
const hkBuyback = {
  publ_date: 1767225600000, publ_date_str: '2026-01-01', end_date: 1769904000000, end_date_str: '2026-02-01',
  currency: 'HKD', share_type: 'Ordinary Shares', buy_back_sum: 1200, cumulative_sum: 3400,
  buy_back_money: '123456789.1000', percentage: '0.123400', high_price: '345.6700', low_price: '320.0100',
  cumulative_percentage: '0.456700' };
const aBuyback = {
  change_reg_date: 1767225600000, change_reg_date_str: '2026-01-01', change_date: 1767312000000, change_date_str: '2026-01-02',
  advance_date: 1767398400000, advance_date_str: '2026-01-03', meet_pass_date: 1767484800000, meet_pass_date_str: '2026-01-04',
  start_date: 1767571200000, start_date_str: '2026-01-05', end_date: 1767657600000, end_date_str: '2026-01-06',
  pay_date: 1767744000000, pay_date_str: '2026-01-07', event_proce_desc: 'Repurchase for employee incentives.',
  seller: 'Example Issuer', buy_back_mode: 'Centralized bidding', share_type: 'A Shares', buy_back_sum: 5000,
  volume_floor: 100, volume_ceiling: 10000, buy_back_money: '987654321.0000', percentage: '0.250000',
  value_floor: '1000000.00', value_ceiling: '9000000.00', price_floor: '10.0000', price_ceiling: '12.5000' };
const buybackData = { hk_buy_back_list: [hkBuyback], a_buy_back_list: [aBuyback] };

test('stock-buybacks MCP dispatch is signed and preserves both market shapes, exact amounts, integer quantities, millisecond pairs and cursor', async () => {
  const op = 'read.stock-buybacks', inputs = { symbol: 'HK.00700', next_key: 'opaque/+=', limit: 2 };
  const response = camel({ ret_code: 0, data: buybackData, pagination: { has_more: true, next_key: 'next/+2' } });
  const { adapter, grant, calls } = setup(response);
  const signed = grant(inputs), allowed = signed.tools[0], spec = corporateMcpSpecs[op];
  assert.deepEqual(corporateMcpArguments(spec, inputs, allowed), inputs);
  assert.throws(() => adapter.validateInputs(op, { ...inputs, unexpected: true }, allowed), /SCOPE_DENIED/);
  assert.throws(() => adapter.validateInputs(op, inputs, { ...allowed, inputs_digest: undefined }), /SCOPE_DENIED/);
  assert.equal(calls.length, 0);
  adapter.validateInputs(op, inputs, allowed);
  await adapter.open({ grant: signed, operation: op, inputs });
  const envelope = await adapter.read({ operation: op, inputs });
  assert.deepEqual(calls.at(-1).body.params.arguments, inputs);
  assert.deepEqual(calls.map(call => call.body.method), ['initialize', 'notifications/initialized', 'tools/list', 'tools/call']);
  const restWire = JSON.stringify({ ret_code: 0, data: buybackData, pagination: { has_more: true, next_key: 'next/+2' } });
  assert.deepEqual(envelope.payload.rows, marketPage(marketRestSpecs[op], inputs, restWire).rows);
  assert.deepEqual(envelope.payload.pagination, { completed: false, next_cursor: 'next/+2', next_page_token: 'next/+2', next_time: undefined });
  assert.ok(verify(null, Buffer.from(canonical(envelope.payload)), keys.publicKey, Buffer.from(envelope.signature, 'base64url')));
  const [hk, a] = envelope.payload.rows;
  assert.deepEqual(hk, { symbol: inputs.symbol, ...hkBuyback });
  assert.deepEqual(a, { symbol: inputs.symbol, ...aBuyback });
  assert.equal(hk.buy_back_sum, 1200);
  assert.equal(hk.publ_date, 1767225600000);
  assert.equal(a.volume_ceiling, 10000);
  assert.equal(a.pay_date_str, '2026-01-07');
});

test('stock-buybacks signed operator admission enforces signature, input binding and $0 budget before dispatch', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'trading-buybacks-mcp-'));
  const store = openStore(join(directory, 'state.sqlite'));
  t.after(async () => { store.close(); await rm(directory, { recursive: true, force: true }); });
  const op = 'read.stock-buybacks', inputs = { symbol: 'HK.00700', next_key: 'opaque/+=', limit: 2 };
  const response = camel({ ret_code: 0, data: buybackData, pagination: { has_more: true, next_key: 'next/+2' } });
  const { adapter, calls, mapping, descriptor } = setup(response);
  const boundary = createMarketReadBoundary({ store, scope, candidate, keys: boundaryKeys, adapter });
  const grant = signedGrant(mapping, descriptor, inputs);
  const result = await boundary({ operation: op, inputs, grant });
  assert.equal(result.source, 'AUTHENTICATED_ADAPTER');
  assert.deepEqual(result.rows, marketPage(marketRestSpecs[op], inputs,
    JSON.stringify({ ret_code: 0, data: buybackData, pagination: { has_more: true, next_key: 'next/+2' } })).rows);
  assert.deepEqual(result.pagination, { completed: false, next_cursor: 'next/+2', next_page_token: 'next/+2' });
  assert.equal(result.cost.tool_calls, 4);
  const dispatched = calls.length;
  await assert.rejects(boundary({ operation: op, inputs, grant: { ...grant, signature: 'A'.repeat(86) } }), /INVALID_SIGNATURE/);
  await assert.rejects(boundary({ operation: op, inputs: { ...inputs, limit: 3 }, grant }), /SCOPE_DENIED/);
  const exhausted = signedGrant(mapping, descriptor, inputs,
    { cost: { hard_cap_usd: 0, deny_at_exhaustion: true, remaining_calls: 3 } });
  await assert.rejects(boundary({ operation: op, inputs, grant: exhausted }), /BUDGET_HALT/);
  assert.equal(calls.length, dispatched);
});

test('stock-buybacks MCP accepts empty terminal pages but distinguishes provider no-data and refuses invalid selectors or mapping drift before a provider call', async () => {
  const op = 'read.stock-buybacks', inputs = { symbol: 'HK.00700' };
  const empty = setup(camel({ ret_code: 0, data: { hk_buy_back_list: [], a_buy_back_list: [] }, pagination: { has_more: false, next_key: null } }));
  const emptyGrant = empty.grant(inputs);
  await empty.adapter.open({ grant: emptyGrant, operation: op, inputs });
  const page = await empty.adapter.read({ operation: op, inputs });
  assert.deepEqual(page.payload.rows, []);
  assert.deepEqual(page.payload.pagination, { completed: true, next_cursor: null, next_page_token: null, next_time: undefined });
  const noData = setup({ retCode: -10 });
  await noData.adapter.open({ grant: noData.grant(inputs), operation: op, inputs });
  await assert.rejects(noData.adapter.read({ operation: op, inputs }), /NO_DATA/);

  const { adapter, grant, calls } = setup({});
  for (const bad of [{ ...inputs, next_key: null }, { ...inputs, next_key: 'x'.repeat(1001) },
    { ...inputs, next_key: 'x\n' }, { ...inputs, limit: 0 }, { ...inputs, limit: 51 }, { ...inputs, limit: '2' }]) {
    assert.throws(() => adapter.validateInputs(op, bad, grant(bad).tools[0]), /INVALID_PARAMETER/);
  }
  assert.throws(() => adapter.validateInputs(op, { symbol: 'hk.00700' }, grant({ symbol: 'hk.00700' }).tools[0]), /INVALID_PARAMETER/);
  assert.throws(() => adapter.validateInputs(op, inputs, grant({ ...inputs, limit: 2 }).tools[0]), /SCOPE_DENIED/);
  for (const spec of [{ ...corporateMcpSpecs[op], tool: 'quote_capital_distribution' }, { tool: 'custom', rows_path: [] }])
    assert.throws(() => setup({}, spec), /INVALID_MAPPING/);
  assert.equal(calls.length, 0);
});
