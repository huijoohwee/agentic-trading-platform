import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import { canonical, sha } from '../runtime/core.mjs';
import { createMcpMarketReadAdapter } from '../runtime/mcp-market-read.mjs';
import { marketPage, marketRestSpecs, rtDataMcpSpecs } from '../runtime/moomoo-market-rest.mjs';
import { fixtureTransport } from './research-mcp-fixture.mjs';

const scope = { environment: 'SIMULATE', profile: 'practice', account_alias: 'fixture-rt-data' };
const candidate = sha('rt-data-example'), keys = generateKeyPairSync('ed25519');
const attestation = { key_id: 'integration', principal: 'integration', runtime: 'integration',
  privateKey: keys.privateKey.export({ format: 'pem', type: 'pkcs8' }) };
const expiry = new Date(Date.now() + 3600000).toISOString().replace(/\.\d{3}Z$/, 'Z');
const operation = 'read.rt-data', spec = rtDataMcpSpecs[operation];
const base = { schema: 'trading-provider-definition/v1', provider: 'rt-data-fixture', adapter_version: '1',
  adapter_digest: sha('local-rt-data'), source: 'PROVIDER', mode: 'account', cost: { hard_cap_usd: 0, deny_at_exhaustion: true },
  qualification: { status: 'QUALIFIED', receipt_digest: sha('local rt data'), expires_utc: expiry },
  transport: { kind: 'MCP', origin: 'https://rt-data-fixture.invalid/mcp', protocol: '2025-11-25' } };
function setup(response, mapped = spec, boundOperation = operation) {
  const mapping = { protocol: '2025-11-25', operations: { [boundOperation]: mapped } };
  const descriptor = { name: mapped.tool, inputSchema: { type: 'object', properties: {
    symbol: { type: 'string', maxLength: 32, pattern: '^[A-Z0-9_]+\\.[A-Za-z0-9_.\\-]+$' },
    request_section: { type: 'string', default: 'NORMAL', enum: ['NORMAL', 'FULL', 'PREMARKET', 'AFTERHOURS', 'HK_DARK', 'OVERNIGHT'] },
  }, required: ['symbol'] } };
  const provider = { ...base, operations: [boundOperation], allowlist: [mapped.tool], mapping,
    mapping_digest: sha(mapping), schema_digest: sha(descriptor) };
  const transport = fixtureTransport(descriptor, { structuredContent: response });
  const adapter = createMcpMarketReadAdapter({ provider, scope, candidate, token: 'local-rt-data-fixture',
    attestation, mapping, fetchImpl: transport.fetchImpl });
  return { adapter, calls: transport.calls, mapping, descriptor, grant(parameters) {
    return { mapping_digest: sha(mapping), cost: { hard_cap_usd: 0, deny_at_exhaustion: true, remaining_calls: 4 },
      tools: [{ name: mapped.tool, operation: boundOperation, effect: 'read', schema_digest: sha(descriptor), inputs_digest: sha(parameters) }],
      issued_utc: new Date(Date.now() - 10000).toISOString().replace(/\.\d{3}Z$/, 'Z'), expires_utc: expiry,
      limits: { max_calls: 4 }, proofs: ['cost', 'rights', 'account'].map(kind => ({ kind, digest: sha(kind), expires_utc: expiry })) };
  } };
}
const camel = value => {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(camel);
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key.replace(/_([a-z])/g, (_, letter) => letter.toUpperCase()), camel(item)]));
};
const symbol = 'HK.00700', inputs = { symbol, request_section: 'FULL' };
const point = { time: 1780450200000, open: 484, high: 484.5, low: 483.75, cur_price: 484.125,
  volume: 1355500, turnover: 656062000 };
const section = { code: symbol, name: 'TENCENT', sc_name: '腾讯控股', tc_name: '騰訊控股',
  trade_section: 'MORNING', last_close: 481.6, point_list: [point] };
const response = data => camel({ ret_code: 0, data });
const read = async (fixture, parameters = inputs) => {
  const signed = fixture.grant(parameters);
  await fixture.adapter.open({ grant: signed, operation, inputs: parameters });
  return fixture.adapter.read({ operation, inputs: parameters });
};

test('rt-data MCP binds signed symbol and session inputs, dispatches once and signs the shared REST projection', async () => {
  const data = { volume_precision: 3, section_list: [section, { ...section, trade_section: 'AFTERNOON', point_list: [] }] };
  const fixture = setup(response(data));
  const signed = fixture.grant(inputs), allowed = signed.tools[0];
  assert.throws(() => fixture.adapter.validateInputs(operation, { ...inputs, unexpected: true },
    fixture.grant({ ...inputs, unexpected: true }).tools[0]), /INVALID_PARAMETER/);
  assert.throws(() => fixture.adapter.validateInputs(operation, inputs, { ...allowed, inputs_digest: undefined }), /SCOPE_DENIED/);
  assert.equal(fixture.calls.length, 0);
  fixture.adapter.validateInputs(operation, inputs, allowed);
  await fixture.adapter.open({ grant: signed, operation, inputs });
  const envelope = await fixture.adapter.read({ operation, inputs });
  assert.deepEqual(fixture.calls.at(-1).body.params.arguments, inputs);
  assert.deepEqual(fixture.calls.map(call => call.body.method), ['initialize', 'notifications/initialized', 'tools/list', 'tools/call']);
  const restWire = JSON.stringify({ ret_code: 0, data });
  assert.deepEqual(envelope.payload.rows, marketPage(marketRestSpecs[operation], inputs, restWire).rows);
  assert.deepEqual(envelope.payload.decimals, [{}, {}]);
  assert.equal(envelope.payload.rows[0].point_list[0].raw_volume, 1355500);
  assert.equal(envelope.payload.rows[0].point_list[0].volume, '1355.500');
  assert.equal(envelope.payload.rows[0].point_list[0].time, 1780450200000);
  assert.equal(envelope.payload.rows[0].last_close, '481.6');
  assert.equal(envelope.payload.rows[1].point_list.length, 0);
  assert.equal(envelope.payload.pagination, undefined);
  assert.ok(verify(null, Buffer.from(canonical(envelope.payload)), keys.publicKey, Buffer.from(envelope.signature, 'base64url')));
});

