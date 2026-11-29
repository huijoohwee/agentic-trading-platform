import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import { canonical, sha } from '../runtime/core.mjs';
import { createMcpMarketReadAdapter } from '../runtime/mcp-market-read.mjs';
import { marketPage, marketRestSpecs, corporateMcpSpecs } from '../runtime/moomoo-market-rest.mjs';
import { researchMcpMapping } from '../runtime/moomoo-research.mjs';
import { fixtureTransport } from './research-mcp-fixture.mjs';

const scope = { environment: 'SIMULATE', profile: 'practice', account_alias: 'fixture-splits' };
const candidate = sha('splits-example'), keys = generateKeyPairSync('ed25519');
const attestation = { key_id: 'integration', principal: 'integration', runtime: 'integration',
  privateKey: keys.privateKey.export({ format: 'pem', type: 'pkcs8' }) };
const expiry = new Date(Date.now() + 3600000).toISOString().replace(/\.\d{3}Z$/, 'Z');
const base = { schema: 'trading-provider-definition/v1', provider: 'splits-fixture', adapter_version: '1',
  adapter_digest: sha('local-splits'), source: 'PROVIDER', mode: 'account', cost: { hard_cap_usd: 0, deny_at_exhaustion: true },
  qualification: { status: 'QUALIFIED', receipt_digest: sha('local splits'), expires_utc: expiry },
  transport: { kind: 'MCP', origin: 'https://splits-fixture.invalid/mcp', protocol: researchMcpMapping.protocol } };
function setup(op, response, spec = corporateMcpSpecs[op]) {
  const mapping = { protocol: researchMcpMapping.protocol, operations: { [op]: spec } };
  const descriptor = { name: spec.tool, inputSchema: { type: 'object' } };
  const provider = { ...base, operations: [op], allowlist: [spec.tool], mapping, mapping_digest: sha(mapping), schema_digest: sha(descriptor) };
  const transport = fixtureTransport(descriptor, { structuredContent: response });
  const adapter = createMcpMarketReadAdapter({ provider, scope, candidate, token: 'local-splits-fixture', attestation, mapping, fetchImpl: transport.fetchImpl });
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
const symbol = 'HK.00700';
const splitItem = {
  dir_deci_pub_date: 1395158400, dir_deci_pub_date_str: '2014-03-19', reform_type: 'SPLIT', rate: '1->5',
  ex_date: 1400083200, ex_date_str: '2014-05-15', sm_deci_date: 1399996800, sm_deci_date_str: '2014-05-14',
  event_status: 'Plan Implementation', scheme_statement: 'Each existing share split into five subdivided shares.',
  new_par_value: 0.00002, temp_share_code: '02988', temp_share_abbr_name: 'Tencent', new_trade_unit: 100,
  shares_after_effect: 9319999970, temp_trade_begin_date: 1400083200, temp_trade_begin_date_str: '2014-05-15',
  simul_trade_begin_date: 1400083200, simul_trade_begin_date_str: '2014-05-15',
  simul_trade_end_date: 1400169600, simul_trade_end_date_str: '2014-05-16' };
const restData = { split_list: [splitItem] };

test('stock-splits MCP dispatch reuses the REST projection, preserves exact decimals, dates and trade unit, and is signed', async () => {
  const op = 'read.stock-splits', inputs = { symbol }, args = { symbol };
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
  assert.equal(row.reform_type, 'SPLIT');
  assert.equal(row.rate, '1->5');
  assert.equal(row.ex_date, 1400083200);
  assert.equal(row.ex_date_str, '2014-05-15');
  assert.equal(row.new_par_value, '0.00002');
  assert.equal(row.shares_after_effect, '9319999970');
  assert.equal(row.new_trade_unit, 100);
  assert.equal(row.simul_trade_end_date_str, '2014-05-16');
  assert.equal(envelope.payload.pagination, undefined);
});

test('stock-splits MCP keeps the optional trading windows nullable and refuses unregistered selectors and substituted mappings before any provider call', async () => {
  const op = 'read.stock-splits';
  const { temp_trade_begin_date, temp_trade_begin_date_str, simul_trade_begin_date, simul_trade_begin_date_str,
    simul_trade_end_date, simul_trade_end_date_str, ...core } = splitItem;
  const optional = setup(op, { retCode: 0, data: camel({ split_list: [core] }) });
  const signed = optional.grant({ symbol });
  await optional.adapter.open({ grant: signed, operation: op, inputs: { symbol } });
  const page = await optional.adapter.read({ operation: op, inputs: { symbol } });
  assert.equal(Object.hasOwn(page.payload.rows[0], 'temp_trade_begin_date'), false);
  assert.equal(Object.hasOwn(page.payload.rows[0], 'simul_trade_end_date_str'), false);
  assert.equal(page.payload.rows[0].reform_type, 'SPLIT');

  const { adapter, grant, calls } = setup(op, {});
  assert.throws(() => adapter.validateInputs(op, { symbol, count: 2 }, grant({ symbol, count: 2 }).tools[0]), /INVALID_PARAMETER/);
  for (const spec of [{ ...corporateMcpSpecs[op], tool: 'quote_capital_distribution' }, { tool: 'custom', rows_path: [] }])
    assert.throws(() => setup(op, {}, spec), /INVALID_MAPPING/);
  assert.throws(() => setup('read.capital-distribution', {}, corporateMcpSpecs[op]), /INVALID_MAPPING/);
  assert.equal(calls.length, 0);
});