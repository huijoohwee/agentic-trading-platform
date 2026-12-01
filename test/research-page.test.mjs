import test from 'node:test';
import assert from 'node:assert/strict';
import { marketPage, marketRestSpecs } from '../runtime/moomoo-market-rest.mjs';
import { researchMapping } from '../runtime/moomoo-research.mjs';
import { marketRestRoutes, describeMoomooArk, describeMoomooOwnerPlate, describeMoomooResearch, describeMoomooCorporateActions, describeMoomooValuation, describeMoomooCalendar } from 'agentic-gateway/connectors/moomoo-market-rest';
import { arkTools, researchRestTools } from '../src/moomoo-research-tools.mjs';
import { captureCalendarFixture } from '../scripts/export-calendar-fixture.mjs';
import { researchDisplaySchema } from '../src/research-display-schema.mjs';
import { readResearchPage } from '../src/research-page.mjs';

const at = Date.UTC(2026, 10, 24);
const earningsCardFixture = () => ({ symbol: 'HK.00700', fiscal_year: 2026, period: 'Q4', currency_code: 'HKD',
  publish_time: 1794790400000, publish_type: 'AFTER_HOURS', scheme: 'https://example.com/earnings/2026-q4',
  highlights_content: 'Revenue expanded.\nMargins improved.', performance_insights: ['Revenue beat estimates'], indicators: [
    { indicator_type: 'OPERATING_REVENUE', actual_value: '123.4500', actual_yoy: '12.345678901234567',
      predict_value: '120.0000', predict_yoy: '10.2500', last_year_actual_value: '109.8700', surprise_diff: '3.4500',
      surprise_pct: '2.875000000000000001', surprise_label: 'BEAT', is_only_predict: false },
    { indicator_type: 'BASIC_EPS', actual_value: '1.2500', actual_yoy: '-2.5000', predict_value: '1.2000',
      predict_yoy: '0', last_year_actual_value: '1.2800', surprise_diff: '0.0500', surprise_pct: '4.1667',
      surprise_label: 'BEAT', is_only_predict: false },
  ] });
const jpProgressItemFixture = (fyEnd = 202603, period = 1, rate = '80.125000000000000001') => ({ fy_end: fyEnd,
  period_type: period, actual_value: '1,200.00', progress_rate: rate, initial_company_forecast: '1,000.00',
  latest_company_forecast: '1,150.00', analyst_consensus: '1,180.00' });
const jpProgressFixture = () => ({ symbol: 'JP.7203', currency_code: 'JPY',
  overview: { fy_end: 202603, ordinary_profit: '1,234.50', performance_rate: '75.123400000000000001',
    announcement_date: '2026-05-12' },
  current_progress_rate: { fy_end: 202603, sales_progress_rate: '80.125000000000000001',
    op_progress_rate: '75.500000000000000001', rp_progress_rate: '76.250000000000000001',
    np_progress_rate: '74.750000000000000001' },
  sales_items: [jpProgressItemFixture(), jpProgressItemFixture(202603, 2, '81.2500')],
  operating_profit_items: [jpProgressItemFixture(202603, 1, '75.5000')], ordinary_profit_items: [], net_profit_items: [] });
const jpRevisionFixture = () => ({ symbol: 'JP.7203', currency_code: 'JPY', announcement_date: '2026-05-12',
  fy_end: 202603, data_type: 'COMPANY_FORECAST', sales_value: '1,200.00', sales_revised_type: 'UP',
  op_value: '123.40', op_revised_type: 'UP', rp_value: '120.00', rp_revised_type: 'NOT_REVISED',
  np_value: '80.00', np_revised_type: 'DOWN' });
function gateway(operation, rows, decimals, metadata = {}) {
  const context = schema => Object.fromEntries(schema.columns.map(key => [key,
    schema.decimalText?.includes(key) ? '0.0000' : schema.integers?.includes(key) ? 0 : 'fixture']));
  const schema = researchDisplaySchema[operation];
  return { status: 'OK', request_id: 'fixture-read', ledger_revision: 2,
    provenance: { provider: 'local-test', source: 'PROVIDER', operation },
    data: { source: 'AUTHENTICATED_ADAPTER', at, rows, decimals,
      ...(schema.metadata && { metadata: context(schema.metadata) }), ...(schema.summary && { summary: context(schema.summary) }), ...metadata } };
}

test('every reviewed research mapping has named columns, units and a readable empty or aggregate result', async () => {
  const operations = [...new Set(['read.calendar', ...Object.keys(researchMapping.operations), ...Object.keys(marketRestSpecs)])].sort();
  assert.deepEqual(Object.keys(researchDisplaySchema).sort(), operations);
  for (const name of operations) {
    const schema = researchDisplaySchema[name];
    assert.ok(schema.columns.length && schema.units);
    const rows = name === 'read.financial-estimates' ? [{ symbol: 'US.AAPL', period_type: 'AUTO', currency: 'USD',
      historical_estimates: [], future_estimates: [] }]
      : name === 'read.earnings-card' ? [{ ...earningsCardFixture(), performance_insights: [], indicators: [] }]
        : name === 'read.jp-performance-progress' ? [{ ...jpProgressFixture(), sales_items: [], operating_profit_items: [] }]
          : name === 'read.indicator-backtest' ? [{ symbol: 'US.AAPL', indicator_id: 1, polarity: 'OVER_SOLD', period: 'DAY_1',
            occurs_total: 0, occurs_up: 0, occurs_down: 0, probability_up: '0.0000', probability_down: '0.0000',
            avg_change_pct: '0.0000', max_up_pct: '0.0000', max_down_pct: '0.0000' }]
            : name === 'read.indicator-polarity' ? [{ symbol: 'US.AAPL', period: 'DAY_1', overall_score: '0.0000',
              update_time: at, items: [] }] : [];
    const page = await readResearchPage(gateway(name, rows, rows.map(() => ({})), name === 'read.market-snapshot'
      ? { market: { code_list: ['HK.00700'] } }
      : schema.paged
        ? { pagination: { completed: true, next_cursor: null, total: 0, ...(name === 'read.candle-history' && { next_page_token: null, next_time: null }),
            ...(name === 'read.capital-flow-history' && { next_time: null }),
            ...(name === 'read.stock-buybacks' && { next_page_token: null }),
            ...(['read.plate-stocks', 'read.economic-calendar-hot', 'read.economic-calendar-search'].includes(name) && { next_page_token: null }) } }
        : {}));
    assert.deepEqual(page.rows, rows);
    assert.equal(page.units, schema.units);
  }
});

test('research REST columns and saved cursors follow Gateway descriptors', async () => {
  assert.equal(Object.keys(researchRestTools).length, 13);
  for (const [operation, tool] of Object.entries(researchRestTools)) {
    const descriptor = describeMoomooResearch(tool), schema = researchDisplaySchema[operation];
    assert.deepEqual(schema.columns, Object.keys(descriptor.fields), operation);
    assert.deepEqual(schema.decimalText ?? [], descriptor.decimal_text ?? [], operation);
    const maximum = descriptor.row_limit
      ? descriptor.params[descriptor.row_limit.input].integer[1] : descriptor.series_limit ?? 600;
    assert.equal(schema.rowLimit, maximum, operation);
    assert.equal(marketRestSpecs[operation].method + ' ' + marketRestSpecs[operation].path, marketRestRoutes[tool], operation);
  }
  const operation = 'read.latest-ratings';
  const row = { code: 'CA.DEMO', rating: 0, target_price: '12.3400', institution_uid: 'inst-1',
    institution_name: 'Fixture Institution', recommendation_date: '2026-11-20' };
  const projected = marketPage(marketRestSpecs[operation], { market: 'CA', page_size: 1 }, JSON.stringify({ ret_code: 0,
    data: { items: [row] }, pagination: { completed: false, page_flag: 'next-page' } }));
  assert.deepEqual(projected.pagination, { completed: false, next_cursor: 'next-page' });
  const page = await readResearchPage(gateway(operation, projected.rows, projected.decimals,
    { pagination: projected.pagination }));
  assert.equal(page.rows[0].target_price, '12.3400');
  assert.deepEqual(page.pagination, { completed: false, cursor: 'next-page', total: null });
  assert.equal(researchDisplaySchema[operation].optionalTotal, true);
  await assert.rejects(readResearchPage(gateway('read.top-analysts', [], [],
    { pagination: { completed: false, next_cursor: 'next-page' } })), /invalid research result/i);
});

