import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { researchMapping } from '../runtime/moomoo-research.mjs';
import { sha } from '../runtime/core.mjs';
import { runtimeCommand } from '../scripts/runtime.mjs';
import {
  attestation, candidate, definition, grant, hk, keys,
  pageEnd, researchRead, response, scope,
} from './runtime-rest-market-fixture.mjs';

test('company profile, dividends and shareholder disclosures preserve labels, dates and absent values', async t => {
  const profile = { field_type: 1, attribute_type: 23, name: 'Website', value: 'https://example.invalid/' };
  const title = { field_type: 2, attribute_type: 35, name: 'Description' };
  const company = await researchRead(t, 'read.financials', hk, response({ items: [profile, title] }));
  assert.deepEqual(company.rows, [profile, { ...title, value: null }]);
  const dividend = { statement: 'Fixture cash dividend', currency: 'HKD', process: 'Plan', ex_date: '2024/02/29',
    record_date: '', dividend_payable_date: '', dividend_per_share: 12 };
  const actions = await researchRead(t, 'read.corporate-actions', hk, response({ dividend_list: [dividend] }));
  assert.deepEqual(actions.rows[0], { statement: dividend.statement, currency: 'HKD', process: 'Plan',
    ex_date: '2024/02/29', record_date: null, dividend_payable_date: null });
  await assert.rejects(researchRead(t, 'read.corporate-actions', hk,
    response({ dividend_list: [{ ...dividend, ex_date: '2026/02/29' }] })), /PRECISION_UNKNOWN/);
  const holder = { name: 'Others', holder_pct: 28.3, holder_id: null, static_date_str: null };
  const holders = await researchRead(t, 'read.holders', { ...hk, period_id: 0 }, response({ main_holder: [holder] }));
  assert.deepEqual(holders.rows, [holder]);
  await assert.rejects(researchRead(t, 'read.holders', hk, response({ main_holder: [] }),
    calls => assert.equal(calls.length, 0), { symbol: 'US.AAPL' }), /SCOPE_DENIED/);
});

test('company executive and operating-efficiency reads share Gateway REST and MCP descriptors', async t => {
  const symbol = 'HK.00700';
  const background = await researchRead(t, 'read.company-executive-background', { symbol, leader_name: 'Fixture Leader' },
    response({ brief_background: 'Synthetic public biography.' }), calls => {
      assert.equal(calls[0].url, 'https://webapi.moomoo.com/api/v1.0/quote/HK.00700/company/executive-background?leader_name=Fixture+Leader');
    });
  assert.deepEqual(background.rows, [{ symbol, leader_name: 'Fixture Leader', brief_background: 'Synthetic public biography.' }]);

  const executive = { leader_name: 'Fixture Leader', display_leader_name: 'Fixture Leader', position_name: 'Director',
    leader_gender: 'Unknown', leader_age: '45', highest_education: 'Graduate', begin_date: 1609459200,
    begin_date_str: '2021-01-01', issue_date: null, issue_date_str: null, shares: '123456789012345.678900',
    annual_salary: '900000.0100', annual_salary_currency: 'HKD' };
  const executives = await researchRead(t, 'read.company-executives', { symbol },
    response({ executives: [executive] }), calls => assert.equal(calls[0].url,
      'https://webapi.moomoo.com/api/v1.0/quote/HK.00700/company/executives'));
  assert.equal(executives.rows[0].shares, '123456789012345.678900');
  assert.equal(executives.rows[0].annual_salary, '900000.0100');
  assert.equal(executives.rows[0].begin_date, 1609459200);

  const efficiency = { fiscal_year: 2025, financial_type: 7, period_text: 'FY2025', end_date: 1767139200,
    end_date_str: '2025-12-31', employee_num: 1000, employee_num_yoy: '0.1250', income_per_capita: '987654321.123456',
    income_per_capita_yoy: null, profit_per_capita: '12.3400', profit_per_capita_yoy: '0.0100',
    net_profit_per_capita: '10.0001', net_profit_per_capita_yoy: '0.0001' };
  const operating = await researchRead(t, 'read.company-operational-efficiency', { symbol, limit: 1, next_key: '1767225600',
    currency_code: 'HKD', financial_type: 7 }, { ...response({ currency_code: 'HKD', item_list: [efficiency] }),
      pagination: { has_more: true, next_key: '1767312000' } }, calls => {
      const url = new URL(calls[0].url);
      assert.equal(url.pathname, '/api/v1.0/quote/HK.00700/company/operational-efficiency');
      assert.equal(url.searchParams.get('next_key'), '1767225600');
      assert.equal(url.searchParams.get('currency_code'), 'HKD');
    });
  assert.equal(operating.rows[0].income_per_capita, '987654321.123456');
  assert.equal(operating.rows[0].income_per_capita_yoy, null);
  assert.deepEqual(operating.pagination, { completed: false, next_cursor: '1767312000', next_page_token: '1767312000' });
  await assert.rejects(researchRead(t, 'read.company-executive-background', { symbol }, response({ brief_background: 'x' })), /INVALID_PARAMETER/);
  await assert.rejects(researchRead(t, 'read.company-operational-efficiency', { symbol, limit: 101 }, response({})), /INVALID_PARAMETER/);
});