test('rt-data MCP omits the default selector, preserves optional field absence and accepts empty results', async () => {
  const parameters = { symbol };
  const minimal = { code: symbol, name: 'TENCENT', trade_section: 'NIGHT', last_close: 481.6,
    point_list: [{ ...point, volume: 1 }] };
  const fixture = setup(response({ volume_precision: 18, section_list: [minimal] }));
  const envelope = await read(fixture, parameters);
  assert.deepEqual(fixture.calls.at(-1).body.params.arguments, parameters);
  assert.equal(envelope.payload.rows[0].request_section, 'NORMAL');
  assert.equal(Object.hasOwn(envelope.payload.rows[0], 'sc_name'), false);
  assert.equal(Object.hasOwn(envelope.payload.rows[0], 'tc_name'), false);
  assert.equal(envelope.payload.rows[0].point_list[0].volume, '0.000000000000000001');
  assert.deepEqual((await read(setup(response({ volume_precision: 0, section_list: [] })), parameters)).payload.rows, []);
});

test('rt-data MCP propagates typed refusals and rejects malformed or imprecise provider pages', async () => {
  for (const [code, reason] of [[-3, 'INVALID_PARAMETER'], [-4, 'PROVIDER_ERROR'], [-5, 'PROVIDER_ERROR'], [-6, 'PROVIDER_ERROR'], [1, 'PROVIDER_ERROR']])
    await assert.rejects(() => read(setup(camel({ ret_code: code }))), new RegExp(reason));
  for (const data of [
    { volume_precision: 19, section_list: [] },
    { volume_precision: 3, section_list: null },
    { volume_precision: 3, section_list: [{ ...section, code: 'US.AAPL' }] },
    { volume_precision: 3, section_list: [{ ...section, trade_section: 'CLOSED' }] },
    { volume_precision: 3, section_list: [{ ...section, point_list: [{ ...point, volume: -1 }] }] },
    { volume_precision: 3, section_list: [section, section] },
    { volume_precision: 3, section_list: [{ ...section, point_list: [point, point] }] },
    { volume_precision: 3, section_list: [{ ...section, last_close: 9007199254740993 }] },
    { volume_precision: 3, section_list: [{ ...section, point_list: [{ ...point, cur_price: 9007199254740993 }] }] },
  ]) await assert.rejects(() => read(setup(response(data))), /INVALID_PAGE|SECURITY_MISMATCH/);
});

test('rt-data MCP refuses selector, descriptor, mapping and budget drift before dispatch', async () => {
  for (const invalid of [{ symbol: 'hk.00700' }, { symbol: '../HK.00700' }, { symbol: 'A'.repeat(33) + '.X' },
    { ...inputs, request_section: 'normal' }, { ...inputs, request_section: 'CLOSED' }, { ...inputs, limit: 1 }]) {
    const fixture = setup(response({ volume_precision: 3, section_list: [section] }));
    const allowed = fixture.grant(invalid).tools[0];
    assert.throws(() => fixture.adapter.validateInputs(operation, invalid, allowed), /INVALID_PARAMETER/);
    assert.equal(fixture.calls.length, 0);
  }
  const schemaDrift = setup(response({ volume_precision: 3, section_list: [section] }));
  const schemaGrant = schemaDrift.grant(inputs);
  schemaGrant.tools[0].schema_digest = '0'.repeat(64);
  await assert.rejects(() => schemaDrift.adapter.open({ grant: schemaGrant, operation, inputs }), /SCHEMA_DRIFT/);
  assert.deepEqual(schemaDrift.calls.map(call => call.body.method), ['initialize', 'notifications/initialized', 'tools/list']);
  const mappingDrift = setup(response({ volume_precision: 3, section_list: [section] }));
  const mappingGrant = mappingDrift.grant(inputs);
  mappingGrant.mapping_digest = '0'.repeat(64);
  await assert.rejects(() => mappingDrift.adapter.open({ grant: mappingGrant, operation, inputs }), /MAPPING_DRIFT/);
  assert.equal(mappingDrift.calls.length, 0);
  const budgetDrift = setup(response({ volume_precision: 3, section_list: [section] }));
  const budgetGrant = budgetDrift.grant(inputs);
  budgetGrant.cost.hard_cap_usd = 1;
  await assert.rejects(() => budgetDrift.adapter.open({ grant: budgetGrant, operation, inputs }), /BUDGET_HALT/);
  assert.equal(budgetDrift.calls.length, 0);
  for (const invalid of [{ ...spec, tool: 'quote_stock_quote' }, { ...spec, profile: 'custom' }, { tool: 'custom', rows_path: [] }])
    assert.throws(() => setup(response({ volume_precision: 3, section_list: [section] }), invalid), /INVALID_MAPPING/);
  assert.throws(() => setup(response({ volume_precision: 3, section_list: [section] }), spec, 'read.candles'), /INVALID_MAPPING/);
});