test('ARK columns, context fields and routes follow the pinned Gateway descriptors', async () => {
  assert.equal(Object.keys(arkTools).length, 9);
  for (const [operation, tool] of Object.entries(arkTools)) {
    const descriptor = describeMoomooArk(tool), schema = researchDisplaySchema[operation];
    assert.deepEqual(marketRestSpecs[operation].method + ' ' + marketRestSpecs[operation].path, marketRestRoutes[tool]);
    assert.deepEqual([...schema.columns, ...(schema.optional ?? [])].sort(), descriptor.field_names.slice().sort());
    assert.deepEqual(schema.decimalText ?? [], (descriptor.decimal_text ?? []).filter(name => descriptor.field_names.includes(name)));
    assert.deepEqual(schema.metadata?.columns ?? [], descriptor.metadata_fields ?? []);
    assert.deepEqual(schema.summary?.columns ?? [], descriptor.summary_fields ?? []);
  }
  const operation = 'read.ark-fund-return-rate', schema = researchDisplaySchema[operation];
  const row = { date: '2026-11-24', return_rate: '9007199254740993.1000', compare_increase: '-0.0100' };
  const page = await readResearchPage(gateway(operation, [row], [{}], {
    summary: { total_return_rate: '0.1200', market_value: '9007199254740993.0000', stock_count: 7,
      market_value_change: '-1.2500', stock_count_change: -2, update_time: at, update_date: '2026-11-24' }
  }));
  assert.equal(page.rows[0].return_rate, row.return_rate);
  assert.equal(page.summary.market_value, '9007199254740993.0000');
  assert.equal(page.summary.stock_count_change, -2);
  assert.deepEqual(Object.keys(page.summary), schema.summary.columns);
});

test('saved capital flow history binds its millisecond cursor to the page and rejects mixed series', async () => {
  const operation = 'read.capital-flow-history';
  const row = { symbol: 'US.QQQ', period_type: 'DAY', capital_flow_item_time: at, in_flow: '-0.0010',
    main_in_flow: '1', super_in_flow: '2', big_in_flow: '-1', mid_in_flow: '0', sml_in_flow: '3' };
  const open = (rows, page) => readResearchPage(gateway(operation, rows, rows.map(() => ({})), { pagination: page }));
  const more = { completed: false, next_cursor: String(at), next_time: at };
  assert.equal((await open([row], more)).rows[0].in_flow, '-0.0010');
  await assert.rejects(open([], more));
  await assert.rejects(open([row], { ...more, next_time: at - 1 }));
  await assert.rejects(open([row], { ...more, completed: true, next_cursor: null }));
  await assert.rejects(open([row, row], more));
  await assert.rejects(open([row, { ...row, symbol: 'US.DIA', capital_flow_item_time: at + 1 }], more));
});

test('saved analyst consensus preserves the rating scale, ratio and price text, optional count and seconds clock', async () => {
  const operation = 'read.analyst-consensus';
  const row = { symbol: 'HK.00700', rating: 5, total: 44, strong_buy: '0.5000', buy: '0.2500', hold: '0.1500',
    underperform: '0.0500', sell: '0.0500', average: '9007199254740993.1000', highest: '20.0000', lowest: '8.0000',
    num_of_target_analysts: 38, update_time: 1780194341, update_time_str: '2026-05-31' };
  const page = await readResearchPage(gateway(operation, [row], [{}]));
  assert.equal(page.rows[0].rating, 5);
  assert.equal(page.rows[0].strong_buy, '0.5000');
  assert.equal(page.rows[0].average, '9007199254740993.1000');
  assert.equal(page.rows[0].num_of_target_analysts, 38);
  assert.equal(page.rows[0].update_time, 1780194341);
  assert.equal(page.rows[0].update_time_str, '2026-05-31');
  assert.equal(page.pagination, null);
  const { num_of_target_analysts, ...withoutCount } = row;
  assert.equal(Object.hasOwn((await readResearchPage(gateway(operation, [withoutCount], [{}]))).rows[0], 'num_of_target_analysts'), false);
  await assert.rejects(readResearchPage(gateway(operation, [{ ...row, strong_buy: 0.5 }], [{}])), /invalid research result/i);
});

test('saved dividend statistics preserve exact summary and annual decimals, optional next events and symbol binding', async () => {
  const operation = 'read.dividend-statistics', schema = researchDisplaySchema[operation];
  assert.equal(schema.rowLimit, 1);
  assert.equal(schema.nested.annual_dividends.rowLimit, 30);
  assert.deepEqual(schema.optional, ['next_statement', 'next_ex_date', 'next_payable_date', 'next_pub_date']);
  const row = { symbol: 'HK.00700', dividend_count: 42, dividend_yield_ttm: '1.2345678901234567', payout_ratio_lfy: '25.5000',
    distribution_frequency: 4, recent_statement: 'USD 0.2500 per share', recent_ex_date: '2026-11-10',
    recent_payable_date: '2026-11-20', recent_pub_date: '2026-10-30', recent_ex_date_timestamp: 1794806400,
    next_statement: 'USD 0.2750 per share', next_ex_date: '2027-02-10', next_payable_date: '2027-02-20', next_pub_date: '2027-01-30',
    annual_dividends: [
      { year: '2026', annual_dividend_per_share: '9007199254740993.1000', annual_dividend_yield: '2e-05', currency: 'USD' },
      { year: '2025', annual_dividend_per_share: '1.1250', annual_dividend_yield: '2.2500', currency: 'USD' },
    ] };
  const page = await readResearchPage(gateway(operation, [row], [{}], { market: { symbol: row.symbol } }));
  assert.deepEqual(page.rows, [row]);
  assert.equal(page.symbol, row.symbol);
  assert.equal(page.pagination, null);
  assert.match(page.units, /newest-first annual/);
  const { next_statement, next_ex_date, next_payable_date, next_pub_date, ...withoutNext } = row;
  const noNext = await readResearchPage(gateway(operation, [withoutNext], [{}]));
  assert.equal(Object.hasOwn(noNext.rows[0], 'next_statement'), false);
  const annual = Array.from({ length: 31 }, (_, i) => ({ year: String(2026 - i), annual_dividend_per_share: '1.00',
    annual_dividend_yield: '2.00', currency: 'USD' }));
  for (const invalid of [
    { ...row, symbol: 'US.AAPL' }, { ...row, dividend_count: -1 }, { ...row, distribution_frequency: 1.5 },
    { ...row, recent_ex_date_timestamp: -1 }, { ...row, recent_ex_date_timestamp: 8.64e12 + 1 },
    { ...row, dividend_yield_ttm: 1.25 }, { ...row, payout_ratio_lfy: '1e999' }, { ...row, payout_ratio_lfy: '9'.repeat(97) },
    { ...row, recent_ex_date: '2026-02-30' }, { ...row, recent_payable_date: '2026-11-31' },
    { ...row, next_pub_date: undefined }, { ...row, next_ex_date: '2027-02-30' },
    { ...row, annual_dividends: annual }, { ...row, annual_dividends: row.annual_dividends.slice().reverse() },
    { ...row, annual_dividends: [row.annual_dividends[0], row.annual_dividends[0]] },
    { ...row, annual_dividends: [{ ...row.annual_dividends[0], year: '0000' }] },
    { ...row, annual_dividends: [{ ...row.annual_dividends[0], annual_dividend_per_share: 1.25 }] },
    { ...row, annual_dividends: [{ ...row.annual_dividends[0], annual_dividend_yield: '1e999' }] },
    { ...row, annual_dividends: [{ ...row.annual_dividends[0], annual_dividend_per_share: '9'.repeat(97) }] },
  ]) await assert.rejects(readResearchPage(gateway(operation, [invalid], [{}], { market: { symbol: row.symbol } })),
    /invalid research result|dividend/i);
  await assert.rejects(readResearchPage(gateway(operation, [{ ...row, next_ex_date_timestamp: 1794806400 }], [{}])),
    /next dividend cannot have an ex-date timestamp/i);
  await assert.rejects(readResearchPage(gateway(operation, [row, row], [{}, {}])), /invalid research result/i);
});