test('influencer holdings require their own response status and preserve USD estimates as supplied', async t => {
  const inputs = { influencer: 'PELOSI', sort_dir: 'DESCENDING', page_size: 1 };
  const row = { code: 'US.DEMO', name: 'Fixture', est_shares: '1,000', last_change_est_shares: '-200',
    last_change_date: '2026-11-19', percent_of_portfolio: 12.5, est_position_value: '1.2M' };
  const body = { code: 0, data: { items: [row] }, pagination: pageEnd };
  const result = await researchRead(t, 'read.influencer', inputs, body);
  assert.deepEqual(result.rows, [row]);
  assert.deepEqual(result.pagination, { completed: true, next_cursor: null });
  await assert.rejects(researchRead(t, 'read.influencer', inputs, { ...body, ret_code: -3 }), /INVALID_RESPONSE/);
  await assert.rejects(researchRead(t, 'read.influencer', inputs, { code: -3 }), /INVALID_PARAMETER/);
});

test('regional macro IDs, ETF disclosure timestamps and series cursors remain source-specific', async t => {
  const macro = await researchRead(t, 'read.macro', { region: 'SG' },
    response([{ category_name: 'Prices', name: 'Fixture index', indicator_id: 287 }]));
  assert.deepEqual(macro.rows, [{ category_name: 'Prices', name: 'Fixture index', indicator_id: '287' }]);
  const holding = { code: '', holding_name: 'Unmapped', holding_rate: 1.5 };
  const etf = await researchRead(t, 'read.etf', { symbol: 'US.SPY' }, response({ update_time: 1792071000000, items: [holding] }));
  assert.deepEqual(etf.rows, [{ ...holding, disclosure_time_ms: 1792071000000 }]);
  await assert.rejects(researchRead(t, 'read.etf', hk, response({ items: [holding] })), /SOURCE_MAPPING_REQUIRED/);
  const series = { series: 'KS.KXNFLGAME' };
  const event = { event_code: 'KS.FIXTURE', event_name: 'Fixture game' };
  const events = await researchRead(t, 'read.event-contract', series, { ...response({ events: [event] }),
    pagination: { completed: false, page_flag: 'b/=', total: 3 } });
  assert.deepEqual(events.rows, [event]);
  assert.equal(events.pagination.next_cursor, 'b/=');
  await assert.rejects(researchRead(t, 'read.event-contract', { series: 'KS/..' }, {},
    calls => assert.equal(calls.length, 0)), /INVALID_PARAMETER/);
});

test('market-wide crypto, historical valuation and unusual derivatives keep distinct units and statuses', async t => {
  const crypto = { total_market_cap: 230000, total_market_cap_change_24h: -2.1, turnover_24h: 100, turnover_24h_change_24h: 1.2 };
  assert.deepEqual((await researchRead(t, 'read.crypto-market', {}, response(crypto))).rows, [crypto]);
  await assert.rejects(researchRead(t, 'read.crypto-market', {}, response([crypto])), /INVALID_PAGE/);
  const point = { value: 12.1, plate_value: 15, time: 1780197931, time_str: '2026-05-31' };
  const valuation = await researchRead(t, 'read.valuation', { ...hk, valuation_type: 1 }, response({ valuation_type: 1,
    last_update_time: 1780200000, trend: { historical_items: [point] } }));
  assert.deepEqual(valuation.rows, [{ ...point, valuation_type: 1, last_update_time: 1780200000 }]);
  const none = { code: 1, time_range: '', content: '' };
  assert.deepEqual((await researchRead(t, 'read.derivatives', hk, response(none))).rows, [none]);
  await assert.rejects(researchRead(t, 'read.derivatives', hk, response({ ...none, code: 4 })), /SOURCE_MAPPING_REQUIRED/);
});

