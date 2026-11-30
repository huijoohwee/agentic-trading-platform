import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import { canonical, sha } from '../runtime/core.mjs';
import { createMcpMarketReadAdapter } from '../runtime/mcp-market-read.mjs';
import { marketPage, marketRestSpecs, ownerPlateMcpSpecs } from '../runtime/moomoo-market-rest.mjs';
import { fixtureTransport } from './research-mcp-fixture.mjs';

const scope = { environment: 'SIMULATE', profile: 'practice', account_alias: 'fixture-owner-plate' };
const candidate = sha('owner-plate-example'), keys = generateKeyPairSync('ed25519');
const attestation = { key_id: 'integration', principal: 'integration', runtime: 'integration',
  privateKey: keys.privateKey.export({ format: 'pem', type: 'pkcs8' }) };
const expiry = new Date(Date.now() + 3600000).toISOString().replace(/\.\d{3}Z$/, 'Z');
const base = { schema: 'trading-provider-definition/v1', provider: 'owner-plate-fixture', adapter_version: '1',
  adapter_digest: sha('local-owner-plate'), source: 'PROVIDER', mode: 'account', cost: { hard_cap_usd: 0, deny_at_exhaustion: true },
  qualification: { status: 'QUALIFIED', receipt_digest: sha('local owner plate'), expires_utc: expiry },
  transport: { kind: 'MCP', origin: 'https://owner-plate-fixture.invalid/mcp', protocol: '2025-11-25' } };
function setup(response, spec = ownerPlateMcpSpecs['read.owner-plate'], operation = 'read.owner-plate') {
  const mapping = { protocol: '2025-11-25', operations: { [operation]: spec } };
  const descriptor = { name: spec.tool, inputSchema: {
    type: 'object', properties: { symbol: { type: 'string', maxLength: 32 } }, required: ['symbol'] } };
  const provider = { ...base, operations: [operation], allowlist: [spec.tool], mapping, mapping_digest: sha(mapping), schema_digest: sha(descriptor) };
  const transport = fixtureTransport(descriptor, { structuredContent: response });
  const adapter = createMcpMarketReadAdapter({ provider, scope, candidate, token: 'local-owner-plate-fixture', attestation, mapping, fetchImpl: transport.fetchImpl });
  return { adapter, calls: transport.calls, mapping, descriptor, grant(parameters) {
    return { mapping_digest: sha(mapping), cost: { hard_cap_usd: 0, deny_at_exhaustion: true, remaining_calls: 4 },
      tools: [{ name: spec.tool, operation, effect: 'read', schema_digest: sha(descriptor), inputs_digest: sha(parameters) }],
      issued_utc: new Date(Date.now() - 10000).toISOString().replace(/\.\d{3}Z$/, 'Z'), expires_utc: expiry, limits: { max_calls: 4 },
      proofs: ['cost', 'rights', 'account'].map(kind => ({ kind, digest: sha(kind), expires_utc: expiry })) };
  } };
}
const camel = value => {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(camel);
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key.replace(/_([a-z])/g, (_, letter) => letter.toUpperCase()), camel(item)]));
};
const symbol = 'HK.00700', inputs = { symbol };
const sector = { name: '富途控股', sc_name: '富途控股', tc_name: '富途控股', plate_code: 'US.LIST2517',
  plate_name: 'Popular Chinese Concept Stocks', plate_sc_name: '热门中概股', plate_tc_name: '熱門中概股', plate_type: 'CONCEPT' };
const minimal = { name: '富途控股', plate_code: 'US.LIST2260', plate_name: '资本市场', plate_type: 'INDUSTRY' };
const response = data => camel({ ret_code: 0, data });
const read = async fixture => {
  const signed = fixture.grant(inputs);
  await fixture.adapter.open({ grant: signed, operation: 'read.owner-plate', inputs });
  return fixture.adapter.read({ operation: 'read.owner-plate', inputs });
};

test('owner-plate MCP binds exactly one symbol, replays REST rows, preserves translations and signs the four-call read', async () => {
  const fixture = setup(response({ sectors: [sector] }));
  const signed = fixture.grant(inputs), allowed = signed.tools[0];
  assert.throws(() => fixture.adapter.validateInputs('read.owner-plate', { ...inputs, unexpected: true },
    fixture.grant({ ...inputs, unexpected: true }).tools[0]), /INVALID_PARAMETER/);
  assert.throws(() => fixture.adapter.validateInputs('read.owner-plate', inputs, { ...allowed, inputs_digest: undefined }), /SCOPE_DENIED/);
  assert.equal(fixture.calls.length, 0);
  fixture.adapter.validateInputs('read.owner-plate', inputs, allowed);
  await fixture.adapter.open({ grant: signed, operation: 'read.owner-plate', inputs });
  const envelope = await fixture.adapter.read({ operation: 'read.owner-plate', inputs });
  assert.deepEqual(fixture.calls.at(-1).body.params.arguments, inputs);
  assert.deepEqual(fixture.calls.map(call => call.body.method), ['initialize', 'notifications/initialized', 'tools/list', 'tools/call']);
  const restWire = JSON.stringify({ ret_code: 0, data: { sectors: [sector] } });
  assert.deepEqual(envelope.payload.rows, marketPage(marketRestSpecs['read.owner-plate'], inputs, restWire).rows);
  assert.deepEqual(envelope.payload.rows, [{ symbol, ...sector }]);
  assert.deepEqual(envelope.payload.decimals, [{}]);
  assert.equal(envelope.payload.pagination, undefined);
  assert.ok(verify(null, Buffer.from(canonical(envelope.payload)), keys.publicKey, Buffer.from(envelope.signature, 'base64url')));
});

