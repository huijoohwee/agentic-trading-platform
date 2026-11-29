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

const scope = { environment: 'SIMULATE', profile: 'practice', account_alias: 'fixture-earnings' };
const candidate = sha('earnings-example'), keys = generateKeyPairSync('ed25519');
const attestation = { key_id: 'integration', principal: 'integration', runtime: 'integration',
  privateKey: keys.privateKey.export({ format: 'pem', type: 'pkcs8' }) };
const operator = generateKeyPairSync('ed25519');
const boundaryKeys = {
  operator: { role: 'operator', principal: 'operator', runtime: 'operator', publicKey: operator.publicKey.export({ format: 'pem', type: 'spki' }) },
  integration: { role: 'integration', principal: 'integration', runtime: 'integration', publicKey: keys.publicKey.export({ format: 'pem', type: 'spki' }) }
};
const expiry = new Date(Date.now() + 3600000).toISOString().replace(/\.\d{3}Z$/, 'Z');
const base = { schema: 'trading-provider-definition/v1', provider: 'earnings-fixture', adapter_version: '1',
  adapter_digest: sha('local-earnings'), source: 'PROVIDER', mode: 'account', cost: { hard_cap_usd: 0, deny_at_exhaustion: true },
  qualification: { status: 'QUALIFIED', receipt_digest: sha('local earnings'), expires_utc: expiry },
  transport: { kind: 'MCP', origin: 'https://earnings-fixture.invalid/mcp', protocol: researchMcpMapping.protocol } };
