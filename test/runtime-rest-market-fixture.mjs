import { compareResearchTransports } from './research-mcp-fixture.mjs';
import { companyResearchOperations, researchMapping } from '../runtime/moomoo-research.mjs';
import { marketRestMapping, marketRestSpecs } from '../runtime/moomoo-market-rest.mjs';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { canonical, sha } from '../runtime/core.mjs';
import { openStore } from '../runtime/store.mjs';
import { createRestMarketReadAdapter } from '../runtime/rest-market-read.mjs';
import { createMarketReadBoundary } from '../runtime/market-ingestion.mjs';

export const at = '2026-11-20T15:00:00Z', now = () => Date.parse(at), candidate = sha('rest-calendar-test');
export const scope = { environment: 'SIMULATE', profile: 'practice', account_alias: 'fixture-practice' };
export const budgetScope = { environment: 'SIMULATE', profile: 'practice', account_alias: 'runtime-budget/' + sha(scope.account_alias) };
export const pairs = Object.fromEntries(['operator', 'integration'].map(role => [role, generateKeyPairSync('ed25519')]));
export const keys = Object.fromEntries(Object.entries(pairs).map(([role, pair]) => [role, {
  role, principal: role + '-fixture', runtime: role + '-fixture', publicKey: pair.publicKey.export({ type: 'spki', format: 'pem' }),
}]));
export const attestation = { key_id: 'integration', principal: 'integration-fixture', runtime: 'integration-fixture',
  privateKey: pairs.integration.privateKey.export({ type: 'pkcs8', format: 'pem' }) };
export function signed(role, kind, extra = {}) {
  const payload = { schema: 'trading-runtime-envelope/v1', kind, scope, candidate,
    principal: keys[role].principal, runtime: keys[role].runtime, issued_utc: at, expires_utc: '2026-11-20T16:00:00Z', ...extra };
  return { key_id: role, payload, signature: sign(null, Buffer.from(canonical(payload)), pairs[role].privateKey).toString('base64url') };
}
export const responseDescriptor = { ret_code: 0, ret_msg: 'success', data: { items: [] } };
export const calendarSpec = {
  tool: 'quote.earnings-calendar', method: 'GET', path: '/api/v1.0/quote/earnings-calendar', schema_digest: sha(responseDescriptor),
  input_map: { market: 'market', begin_date: 'begin_date', end_date: 'end_date', sort_type: 'sort_type', count: 'count' },
  params: { market: { required: true, enum: ['HK', 'US', 'SH', 'SZ', 'CN', 'SG', 'JP', 'AU', 'CA', 'MY'] },
    begin_date: { date: true }, end_date: { date: true },
    sort_type: { enum: ['HOT', 'MARKET_CAP', 'OPTION_VOLUME', 'IV', 'IV_RANK', 'IV_PERCENTILE', 'RT_MARKET_CAP'] },
    count: { integer: [1, 1000] } },
  window: { begin: 'begin_date', end: 'end_date', max_days: 7 },
  rows_path: ['data', 'items'],
  fields: { code: { path: ['code'] }, name: { path: ['name'] }, earnings_date: { path: ['earnings_date'] },
    earnings_timestamp: { path: ['earnings_timestamp'] }, pub_type: { path: ['pub_type'] }, period_text: { path: ['period_text'] },
    eps_actual: { path: ['eps_actual'] }, eps_predict: { path: ['eps_predict'] }, price: { path: ['price'] }, published: { path: ['published'] } },
  numeric: ['price'], integer: ['earnings_timestamp'], date: ['earnings_date'], nullable: ['eps_actual', 'eps_predict', 'period_text']
};
export const mapping = { protocol: '1.0', operations: { 'read.calendar': calendarSpec } };
export const tools = [{ operation: 'read.calendar', name: 'quote.earnings-calendar', effect: 'read', schema_digest: sha(responseDescriptor) }];
export const definition = { schema: 'trading-provider-definition/v1', provider: 'labelled-calendar-adapter', adapter_version: '1',
  transport: { kind: 'REST', origin: 'https://webapi.moomoo.com/', protocol: '1.0' }, adapter_digest: sha('adapter'),
  schema_digest: sha(responseDescriptor), mapping_digest: sha(mapping), mapping, operations: ['read.calendar'], allowlist: ['quote.earnings-calendar'],
  mode: 'account', source: 'PROVIDER', cost: { hard_cap_usd: 0, deny_at_exhaustion: true },
  qualification: { status: 'QUALIFIED', receipt_digest: sha('receipt'), expires_utc: '2026-11-20T16:00:00Z' } };