test('saved stock splits preserve exact par value and share decimals, reform type, date clocks and optional trading windows', async () => {
  const operation = 'read.stock-splits';
  const row = { symbol: 'HK.00700', reform_type: 'SPLIT', rate: '1->5', event_status: 'Plan Implementation',
    scheme_statement: 'Each existing share split into five subdivided shares.',
    dir_deci_pub_date: 1395158400, dir_deci_pub_date_str: '2014-03-19', ex_date: 1400083200, ex_date_str: '2014-05-15',
    sm_deci_date: 1399996800, sm_deci_date_str: '2014-05-14', new_par_value: '0.00002', shares_after_effect: '9319999970',
    new_trade_unit: 100, temp_share_code: '02988', temp_share_abbr_name: 'Tencent',
    temp_trade_begin_date: 1400083200, temp_trade_begin_date_str: '2014-05-15',
    simul_trade_begin_date: 1400083200, simul_trade_begin_date_str: '2014-05-15',
    simul_trade_end_date: 1400169600, simul_trade_end_date_str: '2014-05-16' };
  const page = await readResearchPage(gateway(operation, [row], [{}]));
  assert.equal(page.rows[0].reform_type, 'SPLIT');
  assert.equal(page.rows[0].new_par_value, '0.00002');
  assert.equal(page.rows[0].shares_after_effect, '9319999970');
  assert.equal(page.rows[0].ex_date, 1400083200);
  assert.equal(page.rows[0].ex_date_str, '2014-05-15');
  assert.equal(page.rows[0].new_trade_unit, 100);
  assert.equal(page.pagination, null);
  const { temp_trade_begin_date, temp_trade_begin_date_str, simul_trade_begin_date, simul_trade_begin_date_str,
    simul_trade_end_date, simul_trade_end_date_str, ...core } = row;
  assert.equal(Object.hasOwn((await readResearchPage(gateway(operation, [core], [{}]))).rows[0], 'simul_trade_end_date'), false);
  await assert.rejects(readResearchPage(gateway(operation, [{ ...row, new_par_value: 0.00002 }], [{}])), /invalid research result/i);
});

test('saved stock buybacks follow the Gateway descriptor and preserve both shapes, exact amounts, integer quantities, paired millisecond dates and opaque cursor', async () => {
  const operation = 'read.stock-buybacks', schema = researchDisplaySchema[operation];
  const descriptor = describeMoomooCorporateActions('quote_corporate_actions_buybacks');
  assert.deepEqual([...schema.columns, ...schema.optional].sort(), Object.keys(descriptor.fields).sort());
  assert.deepEqual([...schema.decimalText].sort(), [...descriptor.decimal_text].sort());
  assert.deepEqual([...schema.integers].sort(), [...descriptor.integers].sort());
  assert.equal(schema.rowLimit, 50);
  assert.equal(schema.cursorLimit, 1000);
  assert.equal(schema.optionalTotal, true);
  const hk = { symbol: 'HK.00700', publ_date: 1767225600000, publ_date_str: '2026-01-01',
    end_date: 1769904000000, end_date_str: '2026-02-01', currency: 'HKD', share_type: 'Ordinary Shares',
    buy_back_sum: 1200, cumulative_sum: 3400, buy_back_money: '123456789.1000', percentage: '0.123400',
    high_price: '345.6700', low_price: '320.0100', cumulative_percentage: '0.456700' };
  const a = { symbol: 'SH.600000', change_reg_date: 1767225600000, change_reg_date_str: '2026-01-01',
    change_date: 1767312000000, change_date_str: '2026-01-02', advance_date: 1767398400000, advance_date_str: '2026-01-03',
    meet_pass_date: 1767484800000, meet_pass_date_str: '2026-01-04', start_date: 1767571200000, start_date_str: '2026-01-05',
    end_date: 1767657600000, end_date_str: '2026-01-06', pay_date: 1767744000000, pay_date_str: '2026-01-07',
    event_proce_desc: 'Repurchase for employee incentives.', seller: 'Example Issuer', buy_back_mode: 'Centralized bidding',
    share_type: 'A Shares', buy_back_sum: 5000, volume_floor: 100, volume_ceiling: 10000,
    buy_back_money: '987654321.0000', percentage: '0.250000', value_floor: '1000000.00', value_ceiling: '9000000.00',
    price_floor: '10.0000', price_ceiling: '12.5000' };
  const page = await readResearchPage(gateway(operation, [hk, a], [{}, {}],
    { pagination: { completed: false, next_cursor: 'next/+2', next_page_token: 'next/+2' } }));
  assert.deepEqual(page.rows, [hk, a]);
  assert.deepEqual(page.pagination, { completed: false, cursor: 'next/+2', total: null });
  assert.match(page.units, /integer quantities/);
  assert.equal(Object.hasOwn(page.rows[0], 'seller'), false);
  assert.equal(Object.hasOwn(page.rows[1], 'publ_date'), false);
  await assert.rejects(readResearchPage(gateway(operation, [{ ...hk, buy_back_money: 123456789.1 }], [{}])), /invalid research result/i);
  await assert.rejects(readResearchPage(gateway(operation, [{ ...hk, buy_back_sum: 1.5 }], [{}])), /invalid research result/i);
  await assert.rejects(readResearchPage(gateway(operation, [hk], [{}],
    { pagination: { completed: false, next_cursor: 'x'.repeat(1001) } })), /Invalid continuation cursor/i);
  const open = (rows, page) => readResearchPage(gateway(operation, rows, rows.map(() => ({})), { pagination: page }));
  const more = { completed: false, next_cursor: 'next/+2', next_page_token: 'next/+2' };
  const { publ_date, ...missingDate } = hk;
  const { publ_date_str, ...missingDateText } = hk;
  const { pay_date, ...missingPayDate } = a;
  for (const row of [missingDate, missingDateText, missingPayDate,
    { ...hk, end_date_str: '2026-02-30' }, { ...hk, end_date: -1 }, { ...hk, buy_back_sum: -1 },
    { ...hk, cumulative_sum: -1 }, { ...hk, buy_back_money: '9'.repeat(97) }, { ...hk, percentage: '1e999' },
    { ...hk, seller: 'Mixed shape' }, { symbol: hk.symbol, end_date: hk.end_date, end_date_str: hk.end_date_str,
      share_type: hk.share_type, buy_back_sum: hk.buy_back_sum, buy_back_money: hk.buy_back_money, percentage: hk.percentage }]) {
    await assert.rejects(open([row], more), /invalid research result|buyback/i);
  }
  await assert.rejects(open([], more), /Invalid buyback continuation/i);
  await assert.rejects(open([hk], { ...more, next_page_token: 'different' }), /Invalid buyback continuation/i);
  await assert.rejects(open([hk], { completed: false, next_cursor: 'next/+2' }), /invalid research result/i);
  await assert.rejects(open([hk], { completed: true, next_cursor: null, next_page_token: 'next/+2' }), /Invalid buyback continuation/i);
  const terminal = await readResearchPage(gateway(operation, [], [],
    { pagination: { completed: true, next_cursor: null, next_page_token: null } }));
  assert.deepEqual(terminal.rows, []);
  assert.deepEqual(terminal.pagination, { completed: true, cursor: null, total: null });
});