test('owner-plate MCP preserves optional field absence, accepts empty sectors and enforces the 600-row bound', async () => {
  const optional = await read(setup(response({ sectors: [minimal] })));
  assert.deepEqual(optional.payload.rows, [{ symbol, ...minimal }]);
  for (const field of ['sc_name', 'tc_name', 'plate_sc_name', 'plate_tc_name'])
    assert.equal(Object.hasOwn(optional.payload.rows[0], field), false);
  assert.deepEqual((await read(setup(response({ sectors: [] })))).payload.rows, []);
  const accepted = await read(setup(response({ sectors: Array.from({ length: 600 }, () => minimal) })));
  assert.equal(accepted.payload.rows.length, 600);
  const oversized = setup(response({ sectors: Array.from({ length: 601 }, () => minimal) }));
  await assert.rejects(() => read(oversized), /INVALID_PAGE/);
});

test('owner-plate MCP propagates typed provider refusals and rejects malformed sector pages', async () => {
  for (const [code, reason] of [[-3, 'INVALID_PARAMETER'], [-7, 'INVALID_SYMBOL'], [-4, 'PROVIDER_ERROR']])
    await assert.rejects(() => read(setup(camel({ ret_code: code }))), new RegExp(reason));
  for (const data of [{ sectors: null }, { sectors: [{ ...minimal, plate_type: 'INDUSTRY ' }] },
    { sectors: [{ ...minimal, sc_name: null }] }])
    await assert.rejects(() => read(setup(response(data))), /INVALID_PAGE/);
});

test('owner-plate MCP refuses selector, descriptor, mapping and budget drift before dispatch', async () => {
  const operation = 'read.owner-plate';
  const valid = setup(response({ sectors: [minimal] }));
  for (const invalid of [{ symbol: 'hk.00700' }, { symbol: '../HK.00700' }, { symbol: 'A'.repeat(33) + '.X' }, { symbol, limit: 1 }]) {
    const fixture = setup(response({ sectors: [minimal] }));
    const allowed = fixture.grant(invalid).tools[0];
    assert.throws(() => fixture.adapter.validateInputs(operation, invalid, allowed), /INVALID_PARAMETER/);
    assert.equal(fixture.calls.length, 0);
  }
  const descriptorDrift = setup(response({ sectors: [minimal] }));
  const schemaDrift = descriptorDrift.grant(inputs);
  schemaDrift.tools[0].schema_digest = '0'.repeat(64);
  await assert.rejects(() => descriptorDrift.adapter.open({ grant: schemaDrift, operation, inputs }), /SCHEMA_DRIFT/);
  assert.deepEqual(descriptorDrift.calls.map(call => call.body.method), ['initialize', 'notifications/initialized', 'tools/list']);
  const mappingDrift = setup(response({ sectors: [minimal] }));
  const mappingGrant = mappingDrift.grant(inputs);
  mappingGrant.mapping_digest = '0'.repeat(64);
  await assert.rejects(() => mappingDrift.adapter.open({ grant: mappingGrant, operation, inputs }), /MAPPING_DRIFT/);
  assert.equal(mappingDrift.calls.length, 0);
  const budgetDrift = setup(response({ sectors: [minimal] }));
  const budgetGrant = budgetDrift.grant(inputs);
  budgetGrant.cost.hard_cap_usd = 1;
  await assert.rejects(() => budgetDrift.adapter.open({ grant: budgetGrant, operation, inputs }), /BUDGET_HALT/);
  assert.equal(budgetDrift.calls.length, 0);
  for (const spec of [{ ...ownerPlateMcpSpecs[operation], tool: 'quote_plate_stock' },
    { ...ownerPlateMcpSpecs[operation], profile: 'custom' }, { tool: 'custom', rows_path: [] }])
    assert.throws(() => setup(response({ sectors: [minimal] }), spec), /INVALID_MAPPING/);
  assert.throws(() => setup(response({ sectors: [minimal] }), ownerPlateMcpSpecs[operation], 'read.plate-stocks'), /INVALID_MAPPING/);
  assert.equal(valid.calls.length, 0);
});
