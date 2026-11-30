import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { canonical, sha } from '../runtime/core.mjs';
import { createRestMarketReadAdapter } from '../runtime/rest-market-read.mjs';
import { marketRestMapping, marketRestSpecs } from '../runtime/moomoo-market-rest.mjs';
import { openStore } from '../runtime/store.mjs';
import { createMarketReadBoundary } from '../runtime/market-ingestion.mjs';
import { readBudgetScope, reserveHistoryRead } from '../runtime/read-budget.mjs';
import { runtimeCommand } from '../scripts/runtime.mjs';
import { readResearchPage } from '../src/research-page.mjs';
import { buildMoomooMarketRequest, describeMoomooArk, describeMoomooRanking } from 'agentic-gateway/connectors/moomoo-market-rest';
import { arkTools } from '../src/moomoo-research-tools.mjs';

const scope = { environment: 'SIMULATE', profile: 'practice', account_alias: 'fixture-market-rest' };
const candidate = sha('market-rest-fixture'), operator = generateKeyPairSync('ed25519'), integration = generateKeyPairSync('ed25519');
const keys = Object.fromEntries(Object.entries({ operator, integration }).map(([role, pair]) => [role, {
  role, principal: role, runtime: role, publicKey: pair.publicKey.export({ type: 'spki', format: 'pem' }),
}]));
const attestation = { key_id: 'integration', principal: 'integration', runtime: 'integration',
  privateKey: integration.privateKey.export({ type: 'pkcs8', format: 'pem' }) };
const utc = time => new Date(time).toISOString().replace(/\.\d{3}Z$/, 'Z');
const expires = utc(Date.now() + 3600000), mapping = marketRestMapping;
const operationList = Object.keys(marketRestSpecs), origin = 'https://webapi.moomoo.com/';
const provider = { schema: 'trading-provider-definition/v1', provider: 'market-rest-fixture', adapter_version: '1',
  adapter_digest: sha('market-rest-adapter'), schema_digest: sha(marketRestSpecs), mapping_digest: sha(mapping), mapping,
  operations: operationList, allowlist: operationList.map(op => marketRestSpecs[op].tool), source: 'PROVIDER', mode: 'account',
  transport: { kind: 'REST', origin, protocol: '1.0' }, cost: { hard_cap_usd: 0, deny_at_exhaustion: true },
  qualification: { status: 'QUALIFIED', receipt_digest: sha('fixture-qualification'), expires_utc: expires } };

test('each native market REST method, origin, route and operation are pinned', () => {
  const adapter = p => createRestMarketReadAdapter({ provider: p, token: 'fixture-token-market-rest', attestation, scope, candidate, mapping: p.mapping });
  assert.throws(() => adapter({ ...provider, transport: { ...provider.transport, origin: 'https://example.invalid/' } }), /INVALID_MAPPING/);
  for (const delta of [{ path: '/api/v1.0/accounts/order' }, { method: 'GET' }, { tool: 'quote_rt_ticker' }, { pin_inputs: false }]) {
    const map = { ...mapping, operations: { 'read.depth': { ...marketRestSpecs['read.depth'], ...delta } } };
    assert.throws(() => adapter({ ...provider, mapping: map, mapping_digest: sha(map) }), /INVALID_MAPPING/);
  }
});

test('signed ingestion preserves Gateway metadata and summary for the offline ARK page', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'trading-market-context-'));
  const store = openStore(join(dir, 'state.sqlite'));
  t.after(async () => { store.close(); await rm(dir, { recursive: true, force: true }); });
  const issue = (role, kind, extra) => {
    const time = Date.now(), pair = role === 'operator' ? operator : integration;
    const payload = { schema: 'trading-runtime-envelope/v1', kind, scope, candidate,
      principal: role, runtime: role, issued_utc: utc(time - 1000), expires_utc: utc(time + 60000), ...extra };
    return { key_id: role, payload, signature: sign(null, Buffer.from(canonical(payload)), pair.privateKey).toString('base64url') };
  };
  for (const [index, operation] of ['read.ark-active-transaction', 'read.ark-fund-return-rate'].entries()) {
    const tool = arkTools[operation], descriptor = describeMoomooArk(tool), toolGrant = {
      operation, name: tool, schema_digest: marketRestSpecs[operation].schema_digest, effect: 'read' };
    const row = Object.fromEntries(descriptor.field_names.filter(name => descriptor.fields[name]?.source !== 'input' &&
      !descriptor.optional_fields.includes(name)).map(name => [name,
      descriptor.decimal_text.includes(name) ? '1.2300' : descriptor.date.includes(name) ? '2026-11-24'
        : descriptor.integers.includes(name) ? 1 : 'Fixture ' + name]));
    const fields = names => Object.fromEntries((names ?? []).map(name => [name,
      descriptor.decimal_text.includes(name) ? '2.3400' : descriptor.date.includes(name) ? '2026-11-24'
        : descriptor.integers.includes(name) ? 2 : 'Fixture ' + name]));
    const metadata = fields(descriptor.metadata_fields), summary = fields(descriptor.summary_fields);
    const grant = issue('operator', 'read', { nonce: 'ark-context-' + index, tools: [toolGrant],
      limits: { max_calls: 3, timeout_ms: 1000 }, cost: { hard_cap_usd: 0, deny_at_exhaustion: true, remaining_calls: 3 },
      proofs: ['cost', 'rights', 'account'].map(kind => ({ kind, digest: sha(kind + index), expires_utc: utc(Date.now() + 60000) })) });
    const response = { rows: [row], decimals: [{}], ...(descriptor.pagination && { pagination: { completed: true, next_cursor: null, total: 1 } }),
      ...(descriptor.metadata_fields && { metadata }),
      ...(descriptor.summary_fields && { summary }), market_request: { request_id: 'fixture' } };
    const adapter = {
      open: async ({ grant: signedGrant }) => issue('integration', 'read-capabilities', { tools: signedGrant.tools, calls: 1 }),
      read: async () => issue('integration', 'provider-market-page', { operation,
        schema_digest: toolGrant.schema_digest, response_digest: sha('ark-wire-' + index), observed_utc: utc(Date.now()),
        source_event: 'market-ark-fixture-' + index, ...response }),
    };
    const boundary = createMarketReadBoundary({ store, scope, candidate, keys, adapter });
    const result = await boundary({ operation, inputs: {}, grant });
    assert.deepEqual(result.metadata, descriptor.metadata_fields ? metadata : undefined);
    assert.deepEqual(result.summary, descriptor.summary_fields ? summary : undefined);
    const saved = await readResearchPage({ status: 'OK', ledger_revision: 1, at: Date.now(),
      provenance: { provider: 'moomoo-fixture', source: 'PROVIDER', operation }, data: { ...result, at: Date.now() } });
    assert.deepEqual(saved.metadata, descriptor.metadata_fields ? metadata : undefined);
    assert.deepEqual(saved.summary, descriptor.summary_fields ? summary : undefined);
  }
});