test('saved plate stocks preserve exact valuation decimals, optional translations and numeric cursors', async () => {
  const operation = 'read.plate-stocks', schema = researchDisplaySchema[operation];
  const descriptor = describeMoomooValuation('quote_valuation_plate_stock_list');
  assert.deepEqual([...schema.columns, ...schema.optional].sort(), Object.keys(descriptor.fields).sort());
  assert.deepEqual([...schema.decimalText].sort(), [...descriptor.decimal_text].sort());
  assert.equal(schema.rowLimit, 50);
  assert.equal(schema.cursorLimit, 1000);
  const row = { symbol: 'HK.00700', name: 'Tencent', sc_name: '腾讯控股', tc_name: '騰訊控股',
    valuation_val: '9007199254740993.1000', forward_value: '-2.5000e-03',
    valuation_percentile: '12.345678901234567', market_cap: '987654321.0000' };
  const open = (rows, page) => readResearchPage(gateway(operation, rows, rows.map(() => ({})), { pagination: page }));
  const more = { completed: false, next_cursor: '42', next_page_token: '42', total: 100 };
  const page = await open([row], more);
  assert.deepEqual(page.rows, [row]);
  assert.deepEqual(page.pagination, { completed: false, cursor: '42', total: 100 });
  const { sc_name, tc_name, forward_value, ...minimal } = row;
  assert.deepEqual((await open([minimal], more)).rows, [minimal]);
  for (const bad of [{ ...row, symbol: 'hk.00700' }, { ...row, valuation_val: 1.5 },
    { ...row, valuation_percentile: '100.0001' }, { ...row, forward_value: '1e999' }])
    await assert.rejects(open([bad], more), /invalid research result|plate-stock|saved market symbol/i);
  await assert.rejects(open([row, row], more), /Duplicate plate-stock/i);
  await assert.rejects(open([row], { ...more, next_cursor: 'opaque/1', next_page_token: 'opaque/1' }), /Invalid plate-stock cursor/i);
  await assert.rejects(open([], more), /Invalid market continuation/i);
  await assert.rejects(open([row], { completed: false, next_cursor: '42' }), /invalid research result/i);
  const terminal = await open([], { completed: true, next_cursor: null, next_page_token: null });
  assert.deepEqual(terminal.pagination, { completed: true, cursor: null, total: null });
});

test('saved native economic calendars retain source event fields, integer clocks, unique identities and opaque cursors', async () => {
  const row = { event_text: 'CPI year over year', previous: '0.1200%', predictive: '0.1300%', announce: '0.1250%',
    star: 3, event_time: 1780194341, country: 1, currency: 'USD', unit: '%', unique_id: 123456789,
    detail_url: 'https://example.com/events/123456789' };
  for (const [operation, tool, limit] of [
    ['read.economic-calendar-hot', 'quote_economic_calendar_hot', 20],
    ['read.economic-calendar-search', 'quote_economic_calendar_search', 30],
  ]) {
    const schema = researchDisplaySchema[operation], descriptor = describeMoomooCalendar(tool);
    assert.deepEqual(schema.columns, Object.keys(descriptor.fields));
    assert.deepEqual(schema.integers, descriptor.integers);
    assert.deepEqual(schema.text, descriptor.text);
    assert.equal(schema.rowLimit, limit);
    assert.equal(schema.cursorLimit, 20);
    const open = (rows, page) => readResearchPage(gateway(operation, rows, rows.map(() => ({})), { pagination: page }));
    const more = { completed: false, next_cursor: 'next/+2', next_page_token: 'next/+2' };
    const page = await open([row], more);
    assert.deepEqual(page.rows, [row]);
    assert.deepEqual(page.pagination, { completed: false, cursor: 'next/+2', total: null });
    for (const bad of [{ ...row, star: 6 }, { ...row, event_time: -1 }, { ...row, country: -1 },
      { ...row, unique_id: 1.5 }, { ...row, event_time: 8.640000000001e12 }])
      await assert.rejects(open([bad], more), /invalid research result|economic event/i);
    await assert.rejects(open([row, row], more), /Duplicate economic event/i);
    await assert.rejects(open([], more), /Invalid market continuation/i);
    await assert.rejects(open([row], { ...more, next_page_token: 'different' }), /Invalid market continuation/i);
    await assert.rejects(open([row], { completed: false, next_cursor: 'x'.repeat(21), next_page_token: 'x'.repeat(21) }), /invalid research result/i);
    const terminal = await open([], { completed: true, next_cursor: null, next_page_token: null });
    assert.deepEqual(terminal.pagination, { completed: true, cursor: null, total: null });
  }
});

test('saved revenue breakdown preserves nested exact decimals, fiscal selectors and screening dates while rejecting malformed dimensions', async () => {
  const operation = 'read.revenue-breakdown', schema = researchDisplaySchema[operation];
  assert.equal(schema.rowLimit, 1);
  assert.equal(schema.nested.breakdown_list.rowLimit, 4);
  assert.equal(schema.nested.breakdown_list.nested.item_list.rowLimit, 600);
  assert.equal(schema.nested.screen_date_list.rowLimit, 600);
  const item = { name: 'Product A', main_oper_income: '9007199254740993.1000', ratio: '62.5000' };
  const row = { symbol: 'HK.00700', period: '2025/FY', currency_code: 'HKD',
    breakdown_list: [{ type: 1, item_list: [item] },
      { type: 4, item_list: [{ name: 'Region A', main_oper_income: '123456789.0000', ratio: '37.5000' }] }],
    screen_date_list: [{ date: 20251231, period_text: '2025/FY', financial_type: 1 },
      { date: 20241231, period_text: '2024/FY', financial_type: 1 }] };
  const page = await readResearchPage(gateway(operation, [row], [{}], { market: { symbol: row.symbol } }));
  assert.deepEqual(page.rows, [row]);
  assert.equal(page.symbol, row.symbol);
  assert.equal(page.pagination, null);
  assert.match(page.units, /exact decimal text/);
  const open = invalid => readResearchPage(gateway(operation, [invalid], [{}], { market: { symbol: row.symbol } }));
  const manyItems = Array.from({ length: 601 }, (_, i) => ({ ...item, name: 'Item ' + i }));
  const manyDates = Array.from({ length: 601 }, (_, i) => ({ date: i, period_text: 'P' + i, financial_type: 0 }));
  for (const invalid of [
    { ...row, symbol: 'US.AAPL' }, { ...row, period: '' }, { ...row, period: '2025\nFY' }, { ...row, period: 'x'.repeat(65) },
    { ...row, currency_code: 'hkd' }, { ...row, currency_code: '' }, { ...row, currency_code: 'X'.repeat(11) },
    { ...row, breakdown_list: Array.from({ length: 5 }, () => ({ type: 1, item_list: [item] })) },
    { ...row, breakdown_list: [{ type: 3, item_list: [item] }] },
    { ...row, breakdown_list: [{ type: 1, item_list: [item] }, { type: 1, item_list: [item] }] },
    { ...row, breakdown_list: [{ type: 1, item_list: [] }] },
    { ...row, breakdown_list: [{ type: 1, item_list: manyItems }] },
    { ...row, breakdown_list: [{ type: 1, item_list: [item, item] }] },
    { ...row, breakdown_list: [{ type: 1, item_list: [{ ...item, name: '' }] }] },
    { ...row, breakdown_list: [{ type: 1, item_list: [{ ...item, name: 'Bad\nName' }] }] },
    { ...row, breakdown_list: [{ type: 1, item_list: [{ ...item, name: 'x'.repeat(513) }] }] },
    { ...row, breakdown_list: [{ type: 1, item_list: [{ ...item, main_oper_income: 1.25 }] }] },
    { ...row, breakdown_list: [{ type: 1, item_list: [{ ...item, main_oper_income: '1e999' }] }] },
    { ...row, breakdown_list: [{ type: 1, item_list: [{ ...item, main_oper_income: '9'.repeat(97) }] }] },
    { ...row, breakdown_list: [{ type: 1, item_list: [{ ...item, ratio: 62.5 }] }] },
    { ...row, breakdown_list: [{ type: 1, item_list: [{ ...item, ratio: '-0.01' }] }] },
    { ...row, breakdown_list: [{ type: 1, item_list: [{ ...item, ratio: '100.01' }] }] },
    { ...row, breakdown_list: [{ type: 1, item_list: [{ ...item, ratio: '1e999' }] }] },
    { ...row, screen_date_list: manyDates },
    { ...row, screen_date_list: [row.screen_date_list[0], row.screen_date_list[0]] },
    { ...row, screen_date_list: [{ ...row.screen_date_list[0], date: -1 }] },
    { ...row, screen_date_list: [{ ...row.screen_date_list[0], date: 100000000000 }] },
    { ...row, screen_date_list: [{ ...row.screen_date_list[0], date: 1.5 }] },
    { ...row, screen_date_list: [{ ...row.screen_date_list[0], financial_type: 9 }] },
    { ...row, screen_date_list: [{ ...row.screen_date_list[0], period_text: '' }] },
    { ...row, screen_date_list: [{ ...row.screen_date_list[0], period_text: 'P\n' }] },
  ]) await assert.rejects(open(invalid), /invalid research result|revenue/i);
  await assert.rejects(readResearchPage(gateway(operation, [row, row], [{}, {}])), /invalid research result/i);
});

