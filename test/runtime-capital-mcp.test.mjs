import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import { canonical, sha } from '../runtime/core.mjs';
import { createMcpMarketReadAdapter } from '../runtime/mcp-market-read.mjs';
import { marketPage, marketRestSpecs, capitalMcpSpecs } from '../runtime/moomoo-market-rest.mjs';
import { researchMcpMapping } from '../runtime/moomoo-research.mjs';
import { fixtureTransport } from './research-mcp-fixture.mjs';

const scope = { environment: 'SIMULATE', profile: 'practice', account_alias: 'fixture-capital' };
const candidate = sha('capital-example'), keys = generateKeyPairSync('ed25519');
const attestation = { key_id: 'integration', principal: 'integration', runtime: 'integration',
  privateKey: keys.privateKey.export({ format: 'pem', type: 'pkcs8' }) };
const expiry = new Date(Date.now() + 3600000).toISOString().replace(/\.\d{3}Z$/, 'Z');
const base = { schema: 'trading-provider-definition/v1', provider: 'capital-fixture', adapter_version: '1',
  adapter_digest: sha('local-capital'), source: 'PROVIDER', mode: 'account', cost: { hard_cap_usd: 0, deny_at_exhaustion: true },
  qualification: { status: 'QUALIFIED', receipt_digest: sha('local capital'), expires_utc: expiry },
  transport: { kind: 'MCP', origin: 'https://capital-fixture.invalid/mcp', protocol: researchMcpMapping.protocol } };
function setup(op, response, spec = capitalMcpSpecs[op]) {
  const mapping = { protocol: researchMcpMapping.protocol, operations: { [op]: spec } };
  const descriptor = { name: spec.tool, inputSchema: { type: 'object' } };
  const provider = { ...base, operations: [op], allowlist: [spec.tool], mapping, mapping_digest: sha(mapping), schema_digest: sha(descriptor) };
  const transport = fixtureTransport(descriptor, { structuredContent: response });
  const adapter = createMcpMarketReadAdapter({ provider, scope, candidate, token: 'local-capital-fixture', attestation, mapping, fetchImpl: transport.fetchImpl });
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
const symbol = 'HK.00700', time = 1780469195226, flowTime = time - 1000;
const distribution = Object.fromEntries(['in', 'out'].flatMap(side =>
  ['super', 'big', 'mid', 'small'].map(size => ['capital_' + side + '_' + size, '9007199254740993.1000'])));

test('capital MCP dispatch reuses the REST projection, preserves exact amounts and millisecond timestamps, and is signed', async () => {
  for (const [op, inputs, args, restData, pagination] of [
    ['read.capital-distribution', { symbol }, { symbol }, { ...distribution, update_time: time }, null],
    ['read.capital-flow-history', { symbol, period_type: 'WEEK', count: 2 }, { symbol, period_type: 'WEEK', count: 2 },
      { flow_list: [{ capital_flow_item_time: flowTime, in_flow: '-9007199254740993.1000', main_in_flow: '-3.000',
        super_in_flow: '1.000', big_in_flow: '-4.000', mid_in_flow: '0', sml_in_flow: '-2.00', main_deal_ratio: '0.5000' }], next_time: flowTime },
      { has_more: true }],
  ]) {
    const wire = { retCode: 0, data: camel(restData), ...(pagination && { pagination: camel(pagination) }) };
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
    const restWire = JSON.stringify({ ret_code: 0, data: restData, ...(pagination && { pagination }) });
    assert.deepEqual(envelope.payload.rows, marketPage(marketRestSpecs[op], inputs, restWire).rows);
    assert.ok(verify(null, Buffer.from(canonical(envelope.payload)), keys.publicKey, Buffer.from(envelope.signature, 'base64url')));
    if (op === 'read.capital-distribution') {
      assert.equal(envelope.payload.rows[0].capital_in_super, '9007199254740993.1000');
      assert.equal(envelope.payload.rows[0].update_time, time);
    } else {
      assert.equal(envelope.payload.rows[0].in_flow, '-9007199254740993.1000');
      assert.equal(envelope.payload.rows[0].capital_flow_item_time, flowTime);
      assert.equal(envelope.payload.pagination.next_time, flowTime);
      assert.equal(envelope.payload.pagination.completed, false);
    }
  }
});

test('capital MCP refuses the REST-only cursor, unregistered selectors and substituted mappings before any provider call', () => {
  const op = 'read.capital-flow-history', inputs = { symbol, period_type: 'DAY', next_time: time };
  const { adapter, grant, calls } = setup(op, {});
  assert.throws(() => adapter.validateInputs(op, inputs, grant(inputs).tools[0]), /INVALID_PARAMETER/);
  assert.throws(() => adapter.validateInputs(op, { symbol, period_type: 'DAY', count: 0 }, grant({ symbol, period_type: 'DAY', count: 0 }).tools[0]), /INVALID_PARAMETER/);
  for (const spec of [{ ...capitalMcpSpecs[op], tool: 'quote_capital_flow' }, { tool: 'custom', rows_path: [] }])
    assert.throws(() => setup(op, {}, spec), /INVALID_MAPPING/);
  assert.throws(() => setup('read.capital-distribution', {}, capitalMcpSpecs[op]), /INVALID_MAPPING/);
  assert.equal(calls.length, 0);
});