test('history quota reservations share a durable provider-user pool across local aliases and refresh after pending calls', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'trading-history-pool-'));
  const path = join(dir, 'state.sqlite'), store = openStore(path), second = openStore(path);
  t.after(async () => { store.close(); second.close(); await rm(dir, { recursive: true, force: true }); });
  const firstAlias = readBudgetScope(scope), secondAlias = readBudgetScope({ ...scope, account_alias: 'other-alias' });
  const symbol = 'HK.00700', start = Date.UTC(2026, 10, 24), pool = sha('one-provider-user');
  const rights = { kind: 'rights', scope: 'quote:read', symbol, display: true, private_ledger: true };
  const cost = { kind: 'cost', digest: sha('history-call-allowance') };
  const quota = { kind: 'history-quota', symbol, pool_digest: pool, observed_utc: utc(start),
    active_target: false, remaining_targets: 1, deny_at_exhaustion: true };
  const grant = (change = {}, permission = rights) => ({ proofs: [permission, cost, { ...quota, ...change }],
    cost: { remaining_calls: 6 }, limits: { max_calls: 3, timeout_ms: 1000 }, expires_utc: utc(start + 60000) });
  assert.equal(reserveHistoryRead(store, firstAlias, grant(), symbol, start), start + 1000);
  assert.throws(() => reserveHistoryRead(second, secondAlias, grant(), symbol, start), /BUDGET_HALT/);
  assert.equal(second.read(secondAlias).revision, 0);
  assert.throws(() => reserveHistoryRead(second, secondAlias, grant({ observed_utc: utc(start - 1000) }), symbol, start), /STALE_EVIDENCE/);
  // An active target consumes calls, but takes no further target slot. Its in-flight window also counts.
  reserveHistoryRead(second, secondAlias, grant({ active_target: true }), symbol, start + 500);
  assert.throws(() => reserveHistoryRead(store, firstAlias, grant({ observed_utc: utc(start + 1000) }), symbol, start + 2000), /STALE_EVIDENCE/);
  const fresh = { observed_utc: utc(start + 2000) };
  assert.throws(() => reserveHistoryRead(second, secondAlias, grant(fresh, { ...rights, private_ledger: false }), symbol, start + 2000), /SCOPE_DENIED/);
  assert.throws(() => reserveHistoryRead(second, secondAlias, grant({ ...fresh, symbol: 'US.DIA' }), symbol, start + 2000), /MISSING_ADMISSION_PROOF/);
  reserveHistoryRead(store, firstAlias, grant(fresh), symbol, start + 2000);
  assert.equal(store.read(firstAlias).telemetry[cost.digest].calls, 6);
  assert.equal(second.read(secondAlias).telemetry[cost.digest].calls, 3);
});