test('saved owner plate follows the Gateway descriptor, binds one symbol and accepts optional translations and empty sectors', async () => {
  const operation = 'read.owner-plate', schema = researchDisplaySchema[operation], descriptor = describeMoomooOwnerPlate();
  assert.equal(marketRestSpecs[operation].method + ' ' + marketRestSpecs[operation].path, marketRestRoutes[marketRestSpecs[operation].tool]);
  assert.deepEqual(schema.columns, Object.keys(descriptor.fields));
  assert.deepEqual(schema.optional, ['sc_name', 'tc_name', 'plate_sc_name', 'plate_tc_name']);
  assert.deepEqual(schema.text, descriptor.text);
  assert.equal(schema.rowLimit, 600);
  const symbol = 'HK.00700';
  const row = { symbol, name: '富途控股', sc_name: '富途控股', tc_name: '富途控股', plate_code: 'US.LIST2517',
    plate_name: 'Popular Chinese Concept Stocks', plate_sc_name: '热门中概股', plate_tc_name: '熱門中概股', plate_type: 'CONCEPT' };
  const open = (rows, binding = symbol) => readResearchPage(gateway(operation, rows, rows.map(() => ({})),
    binding === undefined ? {} : { market: { symbol: binding } }));
  const page = await open([row]);
  assert.deepEqual(page.rows, [row]);
  assert.equal(page.symbol, symbol);
  assert.equal(page.pagination, null);
  assert.match(page.units, /optional simplified and traditional Chinese translations/);
  const minimal = { symbol, name: '富途控股', plate_code: 'US.LIST2260', plate_name: '资本市场', plate_type: 'INDUSTRY' };
  assert.deepEqual((await open([minimal])).rows, [minimal]);
  assert.deepEqual((await open([])).rows, []);
  for (const invalid of [
    { ...row, symbol: 'US.AAPL' }, { ...row, symbol: 'hk.00700' }, { ...row, plate_type: 'industry' },
    { ...row, name: 1 }, { ...row, plate_code: null }, { ...row, plate_name: undefined },
    { ...row, sc_name: null }, { ...row, tc_name: 1 }, { ...row, plate_sc_name: {} }, { ...row, plate_tc_name: [] },
  ]) await assert.rejects(open([invalid]), /invalid research result|owner-plate/i);
  await assert.rejects(open(Array.from({ length: 601 }, () => row)), /invalid research result/i);
});

test('saved financial estimates preserve separate historical and future periods, exact decimals and semantic bounds', async () => {
  const operation = 'read.financial-estimates', schema = researchDisplaySchema[operation], symbol = 'HK.00700';
  assert.equal(schema.rowLimit, 1);
  assert.deepEqual(schema.columns, ['symbol', 'period_type', 'currency', 'historical_estimates', 'future_estimates']);
  for (const key of ['historical_estimates', 'future_estimates']) {
    assert.equal(schema.nested[key].rowLimit, 20);
    assert.deepEqual(schema.nested[key].decimalText, ['actual_value', 'consensus_mean']);
  }
  const estimate = (year, quarter, period, actual, consensus, analysts = 12) => ({ fiscal_year: year,
    fiscal_quarter: quarter, period_str: period, actual_value: actual, consensus_mean: consensus,
    num_analysts: analysts, currency: 'HKD' });
  const row = { symbol, period_type: 'QUARTERLY', currency: 'HKD', historical_estimates: [
    estimate(2025, 4, '2025/Q4', '9007199254740993.1000', '-2.5000e-03', 0),
    estimate(2025, 3, '2025/Q3', '12.3400', '13.4500', 8)],
    future_estimates: [estimate(2026, 1, '2026/Q1', '14.0000', '15.1250'),
      estimate(2026, 2, '2026/Q2', '16.0000', '17.2500', 21)] };
  const open = (changed = row, binding = symbol) => readResearchPage(gateway(operation, [changed], [{}],
    { market: binding === undefined ? {} : { symbol: binding } }));
  const page = await open();
  assert.deepEqual(page.rows, [row]);
  assert.equal(page.symbol, symbol);
  assert.equal(page.pagination, null);
  assert.match(page.units, /historical and future analyst estimates/);
  const empty = await open({ ...row, historical_estimates: [], future_estimates: [] });
  assert.deepEqual(empty.rows[0].historical_estimates, []);
  assert.deepEqual(empty.rows[0].future_estimates, []);
  const automatic = await open({ ...row, period_type: 'AUTO', historical_estimates: [
    estimate(2025, 4, '2025/FY', '12.0000', '13.0000'),
    estimate(2025, 4, '2025/H2', '6.0000', '6.5000')], future_estimates: [] });
  assert.deepEqual(automatic.rows[0].historical_estimates.map(item => item.period_str), ['2025/FY', '2025/H2']);
  const many = Array.from({ length: 21 }, (_, index) => estimate(2000 + index, 1, (2000 + index) + '/Q1', '1.00', '1.00'));
  for (const invalid of [
    { ...row, symbol: 'US.AAPL' }, { ...row, symbol: 'hk.00700' }, { ...row, period_type: 'quarterly' },
    { ...row, period_type: 'MONTHLY' }, { ...row, currency: 'hkd' }, { ...row, currency: 'X'.repeat(11) },
    { ...row, historical_estimates: many }, { ...row, future_estimates: many },
    { ...row, historical_estimates: [{ ...row.historical_estimates[0], fiscal_year: 999 }] },
    { ...row, historical_estimates: [{ ...row.historical_estimates[0], fiscal_year: 10000 }] },
    { ...row, historical_estimates: [{ ...row.historical_estimates[0], fiscal_year: 2025.5 }] },
    { ...row, historical_estimates: [{ ...row.historical_estimates[0], fiscal_quarter: 0 }] },
    { ...row, historical_estimates: [{ ...row.historical_estimates[0], fiscal_quarter: 5 }] },
    { ...row, historical_estimates: [{ ...row.historical_estimates[0], period_str: '2025/Q5' }] },
    { ...row, historical_estimates: [{ ...row.historical_estimates[0], period_str: '2025/H3' }] },
    { ...row, historical_estimates: [{ ...row.historical_estimates[0], period_str: '2025/q4' }] },
    { ...row, historical_estimates: [{ ...row.historical_estimates[0], period_str: '2024/Q4' }] },
    { ...row, historical_estimates: [{ ...row.historical_estimates[0], period_str: '2025/Q3' }] },
    { ...row, period_type: 'ANNUAL' }, { ...row, period_type: 'SEMI_ANNUAL' },
    { ...row, historical_estimates: [{ ...row.historical_estimates[0], currency: 'USD' }] },
    { ...row, historical_estimates: [{ ...row.historical_estimates[0], currency: 'hkd' }] },
    { ...row, historical_estimates: [{ ...row.historical_estimates[0], actual_value: 1.25 }] },
    { ...row, historical_estimates: [{ ...row.historical_estimates[0], consensus_mean: 1.5 }] },
    { ...row, historical_estimates: [{ ...row.historical_estimates[0], actual_value: '1e999' }] },
    { ...row, historical_estimates: [{ ...row.historical_estimates[0], consensus_mean: '9'.repeat(97) }] },
    { ...row, historical_estimates: [{ ...row.historical_estimates[0], num_analysts: -1 }] },
    { ...row, historical_estimates: [{ ...row.historical_estimates[0], num_analysts: 1.5 }] },
    { ...row, historical_estimates: [{ ...row.historical_estimates[0], num_analysts: Number.MAX_SAFE_INTEGER + 1 }] },
    { ...row, historical_estimates: [row.historical_estimates[0], row.historical_estimates[0]] },
    { ...row, future_estimates: [row.historical_estimates[0]] },
  ]) await assert.rejects(open(invalid), /invalid research result|estimate|precision/i);
  await assert.rejects(open(row, 'US.AAPL'), /estimate/i);
  await assert.rejects(readResearchPage(gateway(operation, [row, row], [{}, {}])), /invalid research result/i);
  await assert.rejects(readResearchPage(gateway(operation, [], [])), /invalid research result|estimate/i);
});