test('HK short interest, Stock Connect and both broker sides preserve signed integer shares exactly', async t => {
  const point = { timestamp: 1780012800000, timestamp_str: '2026-05-29', aggregated_short: '9007199254740993', aggregated_short_ratio: 4.1 };
  assert.deepEqual((await researchRead(t, 'read.short', hk, response({ items: [point] }))).rows, [point]);
  await assert.rejects(researchRead(t, 'read.short', { symbol: 'US.AAPL' }, {}, calls => assert.equal(calls.length, 0)), /UNSUPPORTED/);
  await assert.rejects(researchRead(t, 'read.short', hk, response({ items: [{ ...point, aggregated_short: 2 ** 53 }] })), /PRECISION_UNKNOWN/);
  const day = { shares: '-9007199254740993', amount: '-73.5400', rank: 10 };
  const flow = await researchRead(t, 'read.stock-connect', hk, response({ latest_daily_data: true, day }));
  assert.deepEqual(flow.rows, [{ ...day, amount: -73.54 }]);
  assert.equal(flow.decimals[0].amount, '-73.5400');
  assert.deepEqual((await researchRead(t, 'read.stock-connect', hk, response({ latest_daily_data: false }))).rows, []);
  const buy = { buy_sell_type: 1, broker_code: 'A', broker_name: 'Fixture A', net_vol: 17 };
  const sell = { buy_sell_type: 2, broker_code: 'B', broker_name: 'Fixture B', net_vol: -12 };
  const source = { data_time: 1780012800000, buy_brokers: [buy], sell_brokers: [sell] };
  const brokers = await researchRead(t, 'read.top-brokers', hk, response(source));
  assert.deepEqual(brokers.rows, [buy, sell].map(row => ({ ...row, net_vol: String(row.net_vol), data_time: source.data_time })));
  await assert.rejects(researchRead(t, 'read.top-brokers', hk, response({ ...source, sell_brokers: [buy] })), /INVALID_PAGE/);
});

test('chip prices, profit ratios and CBBC outstanding quantities survive exact projection', async t => {
  const chip = { timestamp: 1780012800, current_price: '19.3400', avg_cost: '20.000', profit_ratio: '45.10' };
  const result = await researchRead(t, 'read.chip', { symbol: 'SH.600519', ktype: 2 }, response({ items: [chip] }));
  assert.equal(result.decimals[0].current_price, '19.3400');
  assert.equal(result.rows[0].profit_ratio, 45.1);
  const cbbc = { timestamp: 1780012800, close_price: '18.05', prev_close_price: '18.00',
    bull_outstanding: '90071992547409930', bear_outstanding: 10 };
  const source = response({ currency: 'HKD', items: [cbbc] });
  const page = await researchRead(t, 'read.cbbc', hk, source);
  assert.deepEqual(page.rows, [{ ...cbbc, close_price: 18.05, prev_close_price: 18, bear_outstanding: '10', currency: 'HKD' }]);
  await assert.rejects(researchRead(t, 'read.chip', hk, response({ items: [chip, chip] })), /INVALID_PAGE/);
});