function setup(operation, response, spec = financialMcpSpecs[operation]) {
  const mapping = { protocol: researchMcpMapping.protocol, operations: { [operation]: spec } };
  const descriptor = { name: spec.tool, inputSchema: { type: 'object' } };
  const provider = { ...base, operations: [operation], allowlist: [spec.tool], mapping, mapping_digest: sha(mapping), schema_digest: sha(descriptor) };
  const transport = fixtureTransport(descriptor, { structuredContent: response });
  const adapter = createMcpMarketReadAdapter({ provider, scope, candidate, token: 'local-earnings-fixture', attestation, mapping, fetchImpl: transport.fetchImpl });
  return { adapter, calls: transport.calls, mapping, descriptor, grant(parameters) {
    return { mapping_digest: sha(mapping), cost: { hard_cap_usd: 0, deny_at_exhaustion: true, remaining_calls: 4 }, tools: [{ name: spec.tool, operation, effect: 'read', schema_digest: sha(descriptor), inputs_digest: sha(parameters) }],
      issued_utc: new Date(Date.now() - 10000).toISOString().replace(/\.\d{3}Z$/, 'Z'), expires_utc: expiry, limits: { max_calls: 4 },
      proofs: ['cost', 'rights', 'account'].map(kind => ({ kind, digest: sha(kind), expires_utc: expiry })) };
  } };
}
function signedGrant(mapping, descriptor, operation, parameters, overrides = {}) {
  const payload = { schema: 'trading-runtime-envelope/v1', kind: 'read', scope, candidate,
    principal: 'operator', runtime: 'operator', issued_utc: new Date(Date.now() - 10000).toISOString().replace(/\.\d{3}Z$/, 'Z'),
    expires_utc: expiry, nonce: 'earnings-boundary-' + operation, mapping_digest: sha(mapping),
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
const historyBase = {
  financial_type: 4, is_current: false, pub_trading_day: 1773763200000, pub_trading_day_str: '2026-03-18',
  pub_time: 1773838800, pub_time_str: '2026-03-18 21:00:00', pub_type: 2,
  predict_vola_ratio_newest: '3.3470', predict_vola_ratio_highest: '4.6640',
  predict_vola_val_newest: '18.4635', predict_vola_val_highest: '25.7935',
  option_iv_crush: '2e-05', option_strike_date_iv_crush: '24.6610',
  trading_day: 1773849600000, trading_day_str: '2026-03-19',
  open_price: '9007199254740993.1000', close_price: '507.7000', highest_price: '524.2000',
  lowest_price: '506.7000', last_close_price: '545.2000', volume: 59432769,
};
function historyGroup(year, current = false) {
  return Array.from({ length: 30 }, (_, index) => ({ ...historyBase, fiscal_year: year,
    period_text: year + '/Q4', is_current: current, schedule_delta: index - 15,
    schedule_close_price: (500 + index / 10).toFixed(4),
    ...(year === 2024 && { pub_trading_day: 1700000000000, pub_trading_day_str: '2023-11-14',
      pub_time: 1700003600, pub_time_str: '2023-11-14 21:00:00', trading_day: 1700086400000,
      trading_day_str: '2023-11-15' }) }));
}
const historyData = { records: [...historyGroup(2025, true), ...historyGroup(2024)] };
function moveGroup(year) {
  const publication = Date.UTC(year, 0, 22) / 1000;
  return [-1, 0, 1].map(offset => ({ fiscal_year: year, financial_type: 1, period_text: year + '/Q1',
    pub_trading_day: publication, pub_trading_day_str: new Date(publication * 1000).toISOString().slice(0, 10),
    pub_type: 1, price_info_index: 1, day_offset: offset,
    trading_day: publication + offset * 86400,
    trading_day_str: new Date((publication + offset * 86400) * 1000).toISOString().slice(0, 10),
    open_price: '248.238789331', close_price: '9007199254740993.1000', highest_price: '251.093485501',
    lowest_price: '244.725317122', last_close_price: '246.242498303', option_iv: '31.0950', option_hv: '15.5880',
    volume: 54641725, volume_precision: 0 }));
}
const moveData = { records: [...moveGroup(2026), ...moveGroup(2025)],
  overview_recent_period_count: 2, overview_avg_earnings_day_change_pct: '-2.5000e-03' };

async function readFixture(operation, inputs, data) {
  const fixture = setup(operation, camel({ ret_code: 0, data }));
  const grant = fixture.grant(inputs);
  fixture.adapter.validateInputs(operation, inputs, grant.tools[0]);
  await fixture.adapter.open({ grant, operation, inputs });
  return { ...fixture, envelope: await fixture.adapter.read({ operation, inputs }) };
}

test('earnings history MCP dispatch is signed, input-bound and matches the shared REST projection', async () => {
  const operation = 'read.earnings-price-history', inputs = { symbol: 'HK.00700' };
  const { adapter, grant, calls, envelope } = await readFixture(operation, inputs, historyData);
  const allowed = grant(inputs).tools[0], spec = financialMcpSpecs[operation];
  assert.deepEqual(financialMcpArguments(spec, inputs, allowed), inputs);
  assert.throws(() => adapter.validateInputs(operation, { ...inputs, count: 1 }, grant({ ...inputs, count: 1 }).tools[0]), /INVALID_PARAMETER/);
  assert.throws(() => adapter.validateInputs(operation, inputs, { ...allowed, inputs_digest: undefined }), /SCOPE_DENIED/);
  assert.deepEqual(calls.at(-1).body.params.arguments, inputs);
  assert.deepEqual(calls.map(call => call.body.method), ['initialize', 'notifications/initialized', 'tools/list', 'tools/call']);
  assert.deepEqual(envelope.payload.rows,
    marketPage(marketRestSpecs[operation], inputs, JSON.stringify({ ret_code: 0, data: historyData })).rows);
  assert.equal(envelope.payload.pagination, undefined);
  assert.ok(verify(null, Buffer.from(canonical(envelope.payload)), keys.publicKey, Buffer.from(envelope.signature, 'base64url')));
  assert.equal(envelope.payload.rows.length, 60);
  assert.equal(envelope.payload.rows[0].open_price, '9007199254740993.1000');
  assert.equal(envelope.payload.rows[0].option_iv_crush, '2e-05');
  assert.deepEqual(envelope.payload.rows.slice(0, 30).map(row => row.schedule_delta),
    Array.from({ length: 30 }, (_, index) => index - 15));
});

test('earnings move MCP dispatch preserves selectors, exact rows and the separate overview summary', async () => {
  const operation = 'read.earnings-price-move', inputs = { symbol: 'HK.00700', count: 20, overview_count: 8 };
  const { adapter, grant, calls, envelope } = await readFixture(operation, inputs, moveData);
  const allowed = grant(inputs).tools[0], spec = financialMcpSpecs[operation];
  assert.deepEqual(financialMcpArguments(spec, inputs, allowed), inputs);
  assert.throws(() => adapter.validateInputs(operation, { ...inputs, count: 0 }, grant({ ...inputs, count: 0 }).tools[0]), /INVALID_PARAMETER/);
  assert.throws(() => adapter.validateInputs(operation, { ...inputs, overview_count: 51 }, grant({ ...inputs, overview_count: 51 }).tools[0]), /INVALID_PARAMETER/);
  assert.throws(() => adapter.validateInputs(operation, inputs, { ...allowed, inputs_digest: undefined }), /SCOPE_DENIED/);
  assert.deepEqual(calls.at(-1).body.params.arguments, inputs);
  assert.deepEqual(calls.map(call => call.body.method), ['initialize', 'notifications/initialized', 'tools/list', 'tools/call']);
  const rest = marketPage(marketRestSpecs[operation], inputs, JSON.stringify({ ret_code: 0, data: moveData }));
  assert.deepEqual(envelope.payload.rows, rest.rows);
  assert.deepEqual(envelope.payload.summary, rest.summary);
  assert.equal(envelope.payload.pagination, undefined);
  assert.ok(verify(null, Buffer.from(canonical(envelope.payload)), keys.publicKey, Buffer.from(envelope.signature, 'base64url')));
  assert.equal(envelope.payload.rows.length, 6);
  assert.equal(envelope.payload.rows[0].close_price, '9007199254740993.1000');
  assert.deepEqual(envelope.payload.summary, { overview_recent_period_count: 2,
    overview_avg_earnings_day_change_pct: '-2.5000e-03' });
});

test('both earnings MCP reads enforce signed operator admission and $0 budget before dispatch', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'trading-earnings-mcp-'));
  const stores = [];
  t.after(async () => { for (const store of stores) store.close(); await rm(directory, { recursive: true, force: true }); });
  for (const [operation, inputs, data] of [
    ['read.earnings-price-history', { symbol: 'HK.00700' }, historyData],
    ['read.earnings-price-move', { symbol: 'HK.00700' }, moveData]
  ]) {
    const store = openStore(join(directory, operation + '.sqlite'));
    stores.push(store);
    const { adapter, calls, mapping, descriptor } = setup(operation, camel({ ret_code: 0, data }));
    const boundary = createMarketReadBoundary({ store, scope, candidate, keys: boundaryKeys, adapter });
    const grant = signedGrant(mapping, descriptor, operation, inputs);
    const result = await boundary({ operation, inputs, grant });
    assert.equal(result.source, 'AUTHENTICATED_ADAPTER');
    assert.deepEqual(result.rows, marketPage(marketRestSpecs[operation], inputs,
      JSON.stringify({ ret_code: 0, data })).rows);
    if (operation === 'read.earnings-price-move') assert.deepEqual(result.summary,
      marketPage(marketRestSpecs[operation], inputs, JSON.stringify({ ret_code: 0, data })).summary);
    const dispatched = calls.length;
    await assert.rejects(boundary({ operation, inputs, grant: { ...grant, signature: 'A'.repeat(86) } }), /INVALID_SIGNATURE/);
    const drifted = operation === 'read.earnings-price-history' ? { ...inputs, count: 1 } : { ...inputs, count: 2 };
    await assert.rejects(boundary({ operation, inputs: drifted, grant }), /SCOPE_DENIED/);
    const exhausted = signedGrant(mapping, descriptor, operation, inputs,
      { cost: { hard_cap_usd: 0, deny_at_exhaustion: true, remaining_calls: 3 } });
    await assert.rejects(boundary({ operation, inputs, grant: exhausted }), /BUDGET_HALT/);
    assert.equal(calls.length, dispatched);
  }
});