test('saved earnings cards preserve nested indicators, exact percentages and bounded insight text', async () => {
  const operation = 'read.earnings-card', schema = researchDisplaySchema[operation], row = earningsCardFixture();
  assert.equal(schema.rowLimit, 1);
  assert.equal(schema.nested.indicators.rowLimit, 4);
  assert.deepEqual(schema.textArrays, ['performance_insights']);
  assert.equal(schema.textArrayLimits.performance_insights, 100);
  assert.deepEqual(schema.nested.indicators.decimalText, ['actual_yoy', 'predict_yoy', 'surprise_pct']);
  const open = (changed = row, binding = row.symbol) => readResearchPage(gateway(operation, [changed], [{}],
    { market: binding === undefined ? {} : { symbol: binding } }));
  const page = await open();
  assert.deepEqual(page.rows, [row]);
  assert.equal(page.symbol, row.symbol);
  assert.equal(page.pagination, null);
  assert.match(page.units, /exact percentage tokens/);
  const empty = await open({ ...row, performance_insights: [], indicators: [] });
  assert.deepEqual(empty.rows[0].performance_insights, []);
  assert.deepEqual(empty.rows[0].indicators, []);
  const first = row.indicators[0];
  for (const invalid of [
    { ...row, symbol: 'US.AAPL' }, { ...row, fiscal_year: 999 }, { ...row, fiscal_year: 2026.5 },
    { ...row, period: 'Q5' }, { ...row, currency_code: 'hkd' }, { ...row, publish_time: -1 },
    { ...row, publish_type: 'CLOSED' }, { ...row, scheme: 'javascript:alert(1)' },
    { ...row, scheme: 'https://user:secret@example.com/earnings' }, { ...row, highlights_content: 'bad\u0000content' },
    { ...row, performance_insights: Array.from({ length: 101 }, () => 'insight') },
    { ...row, performance_insights: ['x'.repeat(4097)] }, { ...row, performance_insights: [1] },
    { ...row, indicators: Array.from({ length: 5 }, () => first) },
    { ...row, indicators: [first, first] }, { ...row, indicators: [{ ...first, indicator_type: 'OTHER' }] },
    { ...row, indicators: [{ ...first, actual_value: 123.45 }] },
    { ...row, indicators: [{ ...first, actual_yoy: 12.345 }] },
    { ...row, indicators: [{ ...first, surprise_pct: 'NaN' }] },
    { ...row, indicators: [{ ...first, surprise_label: 'UNKNOWN' }] },
    { ...row, indicators: [{ ...first, is_only_predict: 'false' }] },
  ]) await assert.rejects(open(invalid), /invalid research result|earnings|saved text array/i);
  await assert.rejects(open(row, 'US.AAPL'), /earnings card/i);
  await assert.rejects(readResearchPage(gateway(operation, [], [])), /invalid research result|earnings card/i);
});

test('saved JP progress preserves object aggregates and exact nested metric rates while enforcing JP bounds', async () => {
  const operation = 'read.jp-performance-progress', schema = researchDisplaySchema[operation], row = jpProgressFixture();
  assert.equal(schema.rowLimit, 1);
  assert.deepEqual(Object.keys(schema.objects), ['overview', 'current_progress_rate']);
  for (const key of ['sales_items', 'operating_profit_items', 'ordinary_profit_items', 'net_profit_items'])
    assert.equal(schema.nested[key].rowLimit, 100);
  const open = (changed = row, binding = row.symbol) => readResearchPage(gateway(operation, [changed], [{}],
    { market: binding === undefined ? {} : { symbol: binding } }));
  const page = await open();
  assert.deepEqual(page.rows, [row]);
  assert.equal(page.symbol, row.symbol);
  assert.equal(page.pagination, null);
  assert.match(page.units, /JP-only fiscal progress/);
  const empty = await open({ ...row, sales_items: [], operating_profit_items: [], ordinary_profit_items: [], net_profit_items: [] });
  assert.deepEqual(empty.rows[0].sales_items, []);
  for (const invalid of [
    { ...row, symbol: 'US.AAPL' }, { ...row, symbol: 'HK.00700' }, { ...row, currency_code: 'jpy' },
    { ...row, overview: [] }, { ...row, current_progress_rate: [] },
    { ...row, overview: { ...row.overview, fy_end: 10001 } },
    { ...row, overview: { ...row.overview, fy_end: 202613 } },
    { ...row, overview: { ...row.overview, ordinary_profit: 1234.5 } },
    { ...row, overview: { ...row.overview, performance_rate: 75.5 } },
    { ...row, overview: { ...row.overview, announcement_date: '2026-02-30' } },
    { ...row, current_progress_rate: { ...row.current_progress_rate, fy_end: 202600 } },
    { ...row, current_progress_rate: { ...row.current_progress_rate, sales_progress_rate: 80.125 } },
    { ...row, sales_items: [row.sales_items[0], row.sales_items[0]] },
    { ...row, sales_items: Array.from({ length: 101 }, (_, index) => jpProgressItemFixture(202603, index)) },
    { ...row, sales_items: [{ ...row.sales_items[0], period_type: '1' }] },
    { ...row, sales_items: [{ ...row.sales_items[0], actual_value: 1200 }] },
    { ...row, sales_items: [{ ...row.sales_items[0], progress_rate: 80.125 }] },
    { ...row, sales_items: row.sales_items[0] },
  ]) await assert.rejects(open(invalid), /invalid research result|JP|earnings|fiscal month/i);
  await assert.rejects(open(row, 'US.AAPL'), /JP/i);
  await assert.rejects(readResearchPage(gateway(operation, [], [])), /invalid research result|JP/i);
});