test('running gateway signs current and historical market REST reads, replays them across inbound interfaces and preserves exact saved values', async t => {
  const { schema, mapping: definitions, transport, ...identity } = provider;
  const capability = { ...identity, transport: transport.kind, protocol: transport.protocol };
  const audience = 'fixture-market-rest-local-gateway-audience';
  const dir = await mkdtemp(join(tmpdir(), 'trading-market-rest-')), path = join(dir, 'config.json');
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(path, JSON.stringify({ schema: 'trading-runtime-config/v1', scope, candidate, keys,
    database: 'state.sqlite', viewer_token: 'fixture-market-rest-local-viewer-secret', providers: [provider],
    provider_credentials: { [provider.provider]: { transports: { REST: { token: 'fixture-market-rest-credential', attestation } } } },
    gateway: { audience_token: audience, capabilities: [capability] } }), { mode: 0o600 });
  const symbol = 'HK.00700', time = 1780469195226;
  const token = 'ab'.repeat(24), history = 'read.candle-history', pool = sha('shared historic slot observation');
  const historyInputs = { symbol, start: '2026-06-03', end: '2026-06-04', ktype: 110, count: 1 };
  const observation = utc(Date.now() - 2000);
  const historicBar = { time_key: time, date: 20260603, time_zone: 480, open: 344, high: 346, low: 343, close: '345.0000',
    volume: '9007199254740993', turnover: '34500.0' };
  const distribution = Object.fromEntries(['in', 'out'].flatMap(side =>
    ['super', 'big', 'mid', 'small'].map(size => ['capital_' + side + '_' + size, '9007199254740993.1000'])));
  const flowTime = time - 1000;
  const historySchedule = { financial_type: 4, is_current: false, pub_trading_day: 1773763200000,
    pub_trading_day_str: '2026-03-18', pub_time: 1773838800, pub_time_str: '2026-03-18 21:00:00', pub_type: 2,
    predict_vola_ratio_newest: '3.3470', predict_vola_ratio_highest: '4.6640', predict_vola_val_newest: '18.4635',
    predict_vola_val_highest: '25.7935', option_iv_crush: '2e-05', option_strike_date_iv_crush: '24.6610',
    trading_day: 1773849600000, trading_day_str: '2026-03-19', open_price: '9007199254740993.1000',
    close_price: '507.7000', highest_price: '524.2000', lowest_price: '506.7000', last_close_price: '545.2000',
    volume: 59432769 };
  const earningsHistoryGroup = (year, current = false) => Array.from({ length: 30 }, (_, index) => ({
    ...historySchedule, fiscal_year: year, period_text: year + '/Q4', is_current: current,
    schedule_delta: index - 15, schedule_close_price: (500 + index / 10).toFixed(4),
    ...(year === 2024 && { pub_trading_day: 1700000000000, pub_trading_day_str: '2023-11-14',
      pub_time: 1700003600, pub_time_str: '2023-11-14 21:00:00', trading_day: 1700086400000,
      trading_day_str: '2023-11-15' }) }));
  const earningsHistoryData = { records: [...earningsHistoryGroup(2025, true), ...earningsHistoryGroup(2024)] };
  const earningsMoveGroup = year => {
    const publication = Date.UTC(year, 0, 22) / 1000;
    return [-1, 0, 1].map(offset => ({ fiscal_year: year, financial_type: 1, period_text: year + '/Q1',
      pub_trading_day: publication, pub_trading_day_str: new Date(publication * 1000).toISOString().slice(0, 10),
      pub_type: 1, price_info_index: 1, day_offset: offset, trading_day: publication + offset * 86400,
      trading_day_str: new Date((publication + offset * 86400) * 1000).toISOString().slice(0, 10),
      open_price: '248.238789331', close_price: '9007199254740993.1000', highest_price: '251.093485501',
      lowest_price: '244.725317122', last_close_price: '246.242498303', option_iv: '31.0950', option_hv: '15.5880',
      volume: 54641725, volume_precision: 0 }));
  };
  const earningsMoveData = { records: [...earningsMoveGroup(2026), ...earningsMoveGroup(2025)],
    overview_recent_period_count: 2, overview_avg_earnings_day_change_pct: '-2.5000e-03' };
  const estimate = (year, quarter, period, actual, consensus, analysts = 12) => ({ fiscal_year: year,
    fiscal_quarter: quarter, period_str: period, actual_value: actual, consensus_mean: consensus,
    num_analysts: analysts, currency: 'HKD' });
  const estimatesData = { period_type: 'QUARTERLY', currency: 'HKD', historical_estimates: [
    estimate(2025, 4, '2025/Q4', '9007199254740993.1000', '-2.5000e-03', 0),
    estimate(2025, 3, '2025/Q3', '12.3400', '13.4500', 8)],
    future_estimates: [estimate(2026, 1, '2026/Q1', '14.0000', '15.1250'),
      estimate(2026, 2, '2026/Q2', '16.0000', '17.2500', 21)] };
  const earningsCardData = { fiscal_year: 2026, period: 'Q4', currency_code: 'HKD', publish_time: 1794790400000,
    publish_type: 'AFTER_HOURS', scheme: 'https://example.com/earnings/2026-q4',
    highlights_content: 'Revenue expanded while margins improved.\nGuidance remains unchanged.',
    performance_insights: ['Revenue exceeded the company forecast.', 'Operating profit improved year over year.'],
    indicators: [
      { indicator_type: 'OPERATING_REVENUE', actual_value: '123.4500', actual_yoy: 12.345678901234567,
        predict_value: '120.0000', predict_yoy: 10.25, last_year_actual_value: '109.8700',
        surprise_diff: '3.4500', surprise_pct: 2.332673303408927, surprise_label: 'BEAT', is_only_predict: false },
      { indicator_type: 'BASIC_EPS', actual_value: '5.1250', actual_yoy: -1.25, predict_value: '5.0000', predict_yoy: 0.125,
        last_year_actual_value: '5.1905', surprise_diff: '0.1250', surprise_pct: 2.5, surprise_label: 'BEAT', is_only_predict: false },
    ] };
  const jpSymbol = 'JP.7203';
  const jpProgressItem = (fyEnd, period, rate) => ({ fy_end: fyEnd, period_type: period,
    actual_value: '1,200.00', progress_rate: rate, initial_company_forecast: '1,000.00',
    latest_company_forecast: '1,150.00', analyst_consensus: '1,180.00' });
  const jpProgressData = { currency_code: 'JPY',
    overview: { fy_end: 202603, ordinary_profit: '1,234.50', performance_rate: 75.12345678901234,
      announcement_date: '2026-05-12' },
    current_progress_rate: { fy_end: 202603, sales_progress_rate: 80.125, op_progress_rate: 75.5,
      rp_progress_rate: 76.25, np_progress_rate: 74.75 },
    sales_items: [jpProgressItem(202603, 1, 80.125), jpProgressItem(202603, 2, 81.25)],
    operating_profit_items: [jpProgressItem(202603, 1, 75.5)], ordinary_profit_items: [], net_profit_items: [] };
  const jpRevisedData = { currency_code: 'JPY', items: [
    { announcement_date: '2026-05-12', fy_end: 202603, data_type: 'COMPANY_FORECAST', sales_value: '1,200.00',
      sales_revised_type: 'UP', op_value: '123.40', op_revised_type: 'UP',
      rp_value: '120.00', rp_revised_type: 'NOT_REVISED', np_value: '80.00', np_revised_type: 'DOWN' },
    { announcement_date: '2026-02-10', fy_end: 202603, data_type: 'COMPANY_ACTUAL', sales_value: '1,180.00',
      sales_revised_type: 'FIRST', op_value: '120.00', op_revised_type: 'FIRST',
      rp_value: '118.00', rp_revised_type: 'FIRST', np_value: '79.00', np_revised_type: 'FIRST' },
  ] };
  const cases = [
    ['read.dividend-calendar', { market: 'US', date: '2026-06-03', page_size: 1, page_flag: 'a/1' }, 'GET',
      'dividend-calendar?market=US&date=2026-06-03&page_size=1&page_flag=a%2F1', null,
      { items: [{ code: 'US.AAPL', name: 'Example', statement: 'USD 0.1000', ex_date: '2026-06-03',
        record_date: '', dividend_payable_date: '2026-07-01' }] }],
    ['read.dividend-statistics', { symbol, annual_count: 2 }, 'GET',
      symbol + '/corporate-actions/dividend-statistics?annual_count=2', null,
      { dividend_count: 42, dividend_yield_ttm: 1.2345678901234567, payout_ratio_lfy: '25.5000', distribution_frequency: 4,
        recent_dividend: { statement: 'USD 0.2500 per share', ex_date: '2026-11-10', payable_date: '2026-11-20',
          pub_date: '2026-10-30', ex_date_timestamp: 1794806400 },
        next_dividend: { statement: 'USD 0.2750 per share', ex_date: '2027-02-10', payable_date: '2027-02-20', pub_date: '2027-01-30' },
        annual_dividends: [
          { year: '2026', annual_dividend_per_share: '9007199254740993.1000', annual_dividend_yield: '2e-05', currency: 'USD' },
          { year: '2025', annual_dividend_per_share: '1.1250', annual_dividend_yield: '2.2500', currency: 'USD' },
        ] }],
    ['read.revenue-breakdown', { symbol, date: 20251231, financial_type: 1, currency_code: 'HKD' }, 'GET',
      symbol + '/financials/revenue-breakdown?date=20251231&financial_type=1&currency_code=HKD', null,
      { period: '2025/FY', currency_code: 'HKD',
        breakdown_list: [
          { type: 1, item_list: [{ name: 'Product A', main_oper_income: '9007199254740993.1000', ratio: '62.5000' }] },
          { type: 4, item_list: [{ name: 'Region A', main_oper_income: '123456789.0000', ratio: '37.5000' }] }],
        screen_date_list: [{ date: 20251231, period_text: '2025/FY', financial_type: 1 },
          { date: 20241231, period_text: '2024/FY', financial_type: 1 }] }],
    ['read.financial-estimates', { symbol, estimate_type: 'EPS_GAAP', period_type: 'QUARTERLY', hist_count: 2, fut_count: 2 }, 'GET',
      symbol + '/financials/estimate?estimate_type=EPS_GAAP&period_type=QUARTERLY&hist_count=2&fut_count=2', null, estimatesData],
    ['read.owner-plate', { symbol }, 'GET', symbol + '/owner-plate', null, { sectors: [
      { name: '富途控股', sc_name: '富途控股', tc_name: '富途控股', plate_code: 'US.LIST2517',
        plate_name: 'Popular Chinese Concept Stocks', plate_sc_name: '热门中概股', plate_tc_name: '熱門中概股', plate_type: 'CONCEPT' },
      { name: '富途控股', plate_code: 'US.LIST2260', plate_name: '资本市场', plate_type: 'INDUSTRY' },
    ] }],
    ['read.rt-data', { symbol, request_section: 'FULL' }, 'GET', symbol + '/rt-data?request_section=FULL', null,
      { volume_precision: 3, section_list: [
        { code: symbol, name: 'TENCENT', sc_name: '腾讯控股', tc_name: '騰訊控股', trade_section: 'MORNING', last_close: '481.600',
          point_list: [{ time, open: '484.000', high: '484.500', low: '483.750', cur_price: '484.125000000000000001',
            volume: 1355500, turnover: '656062000.0000' }] },
        { code: symbol, name: 'TENCENT', trade_section: 'AFTERNOON', last_close: '481.600', point_list: [] },
      ] }],
    ['read.earnings-card', { symbol, currency_code: 'HKD' }, 'GET',
      symbol + '/financials/earnings-card?currency_code=HKD', null, earningsCardData],
    ['read.jp-performance-progress', { symbol: jpSymbol }, 'GET',
      jpSymbol + '/financials/jp-performance-progress', null, jpProgressData],
    ['read.jp-performance-revised', { symbol: jpSymbol }, 'GET',
      jpSymbol + '/financials/jp-performance-revised', null, jpRevisedData],
    ['read.earnings-price-history', { symbol }, 'GET',
      symbol + '/financials/earnings-price-history', null, earningsHistoryData],
    ['read.earnings-price-move', { symbol, count: 2, overview_count: 2 }, 'GET',
      symbol + '/financials/earnings-price-move?count=2&overview_count=2', null, earningsMoveData],
    ['read.economic-calendar', { begin_date: '2026-06-03', star: 3, page_size: 1 }, 'GET',
      'economic-calendar/list?begin_date=2026-06-03&star=3&page_size=1', null,
      { items: [{ article_id: '1000200030004000', item_type: 'ECONOMIC_DATA', title: 'Release', timestamp: Math.floor(time / 1000),
        country: 'US', star: 3, previous: '0.1200%', actual: '' }] }],
    ['read.economic-calendar-hot', { limit: 2, next_key: 'next/+2', date: '20260603', timezone: 'Asia/Shanghai' }, 'GET',
      'economic-calendar/hot?limit=2&next_key=next%2F%2B2&date=20260603&timezone=Asia%2FShanghai', null,
      [{ event_text: 'CPI year over year', previous: '0.1200%', predictive: '0.1300%', announce: '0.1250%', star: 3,
        event_time: Math.floor(time / 1000), country: 1, currency: 'USD', unit: '%', unique_id: 123456789,
        detail_url: 'https://example.com/events/123456789' }]],
    ['read.economic-calendar-search', { keyword: 'CPI inflation', search_type: 2, limit: 2, next_key: 'next/+2', time_order_type: 1 }, 'GET',
      'economic-calendar/search?keyword=CPI+inflation&search_type=2&limit=2&next_key=next%2F%2B2&time_order_type=1', null,
      [{ event_text: 'CPI year over year', previous: '0.1200%', predictive: '0.1300%', announce: '0.1250%', star: 3,
        event_time: Math.floor(time / 1000), country: 1, currency: 'USD', unit: '%', unique_id: 123456789,
        detail_url: 'https://example.com/events/123456789' }]],
    ['read.plate-stocks', { symbol: 'HK.LIST2517', valuation_type: 2, next_key: '1', limit: 2, sort_type: 'desc', sort_id: 'valuation' }, 'GET',
      'valuation/plate-stocks?symbol=HK.LIST2517&valuation_type=2&next_key=1&limit=2&sort_type=desc&sort_id=valuation', null,
      { stock_list: [{ symbol, name: 'Tencent', sc_name: '腾讯控股', tc_name: '騰訊控股', valuation_val: '9007199254740993.1000',
        forward_value: '-2.5000e-03', valuation_percentile: '12.345678901234567', market_cap: '987654321.0000' }] }],
    ['read.capital-distribution', { symbol }, 'GET', symbol + '/capital-distribution', null, { ...distribution, update_time: time }],
    ['read.capital-flow-history', { symbol, period_type: 'WEEK', count: 2, next_time: time }, 'GET',
      symbol + '/capital-flow/history?period_type=WEEK&count=2&next_time=' + time, null,
      { flow_list: [{ capital_flow_item_time: flowTime, in_flow: '-9007199254740993.1000', main_in_flow: '-3.000',
        super_in_flow: '1.000', big_in_flow: '-4.000', mid_in_flow: '0', sml_in_flow: '-2.00', main_deal_ratio: '0.5000' }], next_time: flowTime }],
    ['read.market-state', { symbols: [symbol, 'CC.BTCUSD'], is_need_crypto_multi_broker: true }, 'POST', 'market-state',
      { code_list: [symbol, 'CC.BTCUSD'], is_need_crypto_multi_broker: true }, { market_state_list: [
        { code: symbol, market_state: 'AFTERNOON' }, { code: 'CC.BTCUSD', market_state: 'TRADING', broker_id: 1 },
        { code: 'CC.BTCUSD', market_state: 'REST', broker_id: 2 }] }],
    ['read.trading-days', { market: 'HK', start: '2025-12-22', end: '2025-12-24' }, 'GET',
      'trading-days?market=HK&start=2025-12-22&end=2025-12-24', null,
      { trading_days: [{ time: '2025-12-24', trade_date_type: 'MORNING', trade_second: 14400 }] }],
    [history, historyInputs, 'GET', symbol + '/history-kline?start=2026-06-03&end=2026-06-04&ktype=110&num=1', null,
      { kline_list: [historicBar], volume_precision: 3, next_time: time }],
    ['read.ticker', { symbol }, 'POST', 'stock-quote', { code_list: [symbol] }, { quote_list: [{ code: symbol, name: 'Example', last_price: '345.600',
      data_time: time, data_date: '2026-06-03', volume: '9007199254740993' }] }],
    ['read.depth', { symbol, count: 2 }, 'POST', 'order-book', { code: symbol, num: 2 }, [{ code: symbol, name: 'Example',
      books: ['A', 'B'].map(exchange => ({ exchange, exchange_data_time_ms: time, order_volume_precision: 2, bid_flag: 1, ask_flag: 0,
        bid_list: [{ price: '345.5000', volume: 1280, order_count: 2 }], ask_list: [] })) }]],
    ['read.tape', { symbol, count: 2, period: ['NORMAL', 'AFTER'] }, 'GET', symbol + '/rt-ticker?num=2&period=NORMAL&period=AFTER', null,
      { code: symbol, volume_precision: 0, ticker_list: ['7647056964060558023', '7647056964060558022'].map(sequence => ({ sequence, time,
        price: '465.800', volume: 100, turnover: 46580, ticker_direction: 'SELL', period_type: 'NORMAL', tick_type: 'LATE' })) }],
    ['read.candles', { symbol, count: 1, ktype: 26, autype: 0 }, 'GET', symbol + '/cur-kline?num=1&ktype=26&autype=0', null,
      { kline_list: [{ code: symbol, date: 20260603, time_key: time, open_price: '345.50', high_price: 346, low_price: 344,
        close_price: '345.000', volume: 100, turnover: '34500.00' }] }],
  ];
  for (const [region, code, requestType] of [['us', 'US.NEW', 11], ['cn', 'SH.601077', 1],
    ['my', 'BMS.MYIPO007', 9], ['sg', 'SG.1V2', 10], ['jp', 'JP.7203', null]]) {
    const inputs = requestType === null ? {} : { request_type: requestType };
    const price = ['cn', 'my'].includes(region) ? 'ipo_price' : 'ipo_price_min';
    cases.push(['read.ipo-' + region, inputs, 'GET', 'ipo-list/' + region + (requestType === null ? '' : '?request_type=' + requestType),
      null, [{ code, name: 'Fixture', [price]: '9007199254740993.1000', is_user_applied: true }]]);
  }
  const rankings = {
    'top-movers': { market: 'US' }, 'us-pre-market': {}, 'us-after-hours': {}, 'us-overnight': {},
    'period-change': { market: 'SH' }, dividend: { market: 'US', rank_type: 'HIGH_YIELD' },
    'high-dividend-soe': {}, 'earnings-beat': { market: 'HK', beat_type: 'EPS' }, 'short-selling': { market: 'US' },
  };
  for (const [name, selectors] of Object.entries(rankings)) {
    const op = 'read.rank-' + name, inputs = { ...selectors, page_flag: 'prior/1', page_size: 1 };
    const fields = describeMoomooRanking(marketRestSpecs[op].tool);
    const row = Object.fromEntries([...fields.textFields.map(key => [key, '1.2000']),
      ...fields.decimalFields.map(key => [key, '-9007199254740993.1000']), ...fields.integerFields.map(key => [key, 17])]);
    row.code = (selectors.market ?? (name === 'high-dividend-soe' ? 'HK' : 'US')) + '.ABC';
    row.name = 'Fixture';
    cases.push([op, inputs, 'GET', 'rank/' + name + '?' + new URLSearchParams(inputs), null, { items: [row] }]);
  }
  for (const [op, tool] of Object.entries(arkTools)) {
    const descriptor = describeMoomooArk(tool), inputs = descriptor.symbol_path ? { symbol: 'US.AAPL' } : {};
    for (const [name, rule] of Object.entries(descriptor.params)) {
      if (name === 'page_size') inputs[name] = 1;
      else if (name === 'page_flag') inputs[name] = 'prior/1';
      else if (rule.enum) inputs[name] = rule.enum[0];
      else if (rule.integer) inputs[name] = rule.integer[0];
      else if (rule.boolean) inputs[name] = true;
      else if (rule.string) inputs[name] = 'fixture';
    }
    const row = {};
    for (const name of descriptor.field_names) {
      if (descriptor.fields[name]?.source === 'input' || descriptor.optional_fields.includes(name)) continue;
      row[name] = descriptor.decimal_text.includes(name) ? '9007199254740993.1000'
        : descriptor.date.includes(name) ? '2026-11-24'
          : descriptor.integers.includes(name) ? 17 : 'Fixture ' + name;
    }
    const context = names => Object.fromEntries(names.map(name => [name,
      descriptor.decimal_text.includes(name) ? name === 'max_abs_value_change' ? '12.3400' : '9007199254740993.1000'
        : descriptor.date.includes(name) ? '2026-11-24'
          : descriptor.integers.includes(name) ? 17 : 'Fixture ' + name]));
    const data = descriptor.single_row ? { ...row }
      : descriptor.groups ? { increased: [row], decreased: [] }
        : { items: [row] };
    if (descriptor.metadata_fields) Object.assign(data, context(descriptor.metadata_fields));
    if (descriptor.summary_fields) Object.assign(data, context(descriptor.summary_fields));
    const expected = buildMoomooMarketRequest(tool, inputs);
    cases.push([op, inputs, 'GET', expected.path.replace(/^\/api\/v1\.0\/quote\//, ''), null, data]);
  }
  cases.push(['read.indicator-backtest', { symbol: 'US.AAPL', indicator_id: 7, polarity: 'OVER_BOUGHT', period: 'MINUTE_1' },
    'GET', 'US.AAPL/indicator-backtest?indicator_id=7&polarity=OVER_BOUGHT&period=MINUTE_1', null,
    { occurs_total: 12, occurs_up: 8, occurs_down: 4, probability_up: 'BACKTEST_PROB_UP', probability_down: 'BACKTEST_PROB_DOWN',
      avg_change_pct: 'BACKTEST_AVG', max_up_pct: 'BACKTEST_MAX_UP', max_down_pct: 'BACKTEST_MAX_DOWN' }]);
  cases.push(['read.indicator-polarity', { symbol: 'US.AAPL', period: 'HOUR_1' },
    'GET', 'US.AAPL/indicator-polarity?period=HOUR_1', null,
    { overall_score: 'POLARITY_SCORE', update_time: 1792915200123, items: [
      { indicator_id: 1, indicator_name: 'RSI', polarity: 'OVER_SOLD', values: ['POLARITY_VALUE_1', 'POLARITY_VALUE_2'] },
      { indicator_id: 15, indicator_name: 'MACD', polarity: 'NEUTRAL', values: [] },
    ] }]);
  const calls = [], network = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', (url, options) => {
    if (new URL(url).hostname === '127.0.0.1') return network(url, options);
    const entry = cases.find(x => url === origin + 'api/v1.0/quote/' + x[3]);
    calls.push({ url, method: options.method, body: options.body && JSON.parse(options.body), token: options.headers.Authorization, redirect: options.redirect });
    let wire = JSON.stringify({ ret_code: 0, data: entry?.[5], ...((entry?.[0].startsWith('read.rank-') || Object.hasOwn(arkTools, entry?.[0]) || ['read.dividend-calendar', 'read.economic-calendar'].includes(entry?.[0])) &&
      { pagination: { total: 2, completed: false, page_flag: Object.hasOwn(arkTools, entry?.[0]) ? 'next/2' : 'next/2' } }), ...(entry?.[0] === 'read.capital-flow-history' && { pagination: { has_more: true } }), ...(entry?.[0] === history && { pagination: { has_more: true, next_page_token: token } }) }).replace(/"(764705696406055802[23]|-?9007199254740993\.1000)"/g, '$1');
    if (['read.plate-stocks', 'read.economic-calendar-hot', 'read.economic-calendar-search'].includes(entry?.[0]))
      wire = wire.replace(/\}$/, ',"pagination":' + JSON.stringify({ ...(entry[0] === 'read.plate-stocks' && { total: 100 }),
        has_more: true, next_key: entry[0] === 'read.plate-stocks' ? '2' : 'next/3' }) + '}');
    if (entry?.[0] === 'read.earnings-card') wire = wire
      .replace('"actual_yoy":12.345678901234567', '"actual_yoy":9007199254740993.1000')
      .replace('"predict_yoy":10.25', '"predict_yoy":-1.2500e-03')
      .replace('"surprise_pct":2.332673303408927', '"surprise_pct":2.875000000000000001');
    if (entry?.[0] === 'read.indicator-backtest') wire = wire
      .replace('"BACKTEST_PROB_UP"', '66.666666666666666667').replace('"BACKTEST_PROB_DOWN"', '33.333333333333333333')
      .replace('"BACKTEST_AVG"', '1.234567890123456789').replace('"BACKTEST_MAX_UP"', '9.876543210987654321')
      .replace('"BACKTEST_MAX_DOWN"', '-4.321098765432109876');
    if (entry?.[0] === 'read.indicator-polarity') wire = wire.replace('"POLARITY_SCORE"', '-12.34567890123456789')
      .replace('"POLARITY_VALUE_1"', '20.123456789012345678').replace('"POLARITY_VALUE_2"', '30.000000000000000001');
    if (entry?.[0] === 'read.jp-performance-progress') wire = wire
      .replace('"performance_rate":75.12345678901234', '"performance_rate":75.123400000000000001')
      .replace('"progress_rate":80.125', '"progress_rate":80.125000000000000001')
      .replace('"sales_progress_rate":80.125', '"sales_progress_rate":80.125000000000000001')
      .replace('"op_progress_rate":75.5', '"op_progress_rate":75.500000000000000001')
      .replace('"rp_progress_rate":76.25', '"rp_progress_rate":76.250000000000000001')
      .replace('"np_progress_rate":74.75', '"np_progress_rate":74.750000000000000001');
    return new Response(wire, { headers: { 'content-type': 'application/json' } });
  });
  const server = await runtimeCommand(['gateway', path, '0']); t.after(() => new Promise(resolve => server.close(resolve)));
  const post = async (route, body) => {
    const reply = await fetch('http://127.0.0.1:' + server.address().port + route, { method: 'POST', body: JSON.stringify(body),
      headers: { Authorization: 'Bearer ' + audience, 'Content-Type': 'application/json' } });
    assert.ok(reply.ok); return reply.json();
  };
  function request(operation, id, parameters, digest, quotaChanges = {}) {
    const spec = marketRestSpecs[operation];
    const payload = { schema: 'trading-runtime-envelope/v1', kind: 'read', scope, candidate, principal: 'operator', runtime: 'operator',
      issued_utc: utc(Date.now() - 2000), expires_utc: expires, nonce: id, mapping_digest: provider.mapping_digest,
      tools: [{ operation, name: spec.tool, schema_digest: spec.schema_digest, effect: 'read', ...(digest && { inputs_digest: digest }) }],
      limits: { max_calls: 3, timeout_ms: 10000 }, proofs: ['cost', 'rights', 'account'].map(kind =>
        ({ kind, digest: sha(kind + operation), expires_utc: expires })), cost: { hard_cap_usd: 0, deny_at_exhaustion: true, remaining_calls: 3 } };
    if (operation === history) {
      Object.assign(payload.proofs.find(p => p.kind === 'rights'), { scope: 'quote:read', symbol, private_ledger: true, display: true });
      payload.proofs.push({ kind: 'history-quota', symbol, pool_digest: pool, observed_utc: observation, digest: sha('quota evidence'),
        active_target: false, remaining_targets: 1, deny_at_exhaustion: true, expires_utc: expires, ...quotaChanges });
      payload.cost.remaining_calls = 12;
    }
    const grant = { key_id: 'operator', payload, signature: sign(null, Buffer.from(canonical(payload)), operator.privateKey).toString('base64url') };
    return { contract_version: '1', scope, operation, request_id: id, capability_digest: sha(capability),
      inputs: { ...parameters, grant }, deadline_utc: utc(Date.now() + 60000) };
  }
  const pages = {};
  for (const [op, inputs, method, path, body, data] of cases) {
    const before = calls.length;
    for (const [suffix, args, digest] of [['-missing', inputs, null], ['-changed', inputs, sha({ ...inputs, account: 'other' })],
      ['-extra', { ...inputs, account: 'other' }, sha({ ...inputs, account: 'other' })]]) {
      const refused = await post('/api/gateway', request(op, op + suffix, args, digest)); assert.equal(refused.status, 'REFUSED');
    }
    assert.equal(calls.length, before);
    if (op === history) {
      for (const [name, change] of [['absent', { kind: 'unrelated' }], ['wrong-target', { symbol: 'US.QQQ' }],
        ['no-slots', { remaining_targets: 0 }], ['expired', { expires_utc: utc(Date.now() - 5000) }]]) {
        const refused = await post('/api/gateway', request(op, op + name, inputs, sha(inputs), change));
        assert.equal(refused.status, 'REFUSED');
      }
      assert.equal(calls.length, before);
    }
    const admitted = request(op, op, inputs, sha(inputs)), result = await post('/api/gateway', admitted);
    assert.equal(result.status, 'OK', op + ': ' + JSON.stringify(result.error)); assert.equal(result.data.cost.tool_calls, 1);
    const replay = await post('/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: op, arguments: admitted } });
    assert.deepEqual(replay.result.structuredContent, result); assert.equal(calls.length, before + 1);
    assert.deepEqual(calls.at(-1), { url: origin + 'api/v1.0/quote/' + path, method,
      body: body ?? undefined, token: 'Bearer fixture-market-rest-credential', redirect: 'error' });
    let display;
    try { display = await readResearchPage(replay); } catch (error) {
      throw Error(op + ': ' + error.message + '; projected context=' + JSON.stringify(replay.result.structuredContent.data.metadata), { cause: error });
    }
    if (op.startsWith('read.ipo-')) {
      assert.deepEqual(display.rows[0], { code: data[0].code, name: 'Fixture',
        [op === 'read.ipo-cn' || op === 'read.ipo-my' ? 'ipo_price' : 'ipo_price_min']: '9007199254740993.1000' });
    }
    pages[op] = display.rows;
    if (op.startsWith('read.rank-')) {
      assert.deepEqual(display.pagination, { completed: false, cursor: 'next/2', total: 2 });
      assert.equal(display.rows[0].code, cases.find(entry => entry[0] === op)[5].items[0].code);
      const { decimalFields, integerFields } = describeMoomooRanking(marketRestSpecs[op].tool);
      for (const key of decimalFields) assert.equal(display.rows[0][key], '-9007199254740993.1000');
      for (const key of integerFields) assert.equal(display.rows[0][key], '17');
    }
    if (['read.dividend-calendar', 'read.economic-calendar'].includes(op)) {
      assert.deepEqual(display.pagination, { completed: false, cursor: 'next/2', total: 2 });
      if (op === 'read.dividend-calendar') assert.equal(display.rows[0].statement, 'USD 0.1000');
      else assert.equal(display.rows[0].previous, '0.1200%');
    }
    if (Object.hasOwn(arkTools, op)) {
      const descriptor = describeMoomooArk(arkTools[op]);
      const attested = replay.result.structuredContent.data.market_attestation?.header;
      assert.equal(display.rows.length, 1, op);
      for (const field of descriptor.decimal_text) {
        if (Object.hasOwn(display.rows[0], field)) assert.equal(display.rows[0][field], '9007199254740993.1000', op + ' ' + field);
      }
      if (descriptor.symbol_path) assert.equal(display.rows[0].symbol, inputs.symbol);
      if (descriptor.groups) assert.equal(display.rows[0].direction, 'INCREASED');
      if (descriptor.metadata_fields) {
        assert.deepEqual(Object.keys(display.metadata).sort(), descriptor.metadata_fields.slice().sort());
        assert.deepEqual(display.metadata, attested.metadata, op + ' metadata must come from the signed page');
      }
      if (descriptor.summary_fields) {
        assert.deepEqual(Object.keys(display.summary).sort(), descriptor.summary_fields.slice().sort());
        assert.deepEqual(display.summary, attested.summary, op + ' summary must come from the signed page');
      }
      assert.deepEqual(display.pagination, descriptor.pagination ? { completed: false, cursor: 'next/2', total: 2 } : null);
    }
    if (op === 'read.earnings-price-history') {
      assert.equal(display.rows.length, 60);
      assert.equal(display.rows.filter(row => row.is_current).length, 30);
      for (const start of [0, 30]) assert.deepEqual(display.rows.slice(start, start + 30).map(row => row.schedule_delta),
        Array.from({ length: 30 }, (_, index) => index - 15));
      assert.equal(display.rows[0].open_price, '9007199254740993.1000');
      assert.equal(display.rows[0].option_iv_crush, '2e-05');
      assert.equal(display.pagination, null);
    }
    if (op === 'read.earnings-price-move') {
      assert.equal(display.rows.length, 6);
      assert.deepEqual(display.rows.map(row => row.price_info_index), [1, 1, 1, 1, 1, 1]);
      assert.deepEqual(display.rows.map(row => row.day_offset), [-1, 0, 1, -1, 0, 1]);
      assert.equal(display.rows[0].close_price, '9007199254740993.1000');
      assert.deepEqual(display.summary, { overview_recent_period_count: 2,
        overview_avg_earnings_day_change_pct: '-2.5000e-03' });
      assert.equal(display.pagination, null);
    }
    if (op === 'read.plate-stocks') {
      assert.deepEqual(display.pagination, { completed: false, cursor: '2', total: 100 });
      assert.equal(display.rows[0].valuation_val, '9007199254740993.1000');
      assert.equal(display.rows[0].valuation_percentile, '12.345678901234567');
      assert.equal(display.rows[0].forward_value, '-2.5000e-03');
      assert.equal(display.rows[0].sc_name, '腾讯控股');
    }
    if (['read.economic-calendar-hot', 'read.economic-calendar-search'].includes(op)) {
      assert.deepEqual(display.pagination, { completed: false, cursor: 'next/3', total: null });
      assert.equal(display.rows[0].event_text, 'CPI year over year');
      assert.equal(display.rows[0].event_time, Math.floor(time / 1000));
      assert.equal(display.rows[0].previous, '0.1200%');
      assert.equal(display.rows[0].unique_id, 123456789);
    }
    if (op === 'read.capital-flow-history') {
      assert.deepEqual(display.pagination, { completed: false, cursor: String(flowTime), total: null, nextTime: flowTime });
      assert.equal(display.rows[0].in_flow, '-9007199254740993.1000');
      assert.equal(display.rows[0].main_deal_ratio, '0.5000');
      assert.equal(Object.hasOwn(display.rows[0], 'acc_main_in_flow'), false);
    }
    if (op === 'read.capital-distribution') assert.equal(display.rows[0].capital_in_super, '9007199254740993.1000');
    if (op === history) {
      assert.deepEqual(display.pagination, { completed: false, cursor: token, total: null, token, nextTime: time });
      const exhausted = await post('/api/gateway', request(op, op + '-exhausted', inputs, sha(inputs)));
      assert.equal(exhausted.error.code, 'BUDGET_HALT'); assert.equal(calls.length, before + 1);
      const active = await post('/api/gateway', request(op, op + '-active', inputs, sha(inputs), { active_target: true }));
      assert.equal(active.status, 'OK', JSON.stringify(active.error)); assert.equal(calls.length, before + 2);
    }
  }
  assert.deepEqual(pages['read.market-state'].map(row => [row.symbol, row.broker_id]), [[symbol, null], ['CC.BTCUSD', 1], ['CC.BTCUSD', 2]]);
  assert.deepEqual(pages['read.trading-days'][0], { market: 'HK', market_date: '2025-12-24', trade_date_type: 'MORNING', trade_second: 14400 });
  assert.equal(pages[history][0].volume, '9007199254740.993'); assert.equal(pages[history][0].close, '345.0000');
  assert.equal(pages['read.ticker'][0].volume, '9007199254740993');
  assert.equal(pages['read.ticker'][0].last, '345.600');
  assert.deepEqual(pages['read.depth'].map(row => row.exchange), ['A', 'B']); assert.equal(pages['read.depth'][0].bids[0].volume, '12.80');
  assert.deepEqual(pages['read.tape'].map(row => row.sequence), ['7647056964060558023', '7647056964060558022']);
  assert.equal(pages['read.candles'][0].close, '345.000'); assert.equal(pages['read.candles'][0].ktype, 26);
  assert.deepEqual(pages['read.owner-plate'].map(row => [row.symbol, row.plate_code, row.plate_type]),
    [[symbol, 'US.LIST2517', 'CONCEPT'], [symbol, 'US.LIST2260', 'INDUSTRY']]);
  assert.equal(pages['read.owner-plate'][0].plate_tc_name, '熱門中概股');
  assert.equal(Object.hasOwn(pages['read.owner-plate'][1], 'sc_name'), false);
  const rtData = pages['read.rt-data'];
  assert.equal(rtData.length, 2);
  assert.deepEqual(rtData.map(row => [row.symbol, row.request_section, row.trade_section, row.volume_precision]),
    [[symbol, 'FULL', 'MORNING', 3], [symbol, 'FULL', 'AFTERNOON', 3]]);
  assert.equal(rtData[0].last_close, '481.600');
  assert.equal(rtData[0].sc_name, '腾讯控股');
  assert.equal(rtData[0].tc_name, '騰訊控股');
  assert.deepEqual(rtData[0].point_list, [{ time, open: '484.000', high: '484.500', low: '483.750',
    cur_price: '484.125000000000000001', raw_volume: 1355500, volume: '1355.500', turnover: '656062000.0000' }]);
  assert.deepEqual(rtData[1].point_list, []);
  const dividend = pages['read.dividend-statistics'][0];
  assert.equal(dividend.dividend_count, 42);
  assert.equal(dividend.dividend_yield_ttm, '1.2345678901234567');
  assert.equal(dividend.payout_ratio_lfy, '25.5000');
  assert.equal(dividend.recent_ex_date_timestamp, 1794806400);
  assert.equal(dividend.next_statement, 'USD 0.2750 per share');
  assert.deepEqual(dividend.annual_dividends.map(row => [row.year, row.annual_dividend_per_share, row.annual_dividend_yield]),
    [['2026', '9007199254740993.1000', '2e-05'], ['2025', '1.1250', '2.2500']]);
  const revenue = pages['read.revenue-breakdown'][0];
  assert.equal(revenue.symbol, symbol);
  assert.equal(revenue.period, '2025/FY');
  assert.equal(revenue.currency_code, 'HKD');
  assert.deepEqual(revenue.breakdown_list.map(dimension => dimension.type), [1, 4]);
  assert.equal(revenue.breakdown_list[0].item_list[0].main_oper_income, '9007199254740993.1000');
  assert.equal(revenue.breakdown_list[0].item_list[0].ratio, '62.5000');
  assert.deepEqual(revenue.screen_date_list.map(row => [row.date, row.financial_type]), [[20251231, 1], [20241231, 1]]);
  const estimates = pages['read.financial-estimates'];
  assert.equal(estimates.length, 1);
  assert.equal(estimates[0].symbol, symbol);
  assert.equal(estimates[0].period_type, 'QUARTERLY');
  assert.equal(estimates[0].currency, 'HKD');
  assert.equal(estimates[0].historical_estimates.length, 2);
  assert.equal(estimates[0].future_estimates.length, 2);
  assert.equal(estimates[0].historical_estimates[0].actual_value, '9007199254740993.1000');
  assert.equal(estimates[0].historical_estimates[0].consensus_mean, '-2.5000e-03');
  assert.deepEqual(estimates[0].future_estimates.map(row => row.period_str), ['2026/Q1', '2026/Q2']);
  const card = pages['read.earnings-card'][0];
  assert.equal(card.symbol, symbol);
  assert.equal(card.currency_code, 'HKD');
  assert.equal(card.indicators[0].actual_value, '123.4500');
  assert.equal(card.indicators[0].actual_yoy, '9007199254740993.1000');
  assert.equal(card.indicators[0].predict_yoy, '-1.2500e-03');
  assert.equal(card.indicators[0].surprise_pct, '2.875000000000000001');
  assert.deepEqual(card.performance_insights, earningsCardData.performance_insights);
  const progress = pages['read.jp-performance-progress'][0];
  assert.equal(progress.symbol, jpSymbol);
  assert.equal(progress.overview.ordinary_profit, '1,234.50');
  assert.equal(progress.overview.performance_rate, '75.123400000000000001');
  assert.equal(progress.current_progress_rate.sales_progress_rate, '80.125000000000000001');
  assert.equal(progress.current_progress_rate.op_progress_rate, '75.500000000000000001');
  assert.equal(progress.current_progress_rate.rp_progress_rate, '76.250000000000000001');
  assert.equal(progress.current_progress_rate.np_progress_rate, '74.750000000000000001');
  assert.equal(progress.sales_items[0].progress_rate, '80.125000000000000001');
  assert.equal(progress.sales_items[0].actual_value, '1,200.00');
  assert.deepEqual(progress.ordinary_profit_items, []);
  const revised = pages['read.jp-performance-revised'];
  assert.equal(revised.length, 2);
  assert.equal(revised[0].symbol, jpSymbol);
  assert.equal(revised[0].sales_value, '1,200.00');
  assert.equal(revised[0].sales_revised_type, 'UP');
  assert.equal(revised[1].data_type, 'COMPANY_ACTUAL');
  const backtest = pages['read.indicator-backtest'];
  assert.equal(backtest.length, 1);
  assert.deepEqual(backtest[0], { symbol: 'US.AAPL', indicator_id: 7, polarity: 'OVER_BOUGHT', period: 'MINUTE_1',
    occurs_total: 12, occurs_up: 8, occurs_down: 4, probability_up: '66.666666666666666667',
    probability_down: '33.333333333333333333', avg_change_pct: '1.234567890123456789',
    max_up_pct: '9.876543210987654321', max_down_pct: '-4.321098765432109876' });
  const polarity = pages['read.indicator-polarity'];
  assert.equal(polarity.length, 1);
  assert.equal(polarity[0].symbol, 'US.AAPL');
  assert.equal(polarity[0].period, 'HOUR_1');
  assert.equal(polarity[0].overall_score, '-12.34567890123456789');
  assert.equal(polarity[0].update_time, 1792915200123);
  assert.deepEqual(polarity[0].items, [
    { indicator_id: 1, indicator_name: 'RSI', polarity: 'OVER_SOLD', values: ['20.123456789012345678', '30.000000000000000001'] },
    { indicator_id: 15, indicator_name: 'MACD', polarity: 'NEUTRAL', values: [] },
  ]);
});