test('earnings MCP refuses unsafe numeric decimals before they can be silently rounded', async () => {
  for (const [operation, inputs, data] of [
    ['read.earnings-price-history', { symbol: 'HK.00700' }, { records: historyData.records.map((row, index) =>
      index === 0 ? { ...row, open_price: 9007199254740992 } : row) }],
    ['read.earnings-price-move', { symbol: 'HK.00700' }, { ...moveData,
      overview_avg_earnings_day_change_pct: 9007199254740992 }]
  ]) {
    const fixture = setup(operation, camel({ ret_code: 0, data }));
    await fixture.adapter.open({ grant: fixture.grant(inputs), operation, inputs });
    await assert.rejects(fixture.adapter.read({ operation, inputs }), /INVALID_PAGE/);
  }
});

test('earnings MCP accepts empty success and no-data but refuses malformed grouping and mapping drift', async () => {
  const history = 'read.earnings-price-history', historyInputs = { symbol: 'HK.00700' };
  const emptyHistory = await readFixture(history, historyInputs, { records: [] });
  assert.deepEqual(emptyHistory.envelope.payload.rows, []);
  const noHistory = setup(history, { retCode: -10 });
  await noHistory.adapter.open({ grant: noHistory.grant(historyInputs), operation: history, inputs: historyInputs });
  await assert.rejects(noHistory.adapter.read({ operation: history, inputs: historyInputs }), /NO_DATA/);
  for (const records of [
    historyData.records.slice(0, 29),
    historyData.records.map((row, index) => index === 0 ? { ...row, schedule_delta: -16 } : row),
    [historyData.records[0], historyData.records[30], ...historyData.records.slice(1, 30), ...historyData.records.slice(31)],
    historyData.records.map((row, index) => index === 0 ? { ...row, pub_time_str: '2026-03-18 25:00:00' } : row),
    [...historyGroup(2025, true), ...historyGroup(2024, true)]
  ]) {
    const fixture = setup(history, camel({ ret_code: 0, data: { records } }));
    await fixture.adapter.open({ grant: fixture.grant(historyInputs), operation: history, inputs: historyInputs });
    await assert.rejects(fixture.adapter.read({ operation: history, inputs: historyInputs }), /INVALID_PAGE/);
  }

  const move = 'read.earnings-price-move', moveInputs = { symbol: 'HK.00700' };
  const emptyMove = await readFixture(move, moveInputs, { records: [], overview_recent_period_count: 0,
    overview_avg_earnings_day_change_pct: '0.0000' });
  assert.deepEqual(emptyMove.envelope.payload.rows, []);
  assert.deepEqual(emptyMove.envelope.payload.summary, { overview_recent_period_count: 0,
    overview_avg_earnings_day_change_pct: '0.0000' });
  const noMove = setup(move, { retCode: -10 });
  await noMove.adapter.open({ grant: noMove.grant(moveInputs), operation: move, inputs: moveInputs });
  await assert.rejects(noMove.adapter.read({ operation: move, inputs: moveInputs }), /NO_DATA/);
  for (const data of [
    { ...moveData, records: moveData.records.map((row, index) => index === 1 ? { ...row, price_info_index: 0 } : row) },
    { ...moveData, records: moveData.records.map((row, index) => index === 2 ? { ...row, day_offset: -1 } : row) },
    { ...moveData, overview_recent_period_count: 3 },
    { records: moveData.records }
  ]) {
    const fixture = setup(move, camel({ ret_code: 0, data }));
    await fixture.adapter.open({ grant: fixture.grant(moveInputs), operation: move, inputs: moveInputs });
    await assert.rejects(fixture.adapter.read({ operation: move, inputs: moveInputs }), /INVALID_PAGE/);
  }

  for (const [operation, inputs] of [[history, historyInputs], [move, moveInputs]]) {
    const { adapter, grant, calls } = setup(operation, {});
    for (const bad of [{ ...inputs, symbol: 'hk.00700' }, { ...inputs, unexpected: true }])
      assert.throws(() => adapter.validateInputs(operation, bad, grant(bad).tools[0]), /INVALID_PARAMETER/);
    for (const spec of [{ ...financialMcpSpecs[operation], tool: 'quote_capital_distribution' }, { tool: 'custom', rows_path: [] },
      { ...financialMcpSpecs[operation], projection_digest: sha('other') }])
      assert.throws(() => setup(operation, {}, spec), /INVALID_MAPPING/);
    assert.equal(calls.length, 0);
  }
});