test('saved JP revisions preserve source statements and reject invalid identities, enums and aggregate bounds', async () => {
  const operation = 'read.jp-performance-revised', schema = researchDisplaySchema[operation];
  const first = jpRevisionFixture();
  const second = { ...first, announcement_date: '2026-02-10', data_type: 'COMPANY_ACTUAL',
    sales_revised_type: 'FIRST', op_revised_type: 'FIRST', rp_revised_type: 'FIRST', np_revised_type: 'FIRST' };
  assert.equal(schema.rowLimit, 200);
  const open = (rows = [first, second], binding = first.symbol) => readResearchPage(gateway(operation, rows,
    rows.map(() => ({})), { market: binding === undefined ? {} : { symbol: binding } }));
  const page = await open();
  assert.deepEqual(page.rows, [first, second]);
  assert.equal(page.symbol, first.symbol);
  assert.equal(page.pagination, null);
  assert.match(page.units, /JP-only fiscal revisions/);
  assert.deepEqual((await open([])).rows, []);
  for (const invalid of [
    { ...first, symbol: 'US.AAPL' }, { ...first, symbol: 'HK.00700' }, { ...first, currency_code: 'jpy' },
    { ...first, announcement_date: '2026-02-30' }, { ...first, fy_end: 10001 }, { ...first, fy_end: 202613 },
    { ...first, data_type: 'ANALYST_FORECAST' }, { ...first, sales_value: 1200 },
    { ...first, sales_revised_type: 'FLAT' }, { ...first, op_revised_type: null },
  ]) await assert.rejects(open([invalid]), /invalid research result|JP|earnings|fiscal month/i);
  await assert.rejects(open([first, first]), /Duplicate JP revision row/i);
  await assert.rejects(open(Array.from({ length: 201 }, () => first)), /invalid research result/i);
  await assert.rejects(open([first], 'US.AAPL'), /JP/i);
});

test('saved earnings history restores exact schedule values and rejects malformed periods', async () => {
  const operation = 'read.earnings-price-history', symbol = 'HK.00700';
  assert.equal(researchDisplaySchema[operation].rowLimit, 5000);
  const base = { symbol, financial_type: 4, is_current: false, pub_trading_day: 1773763200000,
    pub_trading_day_str: '2026-03-18', pub_time: 1773838800, pub_time_str: '2026-03-18 21:00:00', pub_type: 2,
    predict_vola_ratio_newest: '3.3470', predict_vola_ratio_highest: '4.6640', predict_vola_val_newest: '18.4635',
    predict_vola_val_highest: '25.7935', option_iv_crush: '2e-05', option_strike_date_iv_crush: '24.6610',
    trading_day: 1773849600000, trading_day_str: '2026-03-19', open_price: '9007199254740993.1000',
    close_price: '507.7000', highest_price: '524.2000', lowest_price: '506.7000', last_close_price: '545.2000',
    volume: 59432769 };
  const group = (year, current = false) => Array.from({ length: 30 }, (_, index) => ({ ...base,
    fiscal_year: year, period_text: year + '/Q4', is_current: current, schedule_delta: index - 15,
    schedule_close_price: (500 + index / 10).toFixed(4),
    ...(year === 2024 && { pub_trading_day: 1700000000000, pub_trading_day_str: '2023-11-14',
      pub_time: 1700003600, pub_time_str: '2023-11-14 21:00:00', trading_day: 1700086400000,
      trading_day_str: '2023-11-15' }) }));
  const rows = [...group(2025, true), ...group(2024)], decimals = rows.map(() => ({}));
  const open = (changed = rows, precise, binding = symbol) => readResearchPage(gateway(operation, changed,
    precise ?? changed.map(() => ({})), { market: binding === undefined ? {} : { symbol: binding } }));
  const page = await open();
  assert.equal(page.rows.length, 60);
  assert.equal(page.rows.filter(row => row.is_current).length, 30);
  assert.equal(page.rows[0].open_price, '9007199254740993.1000');
  assert.equal(page.rows[0].option_iv_crush, '2e-05');
  for (const start of [0, 30]) assert.deepEqual(page.rows.slice(start, start + 30).map(row => row.schedule_delta),
    Array.from({ length: 30 }, (_, index) => index - 15));
  assert.equal(page.pagination, null);
  const replace = (index, change) => rows.map((row, i) => i === index ? { ...row, ...change } : row);
  const currentTwice = rows.map((row, index) => index >= 30 ? { ...row, is_current: true } : row);
  for (const invalid of [
    rows.slice(1), replace(0, { symbol: 'US.AAPL' }), replace(0, { schedule_delta: -14 }),
    [...rows, ...rows], currentTwice, replace(0, { fiscal_year: -1 }), replace(0, { financial_type: 9 }),
    replace(0, { period_text: '' }), replace(0, { is_current: 1 }), replace(0, { pub_type: 3 }),
    replace(0, { pub_trading_day: 8640000000000001 }), replace(0, { pub_time: 8640000000001 }),
    replace(0, { trading_day: -1 }), replace(0, { volume: Number.MAX_SAFE_INTEGER + 1 }),
    replace(0, { pub_trading_day_str: '2026-02-30' }), replace(0, { pub_time_str: '2026-03-18 25:00:00' }),
    replace(0, { trading_day_str: '2026-3-19' }), replace(0, { open_price: 1.25 }),
    replace(0, { option_iv_crush: '1e999' }),
  ]) await assert.rejects(open(invalid), /invalid research result|earnings|precision/i);
  await assert.rejects(open(rows, decimals, 'US.AAPL'), /earnings/i);
});

test('saved earnings movements preserve disclosure indexes, exact metrics and overview bounds', async () => {
  const operation = 'read.earnings-price-move', symbol = 'HK.00700';
  assert.equal(researchDisplaySchema[operation].rowLimit, 5000);
  const group = year => {
    const publication = Date.UTC(year, 0, 22) / 1000;
    return [-1, 0, 1].map(offset => ({ symbol, fiscal_year: year, financial_type: 1, period_text: year + '/Q1',
      pub_trading_day: publication, pub_trading_day_str: new Date(publication * 1000).toISOString().slice(0, 10),
      pub_type: 1, price_info_index: 1, day_offset: offset, trading_day: publication + offset * 86400,
      trading_day_str: new Date((publication + offset * 86400) * 1000).toISOString().slice(0, 10),
      open_price: '248.238789331', close_price: '9007199254740993.1000', highest_price: '251.093485501',
      lowest_price: '244.725317122', last_close_price: '246.242498303', option_iv: '31.0950', option_hv: '15.5880',
      volume: 54641725, volume_precision: 0 }));
  };
  const rows = [...group(2026), ...group(2025)], decimals = rows.map(() => ({}));
  const summary = { overview_recent_period_count: 2, overview_avg_earnings_day_change_pct: '-2.5000e-03' };
  const open = (changed = rows, overview = summary, precise, binding = symbol) =>
    readResearchPage(gateway(operation, changed, precise ?? changed.map(() => ({})),
      { market: binding === undefined ? {} : { symbol: binding }, summary: overview }));
  const page = await open();
  assert.equal(page.rows.length, 6);
  assert.deepEqual(page.rows.map(row => [row.price_info_index, row.day_offset]), [[1, -1], [1, 0], [1, 1], [1, -1], [1, 0], [1, 1]]);
  assert.equal(page.rows[0].close_price, '9007199254740993.1000');
  assert.deepEqual(page.summary, summary);
  assert.equal(page.pagination, null);
  const replace = (index, change) => rows.map((row, i) => i === index ? { ...row, ...change } : row);
  for (const invalid of [
    replace(1, { day_offset: -1 }), replace(1, { day_offset: 2 }), replace(0, { price_info_index: 0 }),
    replace(2, { price_info_index: 2 }), [...rows, ...rows], replace(0, { symbol: 'US.AAPL' }),
    replace(0, { fiscal_year: 10000 }), replace(0, { financial_type: 9 }), replace(0, { period_text: '' }),
    replace(0, { pub_type: 3 }), replace(0, { pub_trading_day: 8640000000001 }), replace(0, { trading_day: -1 }),
    replace(0, { price_info_index: 5000 }), replace(0, { day_offset: 1.5 }), replace(0, { volume: -1 }),
    replace(0, { volume_precision: -1 }), replace(0, { pub_trading_day_str: '2026-02-30' }),
    replace(0, { trading_day_str: '2026-1-21' }), replace(0, { option_iv: 31.095 }),
  ]) await assert.rejects(open(invalid), /invalid research result|earnings|saved text array/i);
  for (const invalid of [
    { ...summary, overview_recent_period_count: 3 }, { ...summary, overview_recent_period_count: 51 },
    { ...summary, overview_recent_period_count: 1.5 }, { ...summary, overview_avg_earnings_day_change_pct: 'NaN' },
    { ...summary, overview_avg_earnings_day_change_pct: 0.1 },
  ]) await assert.rejects(open(rows, invalid), /invalid research result|earnings|saved text array/i);
  const manyPeriods = Array.from({ length: 51 }, (_, index) => group(2000 + index)).flat();
  await assert.rejects(open(manyPeriods, { ...summary, overview_recent_period_count: 50 }), /Too many earnings/i);
  await assert.rejects(open(rows, summary, decimals, 'US.AAPL'), /earnings/i);
});

