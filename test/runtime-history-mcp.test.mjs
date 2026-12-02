import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import { canonical, sha } from '../runtime/core.mjs';
import { createMcpMarketReadAdapter } from '../runtime/mcp-market-read.mjs';
import { historyMcpMapping, historyMcpSpecs, marketPage, marketRestSpecs, requiresMarketRest } from '../runtime/moomoo-market-rest.mjs';
import { fixtureTransport } from './research-mcp-fixture.mjs';

const scope = { environment: 'SIMULATE', profile: 'practice', account_alias: 'fixture-history' };
const candidate = sha('history-kline-example'), keys = generateKeyPairSync('ed25519');
const attestation = { key_id: 'integration', principal: 'integration', runtime: 'integration',
  privateKey: keys.privateKey.export({ format: 'pem', type: 'pkcs8' }) };
const expiry = new Date(Date.now() + 3600000).toISOString().replace(/\.\d{3}Z$/, 'Z');
const operation = 'read.candle-history', spec = historyMcpSpecs[operation];
const inputs = { symbol: 'US.QQQ', start: '2026-11-09', end: '2026-11-10', ktype: 1 };
const instant = Date.parse('2026-11-09T15:30:00Z');
const bar = { time_key: instant, date: 20261109, time_zone: -300, open: '20.00', high: '25.50', low: '18.25',
  close: '24.500000000000000001', last_close: '19.0', volume: '9007199254740993', turnover: '20.0' };
const base = { schema: 'trading-provider-definition/v1', provider: 'history-fixture', adapter_version: '1',
  adapter_digest: sha('local-history'), source: 'PROVIDER', mode: 'account', cost: { hard_cap_usd: 0, deny_at_exhaustion: true },
  qualification: { status: 'QUALIFIED', receipt_digest: sha('local history'), expires_utc: expiry },
  transport: { kind: 'MCP', origin: 'https://history-fixture.invalid/mcp', protocol: '2025-11-25' } };
const camel = value => {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(camel);
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key.replace(/_([a-z])/g, (_, letter) => letter.toUpperCase()), camel(item)]));
};
function setup(response, mapped = spec, boundOperation = operation) {
  const mapping = { protocol: historyMcpMapping.protocol, operations: { [boundOperation]: mapped } };
  const descriptor = { name: mapped.tool, inputSchema: { type: 'object', properties: {} } };
  const provider = { ...base, operations: [boundOperation], allowlist: [mapped.tool], mapping,
    mapping_digest: sha(mapping), schema_digest: sha(descriptor) };
  const transport = fixtureTransport(descriptor, { structuredContent: response });
  const adapter = createMcpMarketReadAdapter({ provider, scope, candidate, token: 'local-history-fixture',
    attestation, mapping, fetchImpl: transport.fetchImpl });
  return { adapter, calls: transport.calls, mapping, descriptor, grant(parameters) {
    return { mapping_digest: sha(mapping), cost: { hard_cap_usd: 0, deny_at_exhaustion: true, remaining_calls: 4 },
      tools: [{ name: mapped.tool, operation: boundOperation, effect: 'read', schema_digest: sha(descriptor), inputs_digest: sha(parameters) }],
      issued_utc: new Date(Date.now() - 10000).toISOString().replace(/\.\d{3}Z$/, 'Z'), expires_utc: expiry,
      limits: { max_calls: 4 }, proofs: ['cost', 'rights', 'account'].map(kind => ({ kind, digest: sha(kind), expires_utc: expiry })) };
  } };
}
const page = (bars, pagination = { has_more: false }, metadata = { volume_precision: 3 }) =>
  camel({ ret_code: 0, data: { kline_list: bars, ...metadata }, pagination });

test('historical candle MCP dispatches the signed selectors and matches the REST projection', async () => {
  assert.equal(requiresMarketRest(operation, spec.tool), false);
  assert.equal(marketRestSpecs[operation].tool, 'quote_history_kline');
  const fixture = setup(page([bar]));
  const signed = fixture.grant(inputs);
  fixture.adapter.validateInputs(operation, inputs, signed.tools[0]);
  await fixture.adapter.open({ grant: signed, operation, inputs });
  const envelope = await fixture.adapter.read({ operation, inputs });
  assert.deepEqual(fixture.calls.at(-1).body.params, { name: 'quote_history_kline', arguments: inputs });
  const restWire = JSON.stringify({ ret_code: 0, data: { kline_list: [bar], volume_precision: 3 }, pagination: { has_more: false } });
  assert.deepEqual(envelope.payload.rows, marketPage(marketRestSpecs[operation], inputs, restWire).rows);
  assert.equal(envelope.payload.rows[0].close, '24.500000000000000001');
  assert.equal(envelope.payload.rows[0].raw_volume, '9007199254740993');
  assert.equal(envelope.payload.rows[0].ktype, 1);
  assert.equal(envelope.payload.pagination.completed, true);
  assert.ok(verify(null, Buffer.from(canonical(envelope.payload)), keys.publicKey, Buffer.from(envelope.signature, 'base64url')));
});

test('historical candle MCP accepts an empty page and refuses unsafe numbers and unknown selectors', async () => {
  const empty = setup(page([]));
  const signed = empty.grant(inputs);
  await empty.adapter.open({ grant: signed, operation, inputs });
  assert.deepEqual((await empty.adapter.read({ operation, inputs })).payload.rows, []);
  const unsafe = { ...bar, volume: 9007199254740993 };
  await assert.rejects(async () => {
    const fixture = setup(page([unsafe]));
    const grant = fixture.grant(inputs);
    await fixture.adapter.open({ grant, operation, inputs });
    await fixture.adapter.read({ operation, inputs });
  }, /INVALID_PAGE/);
  for (const invalid of [{ ...inputs, ktype: 100 }, { ...inputs, count: 371 }, { ...inputs, account: 'other' }]) {
    const fixture = setup(page([]));
    assert.throws(() => fixture.adapter.validateInputs(operation, invalid, fixture.grant(invalid).tools[0]), /INVALID_PARAMETER/);
    assert.equal(fixture.calls.length, 0);
  }
});