test('running gateway replays one parameter-bound headline through HTTP and MCP and refuses a changed keyword', async t => {
  const operation = 'read.news', spec = researchMapping.operations[operation];
  const expiry = new Date(Date.now() + 3600000).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const issued = new Date(Date.now() - 2000).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const provider = { ...definition, transport: { kind: 'REST', origin: 'https://research.invalid/', protocol: '1.0' },
    mapping: researchMapping, mapping_digest: sha(researchMapping), schema_digest: spec.schema_digest, operations: [operation],
    allowlist: [spec.tool], qualification: { ...definition.qualification, expires_utc: expiry } };
  const { schema: _schema, mapping: _mapping, ...base } = provider;
  const capability = { ...base, protocol: '1.0', transport: 'REST' }, audience = 'local-research-fixture-audience-0000';
  const directory = await mkdtemp(join(tmpdir(), 'research-http-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const config = { schema: 'trading-runtime-config/v1', candidate, scope, database: 'research.sqlite', keys,
    viewer_token: 'local-research-fixture-viewer-000000', providers: [provider],
    provider_credentials: { [provider.provider]: { token: 'local-research-fixture-token', attestation } },
    gateway: { audience_token: audience, capabilities: [capability] } };
  const path = join(directory, 'config.json');
  await writeFile(path, JSON.stringify(config), { mode: 0o600 });
  const network = globalThis.fetch;
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (new URL(url).hostname === '127.0.0.1') return network(url, options);
    assert.equal(String(url), 'https://research.invalid/api/v1.0/news/search?keyword=example');
    calls.push(options.method);
    return Response.json(response({ items: [{ news_id: 'H1', source: 'Fixture', news_type: 'REPORT',
      title: 'Fixture headline', publish_time: 1795490000000, content: 'PRIVATE BODY' }] }));
  });
  const server = await runtimeCommand(['gateway', path, '0']);
  t.after(() => new Promise(resolve => server.close(resolve)));
  async function post(route, body) {
    const result = await fetch('http://127.0.0.1:' + server.address().port + route, { method: 'POST',
      headers: { Authorization: 'Bearer ' + audience, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal(result.ok, true);
    return result.json();
  }
  const parameters = { keyword: 'example' };
  const permit = grant('headline-http', 'headline-http', { issued_utc: issued, expires_utc: expiry, mapping_digest: provider.mapping_digest,
    proofs: ['cost', 'rights', 'account'].map(kind => ({ kind, digest: sha(kind), expires_utc: expiry })),
    cost: { hard_cap_usd: 0, deny_at_exhaustion: true, remaining_calls: 24 },
    tools: [{ operation, name: spec.tool, effect: 'read', schema_digest: spec.schema_digest, inputs_digest: sha(parameters) }] });
  const request = { contract_version: '1', capability_digest: sha(capability), operation, scope, request_id: 'headline-request',
    inputs: { ...parameters, grant: permit }, deadline_utc: new Date(Date.now() + 60000).toISOString().replace(/\.\d{3}Z$/, 'Z') };
  const result = await post('/api/gateway', request);
  assert.equal(result.status, 'OK', JSON.stringify(result.error));
  assert.equal(result.data.rows[0].news_id, 'H1');
  assert.equal(Object.hasOwn(result.data.rows[0], 'content'), false);
  const replay = await post('/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: operation, arguments: request } });
  assert.deepEqual(replay.result.structuredContent, result);
  const refusal = await post('/api/gateway', { ...request, request_id: 'changed-keyword', inputs: { grant: permit, keyword: 'changed' } });
  assert.equal(refusal.status, 'REFUSED');
  assert.equal(refusal.error.code, 'UNAUTHORIZED');
  assert.deepEqual(calls, ['GET']);
});

test('option chains bind contract owner, expiry interval, standard and signed query inputs', async t => {
  const op = 'read.option-chain';
  const parameters = { ...hk, start: '2026-04-01', end: '2026-06-01', filter_standard: 'STANDARD' };
  const contract = { code: 'HK.TCH260528C230000', stock_owner: hk.symbol, strike_time: '2026-05-28',
    strike_price: '230.000', lot_size: 100, option_type: 'CALL', expiration_cycle: 'MONTH', option_standard_type: 'STANDARD' };
  const chain = (row = contract) => response({ option_chain: [row] });
  const zeroCalls = calls => assert.equal(calls.length, 0);
  const result = await researchRead(t, op, parameters, chain(), calls => {
    const url = new URL(calls[0].url);
    assert.equal(url.pathname, '/api/v1.0/quote/HK.00700/option-chain');
    assert.equal(url.searchParams.get('end'), parameters.end);
  });
  assert.equal(result.rows[0].strike_price, 230);
  assert.equal(result.decimals[0].strike_price, '230.000');
  for (const wrong of [{ stock_owner: 'HK.00001' }, { strike_time: '2026-06-02' }, { option_standard_type: 'NON_STANDARD' }]) {
    await assert.rejects(researchRead(t, op, parameters, chain({ ...contract, ...wrong })), /SOURCE_MAPPING_REQUIRED/);
  }
  await assert.rejects(researchRead(t, op, { ...parameters, end: '2026-03-01' }, chain(), zeroCalls), /INVALID_PARAMETER/);
  await assert.rejects(researchRead(t, op, { ...parameters, index_option_type: 1002 }, chain(), zeroCalls), /INVALID_PARAMETER/);
  await assert.rejects(researchRead(t, op, { ...parameters, symbol: 'SG.DEMO' }, chain(), zeroCalls), /UNSUPPORTED/);
  await assert.rejects(researchRead(t, op, { ...parameters, start: '' }, chain(), zeroCalls, parameters), /SCOPE_DENIED/);
  const many = Array.from({ length: 21 }, (_, day) => ({ ...contract, strike_time: '2026-05-' + String(day + 1).padStart(2, '0') }));
  await assert.rejects(researchRead(t, op, parameters, response({ option_chain: many })), /INVALID_PAGE/);
});

test('expiry lookup preserves expired dates, filters cycles and accepts empty results', async t => {
  const op = 'read.option-expiries';
  const parameters = { symbol: 'JP.N225', index_option_type: 2001, filter_expiration_cycles: 'MONTH,QUARTERLY' };
  const expiry = { strike_time: '2026-05-28', option_expiry_date_distance: -2, expiration_cycle: 'MONTH' };
  const body = response({ expiration_list: [expiry] });
  const result = await researchRead(t, op, parameters, body,
    calls => assert.equal(new URL(calls[0].url).searchParams.get('index_option_type'), '2001'));
  assert.deepEqual(result.rows, [expiry]);
  await assert.rejects(researchRead(t, op, { ...parameters, filter_expiration_cycles: 'WEEK' }, body), /SOURCE_MAPPING_REQUIRED/);
  await assert.rejects(researchRead(t, op, { ...parameters, filter_expiration_cycles: 'MONTH,BOGUS' }, body,
    calls => assert.equal(calls.length, 0)), /INVALID_PARAMETER/);
  assert.deepEqual((await researchRead(t, op, { ...hk, filter_expiration_cycles: '' }, { ret_code: -10 })).rows, []);
});

test('option trade Greeks retain zero and absent values, source price strings and the full opaque cursor', async t => {
  const op = 'read.option-events', filter = { option_market: 'US_SECURITY', code: 'US.DEMO', page_size: 1 };
  const fill = { option: 'US.DEMO261218C100000', owner: 'US.DEMO', fill_timestamp: 1795490000000123,
    strike_timestamp: 1797638400000000, price: '3.07000', strike_price: '100.00', bid_price: '3.000', delta: 0, theta: -0.025 };
  const cursor = 'a+/='.repeat(64);
  const body = (event = fill) => ({ ...response({ events: [event] }), pagination: { page_flag: cursor, completed: false, total: 2 } });
  const result = await researchRead(t, op, filter, body());
  assert.deepEqual([result.rows[0].delta, result.rows[0].theta, result.rows[0].rho, result.rows[0].ask_price], [0, -0.025, null, null]);
  assert.equal(result.decimals[0].price, fill.price);
  assert.equal(result.pagination.next_cursor, cursor);
  const end = { ...response({ events: [] }), pagination: { ...pageEnd, total: 2 } };
  const next = await researchRead(t, op, { ...filter, page_flag: cursor }, end,
    calls => assert.equal(new URL(calls[0].url).searchParams.get('page_flag'), cursor));
  assert.equal(next.pagination.next_cursor, null);
  await assert.rejects(researchRead(t, op, filter, body({ ...fill, price: 3.07 })), /PRECISION_UNKNOWN/);
  await assert.rejects(researchRead(t, op, filter, body({ ...fill, owner: 'US.OTHER' })), /SOURCE_MAPPING_REQUIRED/);
  await assert.rejects(researchRead(t, op, { option_market: 'HK_SECURITY' }, body()), /SOURCE_MAPPING_REQUIRED/);
  await assert.rejects(researchRead(t, op, { ...filter, page_flag: cursor }, end,
    calls => assert.equal(calls.length, 0), filter), /SCOPE_DENIED/);
});

test('financial statements keep reported periods, nested amounts, percentages and source precision', async t => {
  const op = 'read.financial-statements';
  const line = { field_id: 1, display_name: 'Fixture revenue', value_type: 'amount',
    data: '9007199254740993.000', yoy: '0.00', qoq: null };
  const ratio = { field_id: 2, display_name: 'Fixture margin', value_type: 'percent', data: 12.375, yoy: 0 };
  const report = { date_time: 1774886400000, fiscal_year: '2026', financial_type: '1', structure: 5,
    structure_name: 'NORMAL_HK', period_text: '2026/Q1', currency_code: 'CNY', accounting_standards: 'IAS',
    auditor_report: '', item_list: [{ ...line, private_attachment: 'discard' }, ratio] };
  const cursor = 'a+/='.repeat(250);
  const body = (reports, page = { has_more: true, next_key: cursor }) =>
    ({ ...response({ report_list: reports }), pagination: page });
  const failBeforeCall = calls => assert.equal(calls.length, 0);
  const parameters = { ...hk, currency_code: 'CNY', limit: 1, statement_type: 1, financial_type: 1 };
  for (const type of [1, 2, 3, 4]) {
    const fixture = { ...report, accounting_standards: type === 4 ? '' : 'IAS' };
    const result = await researchRead(t, op, { ...parameters, statement_type: type }, body([fixture]), calls => {
      const url = new URL(calls[0].url);
      assert.equal(url.pathname, '/api/v1.0/quote/HK.00700/financials/statements');
      assert.equal(url.searchParams.get('statement_type'), String(type));
    });
    assert.deepEqual(result.rows[0], { ...fixture, item_list: [line, { ...ratio, qoq: null }] });
    assert.deepEqual(result.pagination, { completed: false, next_cursor: cursor });
  }
  const final = await researchRead(t, op, { ...parameters, next_key: cursor }, body([], { has_more: false, next_key: '' }),
    calls => assert.equal(new URL(calls[0].url).searchParams.get('next_key'), cursor));
  assert.deepEqual(final.pagination, { completed: true, next_cursor: null });
  assert.deepEqual((await researchRead(t, op, { ...hk, financial_type: 10 }, { ret_code: -10 })).rows, []);
  for (const patch of [{ currency_code: 'USD' }, { financial_type: '7' }])
    await assert.rejects(researchRead(t, op, parameters, body([{ ...report, ...patch }])), /SOURCE_MAPPING_REQUIRED/);
  for (const patch of [{ data: 2 ** 53 }, { data: '12%' }, { yoy: false }])
    await assert.rejects(researchRead(t, op, parameters, body([{ ...report, item_list: [{ ...line, ...patch }] }])), /PRECISION_UNKNOWN/);
  await assert.rejects(researchRead(t, op, parameters, body([{ ...report, item_list: {} }])), /INVALID_PAGE/);
  await assert.rejects(researchRead(t, op, parameters, body([report, report])), /INVALID_PAGE/);
  await assert.rejects(researchRead(t, op, { ...parameters, next_key: cursor }, body([report])), /INVALID_PAGE/);
  for (const patch of [{ limit: 51 }, { currency_code: 'Cny' }, { financial_type: 8 }, { statement_type: 5 }])
    await assert.rejects(researchRead(t, op, { ...parameters, ...patch }, {}, failBeforeCall), /INVALID_PARAMETER/);
  await assert.rejects(researchRead(t, op, { ...parameters, next_key: cursor }, {}, failBeforeCall, parameters), /SCOPE_DENIED/);
});

test('CFTC positioning preserves exact signed contracts and report totals across pages', async t => {
  const op = 'read.futures-positions', inputs = { symbol: 'US.CLmain', report_type: 'TOTAL', page_size: 1 };
  const row = { report_time: 1795478400, variety: 'Fixture crude', long: '9007199254740993', short: 87,
    spread: '0', net: '-87', net_change_weekly: -2, open_interest_change_rate_weekly: '-0.050' };
  const body = { ...response({ items: [row], total: 2 }), pagination: { completed: false, page_flag: '1' } };
  const result = await researchRead(t, op, inputs, body, calls => assert.match(calls[0].url, /US.CLmain\/future\/position-analysis/));
  assert.deepEqual(result.rows[0], { ...row, short: '87', net_change_weekly: '-2', open_interest: null, open_interest_change_weekly: null });
  assert.deepEqual(result.pagination, { completed: false, next_cursor: '1', total: 2 });
  await assert.rejects(researchRead(t, op, inputs, { ...body, data: { total: 'example', items: [row] } }), /INVALID_PAGE/);
  await assert.rejects(researchRead(t, op, inputs, { ...body, data: { total: 1, items: [{ ...row, long: 2 ** 53 }] } }), /PRECISION_UNKNOWN/);
  await assert.rejects(researchRead(t, op, { ...inputs, page_size: 101 }, {}, calls => assert.equal(calls.length, 0)), /INVALID_PARAMETER/);
});

test('futures seasonality keeps the historical mean and timestamp-only observations', async t => {
  const op = 'read.futures-seasonality', inputs = { symbol: 'US.CLmain', period: 'MONTH' };
  const price = { timestamp: 1795478400, close: '-37.630', prev_close: '0.000' }, empty = { timestamp: 1795564800 };
  const series = [{ year: 2020, points: [price] }, { points: [empty] }];
  const result = await researchRead(t, op, inputs, response({ items: series }));
  assert.deepEqual(result.rows, [series[0], { year: null, points: [{ ...empty, close: null, prev_close: null }] }]);
  await assert.rejects(researchRead(t, op, inputs, response({ items: [series[0], series[0]] })), /INVALID_PAGE/);
  await assert.rejects(researchRead(t, op, inputs, response({ items: [{ year: 0, points: 'example' }] })), /INVALID_PAGE/);
  await assert.rejects(researchRead(t, op, { ...inputs, period: 'DAY' }, {}, calls => assert.equal(calls.length, 0), inputs), /SCOPE_DENIED/);
});

test('futures correlations bind the related series and apply page size and total to points per future', async t => {
  const op = 'read.futures-correlation', inputs = { symbol: 'US.CLmain', related_codes: 'US.GCmain,US.ESmain', page_size: 1 };
  const point = { timestamp: 1795478400, correlation: '-1.0000' };
  const series = inputs.related_codes.split(',').map(related_code => ({ code: inputs.symbol, related_code, points: [point] }));
  const body = items => ({ ...response({ items, total: 1 }), pagination: pageEnd });
  const result = await researchRead(t, op, inputs, body(series));
  assert.deepEqual(result.rows, series);
  assert.deepEqual(result.pagination, { completed: true, next_cursor: null, total: 1 });
  for (const value of ['1.000000000000000001', '-10.01e-1', '1e400']) {
    await assert.rejects(researchRead(t, op, inputs, body([{ ...series[0], points: [{ ...point, correlation: value }] }])), /INVALID_PAGE/);
  }
  const tiny = { ...point, correlation: '1e-300' };
  assert.deepEqual((await researchRead(t, op, inputs, body([{ ...series[0], points: [tiny] }]))).rows[0].points, [tiny]);
  await assert.rejects(researchRead(t, op, inputs, body([{ ...series[0], points: [point, point] }])), /INVALID_PAGE/);
  await assert.rejects(researchRead(t, op, inputs, body([{ ...series[0], related_code: 'US.OTHER' }])), /SOURCE_MAPPING_REQUIRED/);
  await assert.rejects(researchRead(t, op, inputs, body([series[0], series[0]])), /INVALID_PAGE/);
  await assert.rejects(researchRead(t, op, { ...inputs, related_codes: 'US.A,US.B,US.C,US.D,US.E' }, {},
    calls => assert.equal(calls.length, 0)), /INVALID_PARAMETER/);
  await assert.rejects(researchRead(t, op, { ...inputs, page_flag: '1' }, {}, calls => assert.equal(calls.length, 0), inputs), /SCOPE_DENIED/);
  assert.deepEqual((await researchRead(t, op, inputs, { ret_code: -10 })).rows, []);
});

test('signed stock screen sends one fixed read-only POST and preserves the terminal page', async t => {
  const inputs = { market: 'HK', factors: ['price_to_book'], limit: 1 };
  const response = { ret_code: 0, data: { items: [{ code: 'HK.00700', name: 'Example', results: [{ result_type: 2, res: { ival: '125000' } }] }] },
    pagination: { total: 1, has_more: false, next_key: '-1' } };
  const page = await researchRead(t, 'read.stock-screen', inputs, response, ([call]) => {
    assert.deepEqual([call.method, call.url, call.redirect], ['POST', 'https://webapi.moomoo.com/api/v1.0/quote/stock-screen', 'error']);
    assert.deepEqual(JSON.parse(call.body), { screen_queries: [{ simple_field_query: { simple_field: 1, screen_value_list: [1] } }],
      retrieve_queries: [{ simple_property: { name: 2304 } }], limit: 1 });
  });
  assert.deepEqual(page.rows[0].factors, [{ factor: 'price_to_book', raw: '125000', value: '1.25000' }]);
  assert.deepEqual(page.pagination, { total: 1, completed: true, next_cursor: null });
  await assert.rejects(researchRead(t, 'read.stock-screen', { ...inputs, next_key: '3' }, response,
    calls => assert.equal(calls.length, 0), inputs), /SCOPE_DENIED/);
});