export function grant(nonce = 'grant-one', budget = nonce, overrides = {}) {
  return signed('operator', 'read', { nonce, tools, mapping_digest: sha(mapping), limits: { max_calls: 12, timeout_ms: 1000 },
    proofs: ['cost', 'rights', 'account'].map(kind => ({ kind, digest: sha(kind === 'cost' ? 'cost:' + budget : kind), expires_utc: '2026-11-20T16:00:00Z' })),
    cost: { hard_cap_usd: 0, deny_at_exhaustion: true, remaining_calls: 12 }, ...overrides });
}
export const calendarResponse = { ret_code: 0, ret_msg: 'success', data: { items: [
  { code: 'US.AAPL', name: 'Apple', earnings_date: '2026-11-19', earnings_timestamp: 1710000000000000, pub_type: 'BEFORE', period_text: '2026Q3', eps_actual: 1.2, eps_predict: 1.25, price: '100.25', published: true },
  { code: 'US.MSFT', name: 'Microsoft', earnings_date: '2026-11-20', earnings_timestamp: 1710086400000000, pub_type: 'AFTER', period_text: '2026Q3', eps_actual: null, eps_predict: 1.3, price: '200.50', published: false }
] } };
export function fakeRest({ result = calendarResponse, status = 200 } = {}) {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, method: options.method, authorization: options.headers.Authorization, body: options.body, redirect: options.redirect });
    return new Response(JSON.stringify(result), { status, headers: { 'content-type': 'application/json' } });
  };
  return { fetchImpl, calls };
}
export async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'trading-rest-'));
  const path = join(directory, 'state.sqlite'), store = openStore(path);
  t.after(async () => { store.close(); await rm(directory, { recursive: true, force: true }); });
  return { store, path };
}
export const adapterFor = (fake, edit = value => value) => createRestMarketReadAdapter({ provider: definition, token: 'fixture-token-000000',
  mapping: edit(mapping), attestation, scope, candidate, fetchImpl: fake.fetchImpl, now });
export const inputs = { market: 'US', begin_date: '2026-11-19', end_date: '2026-11-21', count: 2 };

export async function researchRead(t, operation, inputs, response, inspect = () => {}, permittedInputs = inputs) {
  const { store } = await fixture(t);
  const mapping = Object.hasOwn(companyResearchOperations, operation) || Object.hasOwn(marketRestSpecs, operation)
    ? marketRestMapping : researchMapping;
  const spec = mapping.operations[operation];
  const provider = { ...definition, mapping, mapping_digest: sha(mapping),
    operations: [operation], allowlist: [spec.tool], schema_digest: spec.schema_digest };
  const fake = fakeRest({ result: response });
  const adapter = createRestMarketReadAdapter({ provider, token: 'fixture-rest-token-000',
    mapping, attestation, scope, candidate, fetchImpl: fake.fetchImpl, now });
  const boundary = createMarketReadBoundary({ store, scope, candidate, keys, adapter, now });
  const permit = grant('research', 'research', { mapping_digest: sha(mapping),
    tools: [{ operation, name: spec.tool, effect: 'read', schema_digest: spec.schema_digest, inputs_digest: sha(permittedInputs) }] });
  try { return await compareResearchTransports(() => boundary({ operation, inputs, grant: permit }),
    { operation, inputs, permittedInputs, response, definition, restCalls: fake.calls, grant, store, scope, candidate, keys, now, attestation }); }
  finally { inspect(fake.calls); }
}

export const hk = { symbol: 'HK.00700' };
export const response = data => ({ ret_code: 0, data });
export const pageEnd = { completed: true, page_flag: '' };
