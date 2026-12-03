import { chooseDropdown } from './dropdown-browser.mjs';
import assert from 'node:assert/strict';

export async function verifySavedResearch(page, calendar) {
  await page.locator('#provider-desk > h2').scrollIntoViewIfNeeded();
  const view = page.locator('#research-page-inspector');
  await view.waitFor();
  await view.locator(':scope > summary').click();
  const file = view.getByLabel('Research result JSON file');
  await view.getByRole('button', { name: 'Open example calendar' }).click();
  await view.getByText('Synthetic example · read.calendar', { exact: true }).waitFor();
  await view.getByText('Rows 1–3 of 3', { exact: true }).waitFor();
  const select = data => file.setInputFiles({ name: 'research.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });
  await select({ status: 'OK', ledger_revision: 2, provenance: { source: 'PROVIDER', provider: 'ipo-fixture', operation: 'read.ipo-jp' },
    data: { source: 'AUTHENTICATED_ADAPTER', at: 1800000000000, decimals: [{}],
      rows: [{ code: 'JP.7203', name: 'Fixture', ipo_price_min: '1199.00000000000001', list_timestamp: '1795421270000000' }] } });
  await view.getByText('JP.7203', { exact: true }).click();
  await view.getByText('1199.00000000000001', { exact: true }).waitFor();
  await view.getByText('1795421270000000', { exact: true }).waitFor();
  const ranked = { code: 'US.DIA', name: 'Fixture', cur_price: '415.0000', change_ratio: '1.20%', change_amount: '2.00',
    turnover: '9007199254740993', volume: '100', turnover_ratio: '0.4%', pe_ttm: '21.0000000000000001', amplitude: '0.1' };
  await select({ status: 'OK', ledger_revision: 2, provenance: { source: 'PROVIDER', provider: 'rank-fixture', operation: 'read.rank-top-movers' },
    data: { source: 'AUTHENTICATED_ADAPTER', at: 1800000000000, decimals: [{}], rows: [ranked],
      pagination: { completed: false, next_cursor: 'next/+2', total: 2 } } });
  await view.getByText('US.DIA', { exact: true }).click();
  await view.getByText(ranked.pe_ttm, { exact: true }).waitFor();
  await view.getByText('next/+2', { exact: true }).waitFor();
  await select(calendar);
  await view.getByText('Local file · read.calendar · origin unverified', { exact: true }).waitFor();
  await view.getByText(calendar.code + ' · ' + calendar.earnings_date, { exact: true }).click();
  await view.getByText('Unknown', { exact: true }).waitFor();
  await view.getByText('AFTER', { exact: true }).waitFor();
  const { code, name, earnings_date, earnings_timestamp, pub_type, period_text, price, published } = calendar;
  const calendarRow = { code, name, earnings_date, earnings_timestamp, pub_type, period_text, price: Number(price),
    published, eps_actual: 0, eps_predict: null };
  await select({ status: 'OK', ledger_revision: 2, provenance: { source: 'PROVIDER', provider: 'calendar-fixture', operation: 'read.calendar' },
    data: { source: 'AUTHENTICATED_ADAPTER', at: 1800000000000, rows: [calendarRow], decimals: [{ price, earnings_timestamp: String(earnings_timestamp) }] } });
  await view.getByText('calendar-fixture · PROVIDER', { exact: true }).waitFor();
  await view.getByText(code + ' · ' + earnings_date, { exact: true }).click();
  assert.equal(await view.getByText('Estimated EPS', { exact: true }).evaluate(dt => dt.nextElementSibling.textContent), 'Unknown');
  assert.equal(await view.getByText('Actual EPS', { exact: true }).evaluate(dt => dt.nextElementSibling.textContent), '0');
  const holding = { code: '', holding_name: 'Unmapped holding', holding_rate: 1.5, disclosure_time_ms: 1800000000000 };
  await select({ status: 'OK', ledger_revision: 2, provenance: { source: 'PROVIDER', provider: 'etf-fixture', operation: 'read.etf' },
    data: { source: 'AUTHENTICATED_ADAPTER', at: 1800000000000, rows: [holding], decimals: [{ holding_rate: '1.500' }] } });
  await view.getByText('Unmapped holding', { exact: true }).click();
  await view.getByText('Empty text', { exact: true }).waitFor();
  await view.getByText('1.500', { exact: true }).waitFor();
  await select({ status: 'OK', ledger_revision: 2, provenance: { source: 'PROVIDER', provider: 'session-fixture', operation: 'read.trading-days' },
    data: { source: 'AUTHENTICATED_ADAPTER', at: 1800000000000, decimals: [{}],
      rows: [{ market: 'HK', market_date: '2025-12-24', trade_date_type: 'MORNING', trade_second: 14400 }] } });
  await view.getByRole('heading', { name: 'Reported trading seconds · 1 of 1 days' }).waitFor();
  await view.getByText('HK · 2025-12-24', { exact: true }).click();
  await view.getByText('MORNING', { exact: true }).waitFor();
  const state = { symbol: 'US.DIA', market_state: 'OVERNIGHT', broker_id: null, time_date: null, stock_name: null, sc_name: null,
    tc_name: null, traded_seconds: null, total_seconds: null, trade_section: null, broker_ids: null };
  await select({ status: 'OK', ledger_revision: 3, provenance: { source: 'PROVIDER', provider: 'session-fixture', operation: 'read.market-state' },
    data: { source: 'AUTHENTICATED_ADAPTER', at: 1800000000000, decimals: [{}], rows: [state] } });
  await view.getByRole('table', { name: 'Market sessions · 1 of 1 rows' }).getByText('OVERNIGHT').waitFor();
  const book = { symbol: 'HK.00700', name: 'Example', time_ms: 1800000000000, volume_precision: 2, bid_flag: 1, ask_flag: 0,
    bids: [{ price: '340.00', raw_volume: '120', volume: '1.20', order_count: 1 }], asks: [] };
  await select({ status: 'OK', ledger_revision: 2, provenance: { source: 'PROVIDER', provider: 'book-fixture', operation: 'read.depth' },
    data: { at: book.time_ms, source: 'AUTHENTICATED_ADAPTER', rows: [{ ...book, exchange: 'SEHK' }, { ...book, exchange: '' }], decimals: [{}, {}] } });
  await view.getByRole('img', { name: /Order book depth diagram/ }).waitFor();
  await chooseDropdown(view.getByLabel('Exchange book'), '1');
  await view.getByRole('heading', { name: /Aggregated book · First 10 levels/ }).waitFor();
  const bar = { symbol: 'US.QQQ', time_ms: 1780469195226, market_date: null, utc_offset_minutes: null, ktype: 110,
    autype: 1, extended_time: 0, pred_side: 0, open: '12.0', high: '13', low: '11', close: '12.30001',
    raw_volume: '9007199254740993', volume_precision: null, volume: null, turnover: '34000', prev_close: null,
    turnover_rate_pct: null, change_pct: null, pe_ratio: null, open_interest: null, reported_settle_price: null,
    implied_volatility_pct: null, name: null, sc_name: null, tc_name: null };
  await select({ status: 'OK', ledger_revision: 2, provenance: { source: 'PROVIDER', provider: 'history-fixture', operation: 'read.candle-history' },
    data: { at: bar.time_ms + 1, source: 'AUTHENTICATED_ADAPTER', rows: [bar], decimals: [{}],
      pagination: { completed: false, next_cursor: String(bar.time_ms), next_page_token: null, next_time: bar.time_ms } } });
  await view.getByRole('img', { name: /US.QQQ.*candles in file order/ }).waitFor();
  await view.getByText('Volume scale unavailable. Raw quantities are shown in the rows.').waitFor();
  await view.getByText('Backward cursor (Unix ms)', { exact: true }).waitFor();
  const flow = { symbol: 'US.QQQ', period_type: 'WEEK', capital_flow_item_time: bar.time_ms, in_flow: '-9007199254740993.1000',
    main_in_flow: '10.000', super_in_flow: '3.00', big_in_flow: '7', mid_in_flow: '0', sml_in_flow: '-2' };
  await select({ status: 'OK', ledger_revision: 2, provenance: { source: 'PROVIDER', provider: 'flow-fixture', operation: 'read.capital-flow-history' },
    data: { at: bar.time_ms + 1, source: 'AUTHENTICATED_ADAPTER', rows: [flow], decimals: [{}],
      pagination: { completed: false, next_cursor: String(bar.time_ms), next_time: bar.time_ms } } });
  await view.getByText('US.QQQ · ' + bar.time_ms, { exact: true }).click();
  await view.getByText(flow.in_flow, { exact: true }).waitFor();
  const dist = { symbol: 'HK.00700', update_time: bar.time_ms, capital_in_super: '9007199254740993.1000',
    capital_in_big: '1.000', capital_in_mid: '0', capital_in_small: '-2.00',
    capital_out_super: '3.00', capital_out_big: '4', capital_out_mid: '5.0', capital_out_small: '6.000' };
  await select({ status: 'OK', ledger_revision: 2, provenance: { source: 'PROVIDER', provider: 'distribution-fixture', operation: 'read.capital-distribution' },
    data: { at: bar.time_ms + 1, source: 'AUTHENTICATED_ADAPTER', rows: [dist], decimals: [{}] } });
  await view.getByText('HK.00700', { exact: true }).click();
  await view.getByText(dist.capital_in_super, { exact: true }).waitFor();
  await view.getByText(String(dist.update_time), { exact: true }).waitFor();
  const consensus = { symbol: 'HK.00700', rating: 5, total: 44, strong_buy: '0.5000', buy: '0.2500', hold: '0.1500',
    underperform: '0.0500', sell: '0.0500', average: '9007199254740993.1000', highest: '20.0000', lowest: '8.0000',
    num_of_target_analysts: 38, update_time: 1780194341, update_time_str: '2026-05-31' };
  await select({ status: 'OK', ledger_revision: 2, provenance: { source: 'PROVIDER', provider: 'consensus-fixture', operation: 'read.analyst-consensus' },
    data: { at: 1800000000000, source: 'AUTHENTICATED_ADAPTER', rows: [consensus], decimals: [{}] } });
  await view.getByText('HK.00700', { exact: true }).click();
  await view.getByText(consensus.average, { exact: true }).waitFor();
  await view.getByText(String(consensus.update_time), { exact: true }).waitFor();
  await view.getByText(consensus.update_time_str, { exact: true }).waitFor();
  const splits = { symbol: 'HK.00700', reform_type: 'SPLIT', rate: '1->5', event_status: 'Plan Implementation',
    scheme_statement: 'Each existing share split into five subdivided shares.',
    dir_deci_pub_date: 1395158400, dir_deci_pub_date_str: '2014-03-19', ex_date: 1400083200, ex_date_str: '2014-05-15',
    sm_deci_date: 1399996800, sm_deci_date_str: '2014-05-14', new_par_value: '0.00002', shares_after_effect: '9319999970',
    new_trade_unit: 100, temp_share_code: '02988', temp_share_abbr_name: 'Tencent' };
  await select({ status: 'OK', ledger_revision: 2, provenance: { source: 'PROVIDER', provider: 'splits-fixture', operation: 'read.stock-splits' },
    data: { at: 1800000000000, source: 'AUTHENTICATED_ADAPTER', rows: [splits], decimals: [{}] } });
  await view.getByText('HK.00700 · ' + splits.ex_date, { exact: true }).click();
  await view.getByText(splits.shares_after_effect, { exact: true }).waitFor();
  await view.getByText(splits.new_par_value, { exact: true }).waitFor();
  await view.getByText(splits.ex_date_str, { exact: true }).waitFor();
  const buybacks = [
    { symbol: 'HK.00700', publ_date: 1767225600000, publ_date_str: '2026-01-01', end_date: 1769904000000,
      end_date_str: '2026-02-01', currency: 'HKD', share_type: 'Ordinary Shares', buy_back_sum: 1200, cumulative_sum: 3400,
      buy_back_money: '123456789.1000', percentage: '0.123400', high_price: '345.6700', low_price: '320.0100', cumulative_percentage: '0.456700' },
    { symbol: 'SH.600000', change_reg_date: 1767225600000, change_reg_date_str: '2026-01-01', change_date: 1767312000000,
      change_date_str: '2026-01-02', advance_date: 1767398400000, advance_date_str: '2026-01-03', meet_pass_date: 1767484800000,
      meet_pass_date_str: '2026-01-04', start_date: 1767571200000, start_date_str: '2026-01-05', end_date: 1767657600000,
      end_date_str: '2026-01-06', pay_date: 1767744000000, pay_date_str: '2026-01-07', event_proce_desc: 'Repurchase for employee incentives.',
      seller: 'Example Issuer', buy_back_mode: 'Centralized bidding', share_type: 'A Shares', buy_back_sum: 5000,
      volume_floor: 100, volume_ceiling: 10000, buy_back_money: '987654321.0000', percentage: '0.250000',
      value_floor: '1000000.00', value_ceiling: '9000000.00', price_floor: '10.0000', price_ceiling: '12.5000' }
  ];
  await select({ status: 'OK', ledger_revision: 2, provenance: { source: 'PROVIDER', provider: 'buybacks-fixture', operation: 'read.stock-buybacks' },
    data: { at: 1800000000000, source: 'AUTHENTICATED_ADAPTER', rows: buybacks, decimals: [{}, {}],
      pagination: { completed: false, next_cursor: 'next/+2', next_page_token: 'next/+2' } } });
  await view.getByText('HK.00700', { exact: true }).click();
  await view.getByText(buybacks[0].buy_back_money, { exact: true }).waitFor();
  await view.getByText('1200', { exact: true }).waitFor();
  await view.getByText(String(buybacks[0].publ_date), { exact: true }).waitFor();
  await view.getByText(buybacks[0].publ_date_str, { exact: true }).waitFor();
  await view.getByText('next/+2', { exact: true }).waitFor();
  await view.getByText('SH.600000', { exact: true }).click();
  await view.getByText(buybacks[1].buy_back_money, { exact: true }).waitFor();
  await view.getByText('10000', { exact: true }).waitFor();
  await view.getByText(String(buybacks[1].pay_date), { exact: true }).waitFor();
  await view.getByText(buybacks[1].pay_date_str, { exact: true }).waitFor();
  const dividend = { symbol: 'HK.00700', dividend_count: 42, dividend_yield_ttm: '1.2345678901234567', payout_ratio_lfy: '25.5000',
    distribution_frequency: 4, recent_statement: 'USD 0.2500 per share', recent_ex_date: '2026-11-10',
    recent_payable_date: '2026-11-20', recent_pub_date: '2026-10-30', recent_ex_date_timestamp: 1794806400,
    next_statement: 'USD 0.2750 per share', next_ex_date: '2027-02-10', next_payable_date: '2027-02-20', next_pub_date: '2027-01-30',
    annual_dividends: [
      { year: '2026', annual_dividend_per_share: '9007199254740993.1000', annual_dividend_yield: '2e-05', currency: 'USD' },
      { year: '2025', annual_dividend_per_share: '1.1250', annual_dividend_yield: '2.2500', currency: 'USD' },
    ] };
  const selectDividend = row => select({ status: 'OK', ledger_revision: 2,
    provenance: { source: 'PROVIDER', provider: 'dividend-fixture', operation: 'read.dividend-statistics' },
    data: { at: 1800000000000, source: 'AUTHENTICATED_ADAPTER', rows: [row], decimals: [{}] } });
  await selectDividend(dividend);
  await view.getByText('HK.00700', { exact: true }).click();
  await view.getByText(dividend.dividend_yield_ttm, { exact: true }).waitFor();
  await view.getByText(dividend.payout_ratio_lfy, { exact: true }).waitFor();
  await view.getByText(dividend.next_statement, { exact: true }).waitFor();
  await view.getByText(String(dividend.recent_ex_date_timestamp), { exact: true }).waitFor();
  await view.getByText('Row 1', { exact: true }).click();
  await view.getByText(dividend.annual_dividends[0].annual_dividend_per_share, { exact: true }).waitFor();
  await view.getByText(dividend.annual_dividends[0].annual_dividend_yield, { exact: true }).waitFor();
  const { next_statement, next_ex_date, next_payable_date, next_pub_date, ...withoutNext } = dividend;
  await selectDividend(withoutNext);
  await view.getByText('HK.00700', { exact: true }).click();
  assert.equal(await view.getByText(next_statement, { exact: true }).count(), 0);
  const revenue = { symbol: 'HK.00700', period: '2025/FY', currency_code: 'HKD',
    breakdown_list: [
      { type: 1, item_list: [{ name: 'Product A', main_oper_income: '9007199254740993.1000', ratio: '62.5000' }] },
      { type: 4, item_list: [{ name: 'Region A', main_oper_income: '123456789.0000', ratio: '37.5000' }] }],
    screen_date_list: [{ date: 20251231, period_text: '2025/FY', financial_type: 1 },
      { date: 20241231, period_text: '2024/FY', financial_type: 1 }] };
  await select({ status: 'OK', ledger_revision: 2, provenance: { source: 'PROVIDER', provider: 'revenue-fixture', operation: 'read.revenue-breakdown' },
    data: { at: 1800000000000, source: 'AUTHENTICATED_ADAPTER', rows: [revenue], decimals: [{}] } });
  await view.getByText('HK.00700', { exact: true }).click();
  await view.getByText('2025/FY', { exact: true }).first().waitFor();
  await view.getByText('HKD', { exact: true }).waitFor();
  await view.getByText('Row 1', { exact: true }).click();
  await view.getByText('Product A', { exact: true }).click();
  await view.getByText(revenue.breakdown_list[0].item_list[0].main_oper_income, { exact: true }).waitFor();
  await view.getByText(revenue.breakdown_list[0].item_list[0].ratio, { exact: true }).waitFor();
  await view.getByText('Row 1 · 2025/FY', { exact: true }).click();
  await view.getByText('20251231', { exact: true }).waitFor();
  const earnings = { symbol: 'HK.00700', fiscal_year: 2026, period: 'Q4', currency_code: 'HKD',
    publish_time: 1794790400000, publish_type: 'AFTER_HOURS', scheme: 'https://example.com/earnings/2026-q4',
    highlights_content: 'Revenue expanded.\nMargins improved.', performance_insights: ['Revenue beat estimates', 'Margins improved'], indicators: [
      { indicator_type: 'OPERATING_REVENUE', actual_value: '123.4500', actual_yoy: '12.345678901234567',
        predict_value: '120.0000', predict_yoy: '10.2500', last_year_actual_value: '109.8700', surprise_diff: '3.4500',
        surprise_pct: '2.875000000000000001', surprise_label: 'BEAT', is_only_predict: false }] };
  await select({ status: 'OK', ledger_revision: 2, provenance: { source: 'PROVIDER', provider: 'earnings-card-fixture', operation: 'read.earnings-card' },
    data: { at: 1800000000000, source: 'AUTHENTICATED_ADAPTER', rows: [earnings], decimals: [{}] } });
  await view.getByText('Local file · read.earnings-card · origin unverified', { exact: true }).waitFor();
  await view.locator('summary').filter({ hasText: 'HK.00700' }).click();
  await view.getByText('Revenue beat estimates', { exact: true }).waitFor();
  await view.getByRole('heading', { name: 'Indicators', exact: true }).locator('..').getByText('Row 1', { exact: true }).click();
  await view.getByText(earnings.indicators[0].actual_yoy, { exact: true }).waitFor();
  await view.getByText(earnings.indicators[0].surprise_pct, { exact: true }).waitFor();
  const jpItem = { fy_end: 202603, period_type: 1, actual_value: '1,200.00', progress_rate: '80.125000000000000001',
    initial_company_forecast: '1,000.00', latest_company_forecast: '1,150.00', analyst_consensus: '1,180.00' };
  const jpProgress = { symbol: 'JP.7203', currency_code: 'JPY',
    overview: { fy_end: 202603, ordinary_profit: '1,234.50', performance_rate: '75.123400000000000001', announcement_date: '2026-05-12' },
    current_progress_rate: { fy_end: 202603, sales_progress_rate: '80.125000000000000001', op_progress_rate: '75.500000000000000001',
      rp_progress_rate: '76.250000000000000001', np_progress_rate: '74.750000000000000001' },
    sales_items: [jpItem], operating_profit_items: [], ordinary_profit_items: [], net_profit_items: [] };
  await select({ status: 'OK', ledger_revision: 2, provenance: { source: 'PROVIDER', provider: 'jp-progress-fixture', operation: 'read.jp-performance-progress' },
    data: { at: 1800000000000, source: 'AUTHENTICATED_ADAPTER', rows: [jpProgress], decimals: [{}] } });
  await view.getByText('Local file · read.jp-performance-progress · origin unverified', { exact: true }).waitFor();
  await view.locator('summary').filter({ hasText: 'JP.7203' }).click();
  await view.getByText(jpProgress.overview.performance_rate, { exact: true }).waitFor();
  await view.getByText(jpProgress.current_progress_rate.np_progress_rate, { exact: true }).waitFor();
  const sales = view.getByRole('heading', { name: 'Sales items', exact: true }).locator('..');
  await sales.getByText('Row 1', { exact: true }).click();
  await sales.getByText(jpItem.progress_rate, { exact: true }).waitFor();
  await sales.getByText(jpItem.actual_value, { exact: true }).waitFor();
  const jpRevision = { symbol: 'JP.7203', currency_code: 'JPY', announcement_date: '2026-05-12', fy_end: 202603,
    data_type: 'COMPANY_FORECAST', sales_value: '1,200.00', sales_revised_type: 'UP', op_value: '123.40', op_revised_type: 'UP',
    rp_value: '120.00', rp_revised_type: 'NOT_REVISED', np_value: '80.00', np_revised_type: 'DOWN' };
  await select({ status: 'OK', ledger_revision: 2, provenance: { source: 'PROVIDER', provider: 'jp-revision-fixture', operation: 'read.jp-performance-revised' },
    data: { at: 1800000000000, source: 'AUTHENTICATED_ADAPTER', rows: [jpRevision], decimals: [{}] } });
  await view.getByText('Local file · read.jp-performance-revised · origin unverified', { exact: true }).waitFor();
  await view.locator('summary').filter({ hasText: 'JP.7203' }).click();
  await view.getByText('COMPANY_FORECAST', { exact: true }).waitFor();
  await view.getByText(jpRevision.sales_value, { exact: true }).waitFor();
  await view.getByText(jpRevision.np_revised_type, { exact: true }).waitFor();
  const ownerPlateRows = [
    { symbol: 'US.FUTU', name: '富途控股', sc_name: '富途控股', tc_name: '富途控股', plate_code: 'US.LIST2517',
      plate_name: 'Popular Chinese Concept Stocks', plate_sc_name: '热门中概股', plate_tc_name: '熱門中概股', plate_type: 'CONCEPT' },
    { symbol: 'US.FUTU', name: '富途控股', plate_code: 'US.LIST2260', plate_name: '资本市场', plate_type: 'INDUSTRY' },
  ];
  await select({ status: 'OK', ledger_revision: 2,
    provenance: { source: 'PROVIDER', provider: 'owner-plate-fixture', operation: 'read.owner-plate' },
    data: { at: 1800000000000, source: 'AUTHENTICATED_ADAPTER', rows: ownerPlateRows, decimals: [{}, {}] } });
  await view.getByText('Local file · read.owner-plate · origin unverified', { exact: true }).waitFor();
  await view.getByText('Rows 1–2 of 2', { exact: true }).waitFor();
  const ownerPlateItems = view.locator('summary').filter({ hasText: 'US.FUTU' });
  await ownerPlateItems.nth(0).click();
  await ownerPlateItems.nth(1).click();
  for (const value of [ownerPlateRows[0].plate_tc_name, ownerPlateRows[0].plate_name,
    ownerPlateRows[1].plate_code, ownerPlateRows[1].plate_type]) await view.getByText(value, { exact: true }).waitFor();
  const rtDataPoint = { time: 1780450200000, open: '484.000', high: '484.500', low: '483.750',
    cur_price: '484.125000000000000001', raw_volume: 1355500, volume: '1355.500', turnover: '656062000.0000' };
  const rtDataRows = [
    { symbol: 'HK.00700', code: 'HK.00700', name: 'TENCENT', sc_name: '腾讯控股', tc_name: '騰訊控股',
      request_section: 'FULL', trade_section: 'MORNING', last_close: '481.600', volume_precision: 3, point_list: [rtDataPoint] },
    { symbol: 'HK.00700', code: 'HK.00700', name: 'TENCENT', request_section: 'FULL', trade_section: 'AFTERNOON',
      last_close: '481.600', volume_precision: 3, point_list: [] },
  ];
  const selectRtData = rows => select({ status: 'OK', ledger_revision: 2,
    provenance: { source: 'PROVIDER', provider: 'rt-data-fixture', operation: 'read.rt-data' },
    data: { at: 1800000000000, source: 'AUTHENTICATED_ADAPTER', market: { symbol: 'HK.00700' }, rows, decimals: rows.map(() => ({})) } });
  await selectRtData(rtDataRows);
  await view.getByText('Local file · read.rt-data · origin unverified', { exact: true }).waitFor();
  await view.getByText('Rows 1–2 of 2', { exact: true }).waitFor();
  const rtDataItems = view.locator('summary').filter({ hasText: 'HK.00700' });
  await rtDataItems.nth(0).click();
  for (const value of [rtDataRows[0].sc_name, rtDataRows[0].tc_name, rtDataRows[0].request_section,
    rtDataRows[0].trade_section, rtDataRows[0].last_close, '3']) await view.getByText(value, { exact: true }).waitFor();
  const pointList = view.getByRole('heading', { name: 'Point list', exact: true }).locator('..');
  await pointList.getByText('Row 1', { exact: true }).click();
  for (const value of Object.values(rtDataPoint)) await pointList.getByText(String(value), { exact: true }).waitFor();
  await rtDataItems.nth(1).click();
  await view.getByText('No rows on this page', { exact: true }).waitFor();
  await selectRtData([]);
  await view.getByText('No rows on this page', { exact: true }).waitFor();
  const snapshotRow = { symbol: 'HK.00700', code: 'HK.00700', name: 'TENCENT', update_time: 1792915200,
    data_date: '2026-11-24', last_price: '9007199254740993.100000000000000001', open_price: '484.000',
    high_price: '484.500', low_price: '483.750', prev_close_price: '481.600',
    volume: '9007199254740993', turnover: '656062000.000000000000000001', suspension: false,
    future_last_settle_price: '481.625000000000000001', future_position: '9007199254740993',
    future_position_change: '-9007199254740993',
    future_ex_data: { last_settle_price: '481.625000000000000001', position: '9223372036854775807',
      position_change: '-9223372036854775808' },
    event_contract_ex_data: { settle_result: 0, settle_value: '0.000000000000000001', settle_time: 1792915200,
      open_interest: '9007199254740993', liquidity: '42' } };
  const selectSnapshot = rows => select({ status: 'OK', ledger_revision: 2,
    provenance: { source: 'PROVIDER', provider: 'snapshot-fixture', operation: 'read.market-snapshot' },
    data: { at: 1800000000000, source: 'AUTHENTICATED_ADAPTER', market: { code_list: ['HK.00700', 'US.AAPL'] },
      rows, decimals: rows.map(() => ({})) } });
  await selectSnapshot([snapshotRow]);
  await view.getByText('Local file · read.market-snapshot · origin unverified', { exact: true }).waitFor();
  await view.getByText('Rows 1–1 of 1', { exact: true }).waitFor();
  await view.locator('summary').filter({ hasText: 'HK.00700' }).click();
  for (const value of [snapshotRow.last_price, snapshotRow.volume, snapshotRow.future_last_settle_price,
    snapshotRow.future_ex_data.last_settle_price, snapshotRow.future_ex_data.position,
    snapshotRow.future_ex_data.position_change, snapshotRow.event_contract_ex_data.open_interest])
    await view.getByText(value, { exact: true }).first().waitFor();
  await selectSnapshot([]);
  await view.getByText('No rows on this page', { exact: true }).waitFor();
  const backtest = { symbol: 'US.AAPL', indicator_id: 7, polarity: 'OVER_BOUGHT', period: 'MINUTE_1',
    occurs_total: 12, occurs_up: 8, occurs_down: 4, probability_up: '66.666666666666666667',
    probability_down: '33.333333333333333333', avg_change_pct: '1.234567890123456789',
    max_up_pct: '9.876543210987654321', max_down_pct: '-4.321098765432109876' };
  await select({ status: 'OK', ledger_revision: 2, provenance: { source: 'PROVIDER', provider: 'indicator-fixture', operation: 'read.indicator-backtest' },
    data: { at: 1800000000000, source: 'AUTHENTICATED_ADAPTER', rows: [backtest], decimals: [{}] } });
  await view.getByText('Local file · read.indicator-backtest · origin unverified', { exact: true }).waitFor();
  await view.getByText('Rows 1–1 of 1', { exact: true }).waitFor();
  await view.locator('summary').filter({ hasText: 'US.AAPL' }).click();
  for (const value of [backtest.polarity, backtest.period, String(backtest.indicator_id), String(backtest.occurs_total),
    backtest.probability_up, backtest.probability_down, backtest.avg_change_pct, backtest.max_up_pct, backtest.max_down_pct])
    await view.getByText(value, { exact: true }).waitFor();
  const polarity = { symbol: 'US.AAPL', period: 'HOUR_1', overall_score: '-12.34567890123456789', update_time: 1792915200123,
    items: [
      { indicator_id: 1, indicator_name: 'RSI', polarity: 'OVER_SOLD', values: ['20.123456789012345678', '30.000000000000000001'] },
      { indicator_id: 15, indicator_name: 'MACD', polarity: 'NEUTRAL', values: [] },
    ] };
  await select({ status: 'OK', ledger_revision: 2, provenance: { source: 'PROVIDER', provider: 'indicator-fixture', operation: 'read.indicator-polarity' },
    data: { at: 1800000000000, source: 'AUTHENTICATED_ADAPTER', rows: [polarity], decimals: [{}] } });
  await view.getByText('Local file · read.indicator-polarity · origin unverified', { exact: true }).waitFor();
  await view.locator('summary').filter({ hasText: 'US.AAPL' }).click();
  for (const value of [polarity.period, polarity.overall_score, String(polarity.update_time)])
    await view.getByText(value, { exact: true }).waitFor();
  const items = view.getByRole('heading', { name: 'Items', exact: true }).locator('..');
  await items.getByText('Row 1', { exact: true }).click();
  for (const value of [polarity.items[0].indicator_name, polarity.items[0].polarity, ...polarity.items[0].values])
    await items.getByText(value, { exact: true }).waitFor();
  await items.getByText('Row 2', { exact: true }).click();
  await items.getByText(polarity.items[1].indicator_name, { exact: true }).waitFor();
  await items.getByText(polarity.items[1].polarity, { exact: true }).waitFor();
  await items.getByText('No rows on this page', { exact: true }).waitFor();
  const historyBase = { symbol: 'HK.00700', financial_type: 4, is_current: false, pub_trading_day: 1773763200000,
    pub_trading_day_str: '2026-03-18', pub_time: 1773838800, pub_time_str: '2026-03-18 21:00:00', pub_type: 2,
    predict_vola_ratio_newest: '3.3470', predict_vola_ratio_highest: '4.6640', predict_vola_val_newest: '18.4635',
    predict_vola_val_highest: '25.7935', option_iv_crush: '2e-05', option_strike_date_iv_crush: '24.6610',
    trading_day: 1773849600000, trading_day_str: '2026-03-19', open_price: '9007199254740993.1000',
    close_price: '507.7000', highest_price: '524.2000', lowest_price: '506.7000', last_close_price: '545.2000',
    volume: 59432769 };
  const historyGroup = (year, current = false) => Array.from({ length: 30 }, (_, index) => ({ ...historyBase,
    fiscal_year: year, period_text: year + '/Q4', is_current: current, schedule_delta: index - 15,
    schedule_close_price: (500 + index / 10).toFixed(4),
    ...(year === 2024 && { pub_trading_day: 1700000000000, pub_trading_day_str: '2023-11-14',
      pub_time: 1700003600, pub_time_str: '2023-11-14 21:00:00', trading_day: 1700086400000,
      trading_day_str: '2023-11-15' }) }));
  const historyRows = [...historyGroup(2025, true), ...historyGroup(2024)];
  await select({ status: 'OK', ledger_revision: 2,
    provenance: { source: 'PROVIDER', provider: 'earnings-history-fixture', operation: 'read.earnings-price-history' },
    data: { at: 1800000000000, source: 'AUTHENTICATED_ADAPTER', rows: historyRows, decimals: historyRows.map(() => ({})) } });
  await view.getByText('Local file · read.earnings-price-history · origin unverified', { exact: true }).waitFor();
  await view.getByText('Rows 1–10 of 60', { exact: true }).waitFor();
  await view.getByRole('button', { name: 'Next rows' }).click();
  await view.getByText('Rows 11–20 of 60', { exact: true }).waitFor();
  await view.locator('summary').filter({ hasText: 'HK.00700 · 2025/Q4' }).first().click();
  await view.getByText(historyBase.open_price, { exact: true }).waitFor();
  await view.getByText(historyBase.option_iv_crush, { exact: true }).waitFor();
  const moveGroup = year => {
    const publication = Date.UTC(year, 0, 22) / 1000;
    return [-1, 0, 1].map(offset => ({ symbol: 'HK.00700', fiscal_year: year, financial_type: 1,
      period_text: year + '/Q1', pub_trading_day: publication,
      pub_trading_day_str: new Date(publication * 1000).toISOString().slice(0, 10), pub_type: 1,
      price_info_index: 1, day_offset: offset, trading_day: publication + offset * 86400,
      trading_day_str: new Date((publication + offset * 86400) * 1000).toISOString().slice(0, 10),
      open_price: '248.238789331', close_price: '9007199254740993.1000', highest_price: '251.093485501',
      lowest_price: '244.725317122', last_close_price: '246.242498303', option_iv: '31.0950', option_hv: '15.5880',
      volume: 54641725, volume_precision: 0 }));
  };
  const moveRows = [...moveGroup(2026), ...moveGroup(2025)];
  await select({ status: 'OK', ledger_revision: 2,
    provenance: { source: 'PROVIDER', provider: 'earnings-move-fixture', operation: 'read.earnings-price-move' },
    data: { at: 1800000000000, source: 'AUTHENTICATED_ADAPTER', rows: moveRows, decimals: moveRows.map(() => ({})),
      summary: { overview_recent_period_count: 2, overview_avg_earnings_day_change_pct: '-2.5000e-03' } } });
  await view.getByText('Local file · read.earnings-price-move · origin unverified', { exact: true }).waitFor();
  assert.equal(await view.getByText('Overview recent period count', { exact: true }).evaluate(dt => dt.nextElementSibling.textContent), '2');
  await view.getByText('-2.5000e-03', { exact: true }).waitFor();
  await view.getByText('Rows 1–6 of 6', { exact: true }).waitFor();
  await view.locator('summary').filter({ hasText: 'HK.00700 · 2026/Q1' }).nth(1).click();
  await view.getByText('9007199254740993.1000', { exact: true }).waitFor();
  await view.getByText('31.0950', { exact: true }).waitFor();
  await view.getByText('15.5880', { exact: true }).waitFor();
  const rows = Array.from({ length: 11 }, (_, i) => ({ symbol: 'HK.' + i, name: 'Example ' + i,
    factors: [{ factor: 'market_cap', raw: '9007199254740993', value: '9007199254740.993' }] }));
  const result = { status: 'OK', ledger_revision: 2, provenance: { source: 'PROVIDER', provider: 'screen-fixture', operation: 'read.stock-screen' },
    data: { at: 1800000000000, source: 'AUTHENTICATED_ADAPTER', rows, decimals: rows.map(() => ({})),
      pagination: { total: 32, completed: false, next_cursor: '17' } } };
  await select({ jsonrpc: '2.0', result: { isError: false, structuredContent: result } });
  await view.getByText('Rows 1–10 of 11', { exact: true }).waitFor();
  await view.getByRole('button', { name: 'Next rows' }).click();
  await view.getByText('HK.10', { exact: true }).click();
  await view.getByText('market_cap · 9007199254740.993', { exact: true }).click();
  await view.getByText('9007199254740993', { exact: true }).waitFor();
  await view.getByText('17', { exact: true }).waitFor();
  for (const [operation, row, summary, exact] of [
    ['read.dividend-calendar', { code: 'US.AAPL', name: 'Example', ex_date: '2026-10-16', record_date: null,
      dividend_payable_date: '', statement: 'USD 0.1000' }, 'US.AAPL · 2026-10-16', 'USD 0.1000'],
    ['read.economic-calendar', { article_id: 'economic-1', title: 'Rate announcement', item_type: 'ECONOMIC_DATA',
      timestamp: 1792108800, star: 5, country: 'US', previous: '2.1000%', actual: '' }, 'Rate announcement', '2.1000%'],
  ]) {
    await select({ status: 'OK', ledger_revision: 2, provenance: { source: 'PROVIDER', provider: 'calendar-fixture', operation },
      data: { at: 1800000000000, source: 'AUTHENTICATED_ADAPTER', rows: [row], decimals: [{}],
        pagination: { total: 2, completed: false, next_cursor: 'next/2' } } });
    await view.locator('summary').filter({ hasText: summary }).click();
    await view.getByText(exact, { exact: true }).waitFor();
    await view.getByText('next/2', { exact: true }).waitFor();
  }
  const plate = { symbol: 'HK.02318', name: 'Ping An', sc_name: '中国平安', tc_name: '中國平安',
    valuation_val: '9007199254740993.1000', forward_value: '5.792',
    valuation_percentile: '18.8452285', market_cap: '9007199254740993.1000' };
  await select({ status: 'OK', ledger_revision: 2,
    provenance: { source: 'PROVIDER', provider: 'plate-fixture', operation: 'read.plate-stocks' },
    data: { at: 1800000000000, source: 'AUTHENTICATED_ADAPTER', rows: [plate], decimals: [{}],
      pagination: { completed: false, next_cursor: '2', next_page_token: '2', total: 19 } } });
  await view.locator('summary').filter({ hasText: plate.symbol }).click();
  for (const value of [plate.sc_name, plate.tc_name, plate.valuation_val, plate.forward_value,
    plate.valuation_percentile, plate.market_cap, '2', '19'])
    await view.getByText(value, { exact: true }).first().waitFor();
  for (const operation of ['read.economic-calendar-hot', 'read.economic-calendar-search']) {
    const event = { event_text: 'US CPI', previous: '0.1000%', predictive: '0.2000%', announce: '0.3000%',
      currency: 'USD', unit: '%', detail_url: '', star: 5, event_time: 1781784000,
      country: 1, unique_id: 9007199254740991 };
    await select({ status: 'OK', ledger_revision: 2,
      provenance: { source: 'PROVIDER', provider: 'economic-fixture', operation },
      data: { at: 1800000000000, source: 'AUTHENTICATED_ADAPTER', rows: [event], decimals: [{}],
        pagination: { completed: false, next_cursor: 'next/3', next_page_token: 'next/3' } } });
    await view.locator('summary').filter({ hasText: 'Row 1' }).click();
    for (const value of [event.previous, event.predictive, event.announce, event.currency,
      event.unit, '5', '1781784000', '1', '9007199254740991', 'next/3'])
      await view.getByText(value, { exact: true }).first().waitFor();
  }
  const community = { id: 'community-1', community_type: 'FEED', title: 'Fixture AI discussion', publish_time: 1799999999000,
    url: 'https://example.com/community/1', cover_image: 'https://example.com/cover/1.png' };
  await select({ status: 'OK', ledger_revision: 2, provenance: { source: 'PROVIDER', provider: 'community-fixture', operation: 'read.community-search' },
    data: { at: 1800000000000, source: 'AUTHENTICATED_ADAPTER', rows: [community], decimals: [{}] } });
  await view.locator('summary').filter({ hasText: community.title }).click();
  for (const value of [community.id, community.community_type, String(community.publish_time), community.url, community.cover_image])
    await view.getByText(value, { exact: true }).waitFor();
  const hotStocks = [
    { code: 'US.TSLA', market: 'HK', name: 'Tesla', sc_name: '特斯拉', tc_name: '特斯拉', sec_type: 0 },
    { code: 'HK.00700', market: 'US', name: 'Tencent', sc_name: '腾讯控股', tc_name: '騰訊控股', sec_type: 'EQUITY' },
  ];
  await select({ status: 'OK', ledger_revision: 2, provenance: { source: 'PROVIDER', provider: 'hot-stocks-fixture', operation: 'read.search-hot-stocks' },
    data: { at: 1800000000000, source: 'AUTHENTICATED_ADAPTER', rows: hotStocks, decimals: [{}, {}] } });
  await view.locator('summary').filter({ hasText: 'US.TSLA' }).click();
  await view.getByText('HK', { exact: true }).waitFor();
  await view.getByText('0', { exact: true }).waitFor();
  await view.locator('summary').filter({ hasText: 'HK.00700' }).click();
  await view.getByText('US', { exact: true }).waitFor();
  await view.getByText('EQUITY', { exact: true }).waitFor();
  const hotTopic = { item_id: 'topic-1', text: 'Fixture trending topic', hot_value: '9007199254740993.1000', url_scheme: 'moomoo://topic/1' };
  await select({ status: 'OK', ledger_revision: 2, provenance: { source: 'PROVIDER', provider: 'hot-topics-fixture', operation: 'read.search-hot-topics' },
    data: { at: 1800000000000, source: 'AUTHENTICATED_ADAPTER', rows: [hotTopic], decimals: [{}] } });
  await view.locator('summary').filter({ hasText: hotTopic.text }).click();
  for (const value of [hotTopic.item_id, hotTopic.hot_value, hotTopic.url_scheme]) await view.getByText(value, { exact: true }).waitFor();
  await select({ ...calendar, eps_actual: 0 });
  await view.getByText(/calendar fixture checksum does not match/).waitFor();
  assert.equal(await view.getByText('9007199254740993', { exact: true }).count(), 0);
  await view.getByRole('button', { name: 'Clear preview' }).click();
  assert.equal(await file.inputValue(), '');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await view.locator(':scope > summary').click();
}
