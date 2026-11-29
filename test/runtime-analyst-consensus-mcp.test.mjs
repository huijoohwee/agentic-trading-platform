import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import { canonical, sha } from '../runtime/core.mjs';
import { createMcpMarketReadAdapter } from '../runtime/mcp-market-read.mjs';
import { marketPage, marketRestSpecs, consensusMcpSpecs } from '../runtime/moomoo-market-rest.mjs';
import { researchMcpMapping } from '../runtime/moomoo-research.mjs';
import { fixtureTransport } from './research-mcp-fixture.mjs';

const scope = { environment: 'SIMULATE', profile: 'practice', account_alias: 'fixture-consensus' };
const candidate = sha('consensus-example'), keys = generateKeyPairSync('ed25519');
const attestation = { key_id: 'integration', principal: 'integration', runtime: 'integration',
  privateKey: keys.privateKey.export({ format: 'pem', type: 'pkcs8' }) };
const expiry = new Date(Date.now() + 3600000).toISOString().replace(/\.\d{3}Z$/, 'Z');
const base = { schema: 'trading-provider-definition/v1', provider: 'consensus-fixture', adapter_version: '1',
  adapter_digest: sha('local-consensus'), source: 'PROVIDER', mode: 'account', cost: { hard_cap_usd: 0, deny_at_exhaustion: true },
  qualification: { status: 'QUALIFIED', receipt_digest: sha('local consensus'), expires_utc: expiry },
  transport: { kind: 'MCP', origin: 'https://consensus-fixture.invalid/mcp', protocol: researchMcpMapping.protocol } };
function setup(op, response, spec = consensusMcpSpecs[op]) {
  const mapping = { protocol: researchMcpMapping.protocol, operations: { [op]: spec } };
  const descriptor = { name: spec.tool, inputSchema: { type: 'object' } };
  const provider = { ...base, operations: [op], allowlist: [spec.tool], mapping, mapping_digest: sha(mapping), schema_digest: sha(descriptor) };
  const transport = fixtureTransport(descriptor, { structuredContent: response });
  const adapter = createMcpMarketReadAdapter({ provider, scope, candidate, token: 'local-consensus-fixture', attestation, mapping, fetchImpl: transport.fetchImpl });
  return { adapter, calls: transport.calls, grant(parameters) {
    return { mapping_digest: sha(mapping), cost: { hard_cap_usd: 0, deny_at_exhaustion: true, remaining_calls: 4 }, tools: [{ name: spec.tool, operation: op, effect: 'read', schema_digest: sha(descriptor), inputs_digest: sha(parameters) }],
      issued_utc: new Date(Date.now() - 10000).toISOString().replace(/\.\d{3}Z$/, 'Z'), expires_utc: expiry, limits: { max_calls: 4 },
      proofs: ['cost', 'rights', 'account'].map(kind => ({ kind, digest: sha(kind), expires_utc: expiry })) };
  } };
}
const camel = value => {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(camel);
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key.replace(/_([a-z])/g, (_, letter) => letter.toUpperCase()), camel(item)]));
};
const symbol = 'HK.00700', updateTime = 1780194341;
const restData = { rating: 5, total: 44, strong_buy: '0.5000', buy: '0.2500', hold: '0.1500', underperform: '0.0500',
  sell: '0.0500', average: '9007199254740993.1000', highest: '20.0000', lowest: '8.0000',
  num_of_target_analysts: 38, update_time: updateTime, update_time_str: '2026-05-31' };

test('analyst-consensus MCP dispatch reuses the REST projection, preserves the rating scale, ratios, prices and seconds clock, and is signed', async () => {
  const op = 'read.analyst-consensus', inputs = { symbol }, args = { symbol };
  const wire = { retCode: 0, data: camel(restData) };
  const { adapter, grant, calls } = setup(op, wire);
  const signed = grant(inputs), allowed = signed.tools[0];
  assert.throws(() => adapter.validateInputs(op, { ...inputs, unexpected: true }, allowed), /SCOPE_DENIED/);
  assert.throws(() => adapter.validateInputs(op, inputs, { ...allowed, inputs_digest: undefined }), /SCOPE_DENIED/);
  assert.equal(calls.length, 0);
  adapter.validateInputs(op, inputs, allowed);
  await adapter.open({ grant: signed, operation: op, inputs });
  const envelope = await adapter.read({ operation: op, inputs });
  assert.deepEqual(calls.at(-1).body.params.arguments, args);
  assert.deepEqual(calls.map(call => call.body.method), ['initialize', 'notifications/initialized', 'tools/list', 'tools/call']);
  const restWire = JSON.stringify({ ret_code: 0, data: restData });
  assert.deepEqual(envelope.payload.rows, marketPage(marketRestSpecs[op], inputs, restWire).rows);
  assert.ok(verify(null, Buffer.from(canonical(envelope.payload)), keys.publicKey, Buffer.from(envelope.signature, 'base64url')));
  const [row] = envelope.payload.rows;
  assert.equal(row.symbol, symbol);
  assert.equal(row.rating, 5);
  assert.equal(row.total, 44);
  assert.equal(row.strong_buy, '0.5000');
  assert.equal(row.average, '9007199254740993.1000');
  assert.equal(row.num_of_target_analysts, 38);
  assert.equal(row.update_time, updateTime);
  assert.equal(row.update_time_str, '2026-05-31');
  assert.equal(envelope.payload.pagination, undefined);
});

test('analyst-consensus MCP keeps the optional analyst count nullable and refuses unregistered selectors and substituted mappings before any provider call', async () => {
  const op = 'read.analyst-consensus';
  const { num_of_target_analysts, ...withoutCount } = restData;
  const optional = setup(op, { retCode: 0, data: camel(withoutCount) });
  const signed = optional.grant({ symbol });
  await optional.adapter.open({ grant: signed, operation: op, inputs: { symbol } });
  const page = await optional.adapter.read({ operation: op, inputs: { symbol } });
  assert.equal(Object.hasOwn(page.payload.rows[0], 'num_of_target_analysts'), false);
  assert.equal(page.payload.rows[0].rating, 5);

  const { adapter, grant, calls } = setup(op, {});
  assert.throws(() => adapter.validateInputs(op, { symbol, count: 2 }, grant({ symbol, count: 2 }).tools[0]), /INVALID_PARAMETER/);
  for (const spec of [{ ...consensusMcpSpecs[op], tool: 'quote_capital_distribution' }, { tool: 'custom', rows_path: [] }])
    assert.throws(() => setup(op, {}, spec), /INVALID_MAPPING/);
  assert.throws(() => setup('read.capital-distribution', {}, consensusMcpSpecs[op]), /INVALID_MAPPING/);
  assert.equal(calls.length, 0);
});