test('saved candle history distinguishes backward timestamps from opaque tokens and rejects conflicting continuations', async () => {
  const token = '01'.repeat(24);
  const operation = 'read.candle-history';
  const { rows, decimals } = marketPage(marketRestSpecs[operation], { symbol: 'US.QQQ', end: '2026-11-24' },
    JSON.stringify({ ret_code: 0, data: { kline_list: [{ time_key: at, open: 1, high: 2, low: 1, close: 2, volume: 10, turnover: 20 }] },
      pagination: { has_more: false } }));
  const page = (cursor, extra) => readResearchPage(gateway(operation, rows, decimals,
    { pagination: { completed: false, next_cursor: cursor, next_page_token: null, next_time: at, ...extra } }));
  assert.equal((await page(String(at))).pagination.nextTime, at);
  assert.equal((await page(token, { next_page_token: token })).pagination.token, token);
  await assert.rejects(page(String(at), { next_page_token: token }));
  await assert.rejects(page(token, { next_page_token: 'x'.repeat(48) }));
  await assert.rejects(page(null, { completed: true }));
  await assert.rejects(page(String(at + 1), { next_time: at + 1 }));
});

test('the exported Gateway calendar preserves null EPS, date, session and synthetic source', async () => {
  const fixture = await captureCalendarFixture();
  const page = await readResearchPage(fixture);
  const [row] = page.rows;
  assert.equal(page.binding, 'Synthetic calendar export');
  assert.deepEqual([row.earnings_date, row.pub_type, row.eps_actual, row.eps_predict, row.published],
    [fixture.earnings_date, 'AFTER', null, fixture.eps_predict, false]);
  assert.equal(row.earnings_timestamp, fixture.earnings_timestamp);
  assert.equal(row.price, fixture.price);
  await assert.rejects(readResearchPage({ ...fixture, eps_actual: 0 }), /checksum/);
});

test('flow and ranking previews retain source decimals, observation time and opaque continuations', async () => {
  const amountNames = researchMapping.operations['read.capital-flow'].numeric;
  const amounts = Object.fromEntries(amountNames.map(key => [key, '-312.0500']));
  const flow = gateway('read.capital-flow',
    [{ capital_flow_item_time: at, ...Object.fromEntries(amountNames.map(key => [key, -312.05])), EXTRA_PRIVATE: 'discard' }],
    [{ capital_flow_item_time: String(at), ...amounts }], { last_valid_time_ms: at, market: { symbol: 'HK.00700' } });
  const first = await readResearchPage(flow);
  assert.equal(first.rows[0].in_flow, '-312.0500');
  assert.equal(first.rows[0].capital_flow_item_time, String(at));
  assert.equal(first.lastValid, new Date(at).toISOString());
  assert.equal(first.symbol, 'HK.00700');
  assert.equal(JSON.stringify(first).includes('EXTRA_PRIVATE'), false);
  const scores = researchMapping.operations['read.rank'].numeric;
  const rank = gateway('read.rank', [{ code: 'HK.00700', name: 'Example', ...Object.fromEntries(scores.map(key => [key, 1.2])) }],
    [Object.fromEntries(scores.map(key => [key, '1.200']))], { pagination: { completed: false, next_cursor: '2/+=', total: 3 } });
  const second = await readResearchPage(rank);
  assert.equal(second.rows[0].news_heat, '1.200');
  assert.deepEqual(second.pagination, { completed: false, cursor: '2/+=', total: 3 });
  rank.data.decimals[0].news_heat = '1.29';
  await assert.rejects(readResearchPage(rank), /decimal disagrees/);
});

test('saved rankings enforce the provider cursor, total, integer fields and page limit', async () => {
  const op = 'read.rank-short-selling', schema = researchDisplaySchema[op];
  const row = Object.fromEntries(schema.columns.map(column => [column, '1']));
  row.short_number = '9007199254740993';
  const page = (rows, metadata = {}) => gateway(op, rows, rows.map(() => ({})),
    { pagination: { completed: false, next_cursor: 'next/?', total: 40, ...metadata } });
  assert.equal((await readResearchPage(page([row]))).rows[0].short_number, row.short_number);
  await assert.rejects(readResearchPage(page(Array(36).fill(row))));
  await assert.rejects(readResearchPage(page([{ ...row, short_number: '1.5' }])));
  for (const bad of [{ total: null }, { next_cursor: 'x'.repeat(65) }, { next_cursor: 'next\n' }])
    await assert.rejects(readResearchPage(page([row], bad)));
});

test('nested financial statement and futures rows keep reported units, source text and nulls', async () => {
  const line = { field_id: 123, display_name: 'Reported income', value_type: 'amount', data: '12.3400', yoy: null, qoq: '0.0' };
  const report = { date_time: at, structure: 1, fiscal_year: '2026', financial_type: '1', period_text: 'Q3',
    structure_name: 'Fixture', accounting_standards: 'IFRS', auditor_report: '', currency_code: 'HKD', item_list: [line] };
  const statements = await readResearchPage(gateway('read.financial-statements', [report], [{}],
    { pagination: { completed: true, next_cursor: null } }));
  assert.deepEqual(statements.rows[0].item_list, [line]);
  assert.equal(statements.rows[0].currency_code, 'HKD');
  const curve = { year: null, points: [{ timestamp: 1795478400, close: '1.0200', prev_close: null }] };
  assert.deepEqual((await readResearchPage(gateway('read.futures-seasonality', [curve], [{}]))).rows, [curve]);
});

test('refused, out-of-scope, malformed and incomplete files provide no research page', async () => {
  const empty = gateway('read.rank', [], [], { pagination: { completed: false, next_cursor: 'a' } });
  for (const file of [{ ...empty, status: 'REFUSED' }, { ...empty, provenance: { ...empty.provenance, operation: 'paper.place' } },
    { ...empty, data: { ...empty.data, rows: [{}], decimals: [] } }, { ...empty, data: { ...empty.data, pagination: undefined } },
    { ...empty, data: { ...empty.data, source: 'unknown' } }, { jsonrpc: '2.0', result: { isError: true, structuredContent: empty } }]) {
    await assert.rejects(readResearchPage(file));
  }
});
