import test from 'node:test';
import assert from 'node:assert/strict';
import { researchMapping } from '../runtime/moomoo-research.mjs';
import { marketRestMapping, marketRestSpecs, requiresMarketRest } from '../runtime/moomoo-market-rest.mjs';
import { marketRestRoutes, describeMoomooResearch, buildMoomooMarketRequest, buildMoomooFinancialsArguments } from 'agentic-gateway/connectors/moomoo-market-rest';
import { researchRestTools } from '../src/moomoo-research-tools.mjs';
import { sha } from '../runtime/core.mjs';
import { createMcpMarketReadAdapter } from '../runtime/mcp-market-read.mjs';
import { attestation, candidate, definition, now, researchRead, scope } from './runtime-rest-market-fixture.mjs';

test('dividend statistics are REST-only and preserve summary decimals, dividend events and newest-first annual rows', async t => {
  const operation = 'read.dividend-statistics', spec = marketRestSpecs[operation], inputs = { symbol: 'HK.00700' };
  assert.equal(requiresMarketRest(operation, spec.tool), true);
  assert.equal(Object.hasOwn(researchMapping.operations, operation), false);
  const mcpMapping = { ...marketRestMapping, protocol: '2025-11-25' };
  const mcpProvider = { ...definition, mapping: mcpMapping, mapping_digest: sha(mcpMapping),
    transport: { kind: 'MCP', origin: 'https://webapi.moomoo.com/mcp', protocol: mcpMapping.protocol } };
  assert.throws(() => createMcpMarketReadAdapter({ provider: mcpProvider, token: 'fixture-token-000000', mapping: mcpMapping,
    attestation, scope, candidate, now }), /INVALID_MAPPING/);
  const data = { dividend_count: 42, dividend_yield_ttm: 1.2345678901234567, payout_ratio_lfy: '25.5000', distribution_frequency: 4,
    recent_dividend: { statement: 'USD 0.2500 per share', ex_date: '2026-11-10', payable_date: '2026-11-20',
      pub_date: '2026-10-30', ex_date_timestamp: 1794806400 },
    next_dividend: { statement: 'USD 0.2750 per share', ex_date: '2027-02-10', payable_date: '2027-02-20', pub_date: '2027-01-30' },
    annual_dividends: [
      { year: '2026', annual_dividend_per_share: '9007199254740993.1000', annual_dividend_yield: '2e-05', currency: 'USD' },
      { year: '2025', annual_dividend_per_share: '1.1250', annual_dividend_yield: '2.2500', currency: 'USD' },
    ] };
  const result = await researchRead(t, operation, inputs, { ret_code: 0, data }, calls =>
    assert.deepEqual(calls.map(call => call.url), ['https://webapi.moomoo.com/api/v1.0/quote/HK.00700/corporate-actions/dividend-statistics']));
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].symbol, inputs.symbol);
  assert.equal(result.rows[0].dividend_count, 42);
  assert.equal(result.rows[0].dividend_yield_ttm, String(data.dividend_yield_ttm));
  assert.equal(result.rows[0].payout_ratio_lfy, '25.5000');
  assert.equal(result.rows[0].distribution_frequency, 4);
  assert.equal(result.rows[0].recent_statement, data.recent_dividend.statement);
  assert.equal(result.rows[0].recent_ex_date, '2026-11-10');
  assert.equal(result.rows[0].recent_ex_date_timestamp, 1794806400);
  assert.equal(result.rows[0].next_statement, data.next_dividend.statement);
  assert.equal(result.rows[0].next_ex_date, '2027-02-10');
  assert.deepEqual(result.rows[0].annual_dividends, data.annual_dividends);
  assert.deepEqual(result.decimals, [{}]);
  assert.equal(result.pagination, undefined);
  const counted = await researchRead(t, operation, { ...inputs, annual_count: 2 }, { ret_code: 0, data }, calls =>
    assert.equal(new URL(calls[0].url).searchParams.get('annual_count'), '2'));
  assert.equal(counted.rows[0].annual_dividends.length, 2);
  const empty = await researchRead(t, operation, inputs, { ret_code: 0, data: { ...data, next_dividend: {}, annual_dividends: [] } });
  assert.equal(Object.hasOwn(empty.rows[0], 'next_statement'), false);
  assert.deepEqual(empty.rows[0].annual_dividends, []);
  for (const [code, reason] of [[-3, 'INVALID_PARAMETER'], [-7, 'INVALID_SYMBOL'], [-8, 'UNSUPPORTED'],
    [-9, 'PERMISSION_DENIED|SCOPE_DENIED'], [-10, 'NO_DATA'], [-11, 'RATE_LIMITED'], [-2, 'PROVIDER_ERROR']])
    await assert.rejects(researchRead(t, operation, inputs, { ret_code: code }), new RegExp(reason));
  const zeroCalls = calls => assert.equal(calls.length, 0);
  for (const bad of [{ symbol: 'hk.00700' }, { ...inputs, annual_count: 0 }, { ...inputs, annual_count: 31 },
    { ...inputs, annual_count: 1.5 }, { ...inputs, annual_count: '2' }, { ...inputs, account: 'private' }])
    await assert.rejects(researchRead(t, operation, bad, {}, zeroCalls), /INVALID_PARAMETER/);
  await assert.rejects(researchRead(t, operation, { ...inputs, annual_count: 2 }, { ret_code: 0, data }, zeroCalls, inputs), /SCOPE_DENIED/);
  await assert.rejects(researchRead(t, operation, inputs, { ret_code: 0, data, pagination: { has_more: true } }), /INCOMPLETE_PAGE/);
  await assert.rejects(researchRead(t, operation, inputs, { ret_code: 0, data: { ...data,
    annual_dividends: [...data.annual_dividends].reverse() } }), /INVALID_PAGE/);
});

test('financial estimates are REST-only and preserve selectors, aggregate periods, exact values and provider refusals', async t => {
  const operation = 'read.financial-estimates', spec = marketRestSpecs[operation];
  const inputs = { symbol: 'HK.00700', estimate_type: 'EPS_GAAP', period_type: 'QUARTERLY', hist_count: 2, fut_count: 2 };
  assert.equal(requiresMarketRest(operation, spec.tool), true);
  assert.equal(Object.hasOwn(researchMapping.operations, operation), false);
  const mcpMapping = { ...marketRestMapping, protocol: '2025-06-18' };
  const mcpProvider = { ...definition, mapping: mcpMapping, mapping_digest: sha(mcpMapping),
    transport: { kind: 'MCP', origin: 'https://webapi.moomoo.com/mcp', protocol: mcpMapping.protocol } };
  assert.throws(() => createMcpMarketReadAdapter({ provider: mcpProvider, token: 'fixture-token-000000', mapping: mcpMapping,
    attestation, scope, candidate, now }), /INVALID_MAPPING/);
  const estimate = (year, quarter, period, actual, consensus, analysts = 12) => ({ fiscal_year: year,
    fiscal_quarter: quarter, period_str: period, actual_value: actual, consensus_mean: consensus,
    num_analysts: analysts, currency: 'HKD' });
  const data = { period_type: 'QUARTERLY', currency: 'HKD', historical_estimates: [
    estimate(2025, 4, '2025/Q4', '9007199254740993.1000', '-2.5000e-03', 0),
    estimate(2025, 3, '2025/Q3', '12.3400', '13.4500', 8)],
    future_estimates: [estimate(2026, 1, '2026/Q1', '14.0000', '15.1250'),
      estimate(2026, 2, '2026/Q2', '16.0000', '17.2500', 21)] };
  const result = await researchRead(t, operation, inputs, { ret_code: 0, data }, calls => {
    assert.deepEqual(calls.map(call => call.url), ['https://webapi.moomoo.com/api/v1.0/quote/HK.00700/financials/estimate?estimate_type=EPS_GAAP&period_type=QUARTERLY&hist_count=2&fut_count=2']);
  });
  assert.deepEqual(result.rows, [{ symbol: inputs.symbol, ...data }]);
  assert.equal(result.rows[0].historical_estimates[0].actual_value, '9007199254740993.1000');
  assert.equal(result.rows[0].historical_estimates[0].consensus_mean, '-2.5000e-03');
  assert.deepEqual(result.decimals, [{}]);
  assert.equal(result.pagination, undefined);
  const emptyData = { ...data, historical_estimates: [], future_estimates: [] };
  const defaults = await researchRead(t, operation, { symbol: inputs.symbol }, { ret_code: 0, data: emptyData }, calls =>
    assert.equal(calls[0].url, 'https://webapi.moomoo.com/api/v1.0/quote/HK.00700/financials/estimate'));
  assert.deepEqual(defaults.rows[0].historical_estimates, []);
  assert.deepEqual(defaults.rows[0].future_estimates, []);
  const zero = await researchRead(t, operation, { symbol: inputs.symbol, hist_count: 0, fut_count: 0 },
    { ret_code: 0, data: emptyData }, calls => assert.match(calls[0].url, /[?&]hist_count=0&fut_count=0$/));
  assert.equal(zero.rows.length, 1);
  for (const [code, reason] of [[-3, 'INVALID_PARAMETER'], [-7, 'INVALID_SYMBOL'], [-8, 'UNSUPPORTED'],
    [-9, 'PERMISSION_DENIED|SCOPE_DENIED'], [-10, 'NO_DATA'], [-11, 'RATE_LIMITED'], [-2, 'PROVIDER_ERROR']])
    await assert.rejects(researchRead(t, operation, inputs, { ret_code: code }), new RegExp(reason));
  const zeroCalls = calls => assert.equal(calls.length, 0);
  for (const bad of [{ symbol: 'hk.00700' }, { ...inputs, estimate_type: 'EPS' }, { ...inputs, period_type: 'MONTHLY' },
    { ...inputs, hist_count: -1 }, { ...inputs, hist_count: 21 }, { ...inputs, hist_count: 1.5 },
    { ...inputs, hist_count: '2' }, { ...inputs, fut_count: -1 }, { ...inputs, fut_count: 21 },
    { ...inputs, account: 'private' }])
    await assert.rejects(researchRead(t, operation, bad, {}, zeroCalls), /INVALID_PARAMETER/);
  await assert.rejects(researchRead(t, operation, { ...inputs, fut_count: 1 }, { ret_code: 0, data }, zeroCalls, inputs), /SCOPE_DENIED/);
  await assert.rejects(researchRead(t, operation, inputs, { ret_code: 0, data, pagination: { has_more: true } }), /INCOMPLETE_PAGE/);
  const many = Array.from({ length: 21 }, (_, index) => estimate(2000 + index, 1, (2000 + index) + '/Q1', '1.00', '1.00'));
  for (const malformed of [
    { ...data, period_type: 'MONTHLY' }, { ...data, currency: 'USD' },
    { ...data, historical_estimates: many },
    { ...data, historical_estimates: [data.historical_estimates[0], data.historical_estimates[0]] },
    { ...data, future_estimates: [data.historical_estimates[0]] },
    { ...data, historical_estimates: [{ ...data.historical_estimates[0], period_str: '2025/Q3' }] },
    { ...data, historical_estimates: [{ ...data.historical_estimates[0], actual_value: null }] },
    { ...data, historical_estimates: [{ ...data.historical_estimates[0], num_analysts: Number.MAX_SAFE_INTEGER + 1 }] },
  ]) await assert.rejects(researchRead(t, operation, inputs, { ret_code: 0, data: malformed }), /INVALID_PAGE|CURRENCY_MISMATCH|PRECISION_UNKNOWN/);
  await assert.rejects(researchRead(t, operation, { ...inputs, hist_count: 1 }, { ret_code: 0, data }), /INVALID_PAGE/);
});

test('revenue breakdown binds fiscal selectors, preserves nested exact decimals and screening dates, and rejects selector drift', async t => {
  const operation = 'read.revenue-breakdown', inputs = { symbol: 'HK.00700', date: 20251231, financial_type: 1, currency_code: 'HKD' };
  assert.equal(requiresMarketRest(operation, marketRestSpecs[operation].tool), false);
  const data = { period: '2025/FY', currency_code: 'HKD',
    breakdown_list: [
      { type: 1, item_list: [{ name: 'Product A', main_oper_income: '9007199254740993.1000', ratio: '62.5000' }] },
      { type: 4, item_list: [{ name: 'Region A', main_oper_income: '123456789.0000', ratio: '37.5000' }] }],
    screen_date_list: [{ date: 20251231, period_text: '2025/FY', financial_type: 1 },
      { date: 20241231, period_text: '2024/FY', financial_type: 1 }] };
  const result = await researchRead(t, operation, inputs, { ret_code: 0, data }, calls => {
    const url = new URL(calls[0].url);
    assert.equal(url.pathname, '/api/v1.0/quote/HK.00700/financials/revenue-breakdown');
    assert.equal(url.searchParams.get('date'), '20251231');
    assert.equal(url.searchParams.get('financial_type'), '1');
    assert.equal(url.searchParams.get('currency_code'), 'HKD');
  });
  assert.equal(result.rows.length, 1);
  assert.deepEqual(result.rows[0], { symbol: inputs.symbol, ...data });
  assert.equal(result.rows[0].breakdown_list[0].item_list[0].main_oper_income, '9007199254740993.1000');
  assert.equal(result.rows[0].breakdown_list[0].item_list[0].ratio, '62.5000');
  assert.deepEqual(result.rows[0].screen_date_list.map(row => row.date), [20251231, 20241231]);
  assert.deepEqual(result.decimals, [{}]);
  assert.equal(result.pagination, undefined);
  const empty = await researchRead(t, operation, { symbol: inputs.symbol },
    { ret_code: 0, data: { ...data, breakdown_list: [], screen_date_list: [] } });
  assert.deepEqual(empty.rows[0].breakdown_list, []);
  assert.deepEqual(empty.rows[0].screen_date_list, []);
  await assert.rejects(researchRead(t, operation, inputs,
    { ret_code: 0, data: { ...data, screen_date_list: [data.screen_date_list[1]] } }), /PERIOD_MISMATCH/);
  await assert.rejects(researchRead(t, operation, inputs,
    { ret_code: 0, data: { ...data, screen_date_list: [{ date: 20251231, period_text: '2025/FY', financial_type: 2 }] } }), /PERIOD_MISMATCH/);
  await assert.rejects(researchRead(t, operation, inputs, { ret_code: 0, data: { ...data, currency_code: 'USD' } }), /CURRENCY_MISMATCH/);
  for (const [code, reason] of [[-3, 'INVALID_PARAMETER'], [-7, 'INVALID_SYMBOL'], [-8, 'UNSUPPORTED'],
    [-9, 'PERMISSION_DENIED|SCOPE_DENIED'], [-10, 'NO_DATA'], [-11, 'RATE_LIMITED'], [-2, 'PROVIDER_ERROR']])
    await assert.rejects(researchRead(t, operation, inputs, { ret_code: code }), new RegExp(reason));
  const zeroCalls = calls => assert.equal(calls.length, 0);
  for (const bad of [{ symbol: 'hk.00700' }, { ...inputs, date: -1 }, { ...inputs, date: 100000000000 },
    { ...inputs, date: 1.5 }, { ...inputs, financial_type: 9 }, { ...inputs, financial_type: '1' },
    { ...inputs, currency_code: 'hkd' }, { ...inputs, currency_code: 'X'.repeat(11) }, { ...inputs, account: 'private' }])
    await assert.rejects(researchRead(t, operation, bad, {}, zeroCalls), /INVALID_PARAMETER/);
  await assert.rejects(researchRead(t, operation, { ...inputs, financial_type: 2 }, { ret_code: 0, data }, zeroCalls, inputs), /SCOPE_DENIED/);
  await assert.rejects(researchRead(t, operation, inputs, { ret_code: 0, data, pagination: { has_more: true } }), /INCOMPLETE_PAGE/);
});

test('earnings cards are REST-only and sign bounded insights, indicators and exact percentage tokens', async t => {
  const operation = 'read.earnings-card', spec = marketRestSpecs[operation], inputs = { symbol: 'HK.00700', currency_code: 'HKD' };
  assert.equal(requiresMarketRest(operation, spec.tool), true);
  assert.equal(Object.hasOwn(researchMapping.operations, operation), false);
  assert.throws(() => buildMoomooFinancialsArguments(spec.tool, inputs), /INVALID_MAPPING/);
  const indicator = { indicator_type: 'OPERATING_REVENUE', actual_value: '123.4500', actual_yoy: 12.345678901234567,
    predict_value: '120.0000', predict_yoy: 10.25, last_year_actual_value: '109.8700',
    surprise_diff: '3.4500', surprise_pct: 2.332673303408927, surprise_label: 'BEAT', is_only_predict: false };
  const data = { fiscal_year: 2026, period: 'Q4', currency_code: 'HKD', publish_time: 1794790400000,
    publish_type: 'AFTER_HOURS', scheme: 'https://example.com/earnings/2026-q4',
    highlights_content: 'Revenue expanded while margins improved.\nGuidance remains unchanged.',
    performance_insights: ['Revenue exceeded the company forecast.', 'Operating profit improved year over year.'],
    indicators: [indicator] };
  const result = await researchRead(t, operation, inputs, { ret_code: 0, data }, calls =>
    assert.deepEqual(calls.map(call => call.url), ['https://webapi.moomoo.com/api/v1.0/quote/HK.00700/financials/earnings-card?currency_code=HKD']));
  assert.deepEqual(result.rows, [{ symbol: inputs.symbol, ...data, indicators: [{ ...indicator,
    actual_yoy: String(indicator.actual_yoy), predict_yoy: String(indicator.predict_yoy), surprise_pct: String(indicator.surprise_pct) }] }]);
  assert.equal(result.rows[0].indicators[0].actual_yoy, String(indicator.actual_yoy));
  assert.equal(result.rows[0].indicators[0].predict_yoy, String(indicator.predict_yoy));
  assert.equal(result.rows[0].indicators[0].surprise_pct, String(indicator.surprise_pct));
  assert.deepEqual(result.decimals, [{}]);
  assert.equal(result.pagination, undefined);
  const empty = await researchRead(t, operation, { symbol: inputs.symbol }, {
    ret_code: 0, data: { ...data, performance_insights: [], indicators: [] } }, calls =>
    assert.equal(calls[0].url, 'https://webapi.moomoo.com/api/v1.0/quote/HK.00700/financials/earnings-card'));
  assert.deepEqual(empty.rows[0].performance_insights, []);
  assert.deepEqual(empty.rows[0].indicators, []);
  for (const [code, reason] of [[-3, 'INVALID_PARAMETER'], [-7, 'INVALID_SYMBOL'], [-10, 'NO_DATA'], [-2, 'PROVIDER_ERROR']])
    await assert.rejects(researchRead(t, operation, inputs, { ret_code: code }), new RegExp(reason));
  const zeroCalls = calls => assert.equal(calls.length, 0);
  for (const bad of [{ symbol: 'hk.00700' }, { ...inputs, currency_code: 'hkd' },
    { ...inputs, currency_code: 'X'.repeat(11) }, { ...inputs, account: 'private' }])
    await assert.rejects(researchRead(t, operation, bad, {}, zeroCalls), /INVALID_PARAMETER/);
  await assert.rejects(researchRead(t, operation, { ...inputs, currency_code: 'USD' }, { ret_code: 0, data }, zeroCalls, inputs), /SCOPE_DENIED/);
  await assert.rejects(researchRead(t, operation, inputs, { ret_code: 0, data, pagination: { has_more: true } }), /INCOMPLETE_PAGE/);
  for (const malformed of [
    { ...data, indicators: [indicator, indicator] },
    { ...data, indicators: [{ ...indicator, actual_yoy: 'NaN' }] },
    { ...data, performance_insights: Array.from({ length: 101 }, () => 'insight') },
  ]) await assert.rejects(researchRead(t, operation, inputs, { ret_code: 0, data: malformed }), /INVALID_PAGE|PRECISION_UNKNOWN/);
});

test('JP progress and revisions are REST-only and sign JP-bound aggregates without MCP mappings', async t => {
  const jpSymbol = 'JP.7203', inputs = { symbol: jpSymbol };
  const progressOperation = 'read.jp-performance-progress', revisedOperation = 'read.jp-performance-revised';
  for (const operation of [progressOperation, revisedOperation]) {
    const spec = marketRestSpecs[operation];
    assert.equal(requiresMarketRest(operation, spec.tool), true);
    assert.equal(Object.hasOwn(researchMapping.operations, operation), false);
    assert.throws(() => buildMoomooFinancialsArguments(spec.tool, inputs), /INVALID_MAPPING/);
  }
  const item = (period, rate) => ({ fy_end: 202603, period_type: period, actual_value: '1,200.00', progress_rate: rate,
    initial_company_forecast: '1,000.00', latest_company_forecast: '1,150.00', analyst_consensus: '1,180.00' });
  const progress = { currency_code: 'JPY', overview: { fy_end: 202603, ordinary_profit: '1,234.50',
    performance_rate: 75.12345678901234, announcement_date: '2026-05-12' },
    current_progress_rate: { fy_end: 202603, sales_progress_rate: 80.125, op_progress_rate: 75.5,
      rp_progress_rate: 76.25, np_progress_rate: 74.75 },
    sales_items: [item(1, 80.125), item(2, 81.25)], operating_profit_items: [item(1, 75.5)],
    ordinary_profit_items: [], net_profit_items: [] };
  const progressResult = await researchRead(t, progressOperation, inputs, { ret_code: 0, data: progress }, calls =>
    assert.deepEqual(calls.map(call => call.url), ['https://webapi.moomoo.com/api/v1.0/quote/JP.7203/financials/jp-performance-progress']));
  const projectedProgress = { ...progress,
    overview: { ...progress.overview, performance_rate: String(progress.overview.performance_rate) },
    current_progress_rate: { ...progress.current_progress_rate,
      sales_progress_rate: String(progress.current_progress_rate.sales_progress_rate),
      op_progress_rate: String(progress.current_progress_rate.op_progress_rate),
      rp_progress_rate: String(progress.current_progress_rate.rp_progress_rate),
      np_progress_rate: String(progress.current_progress_rate.np_progress_rate) },
    sales_items: progress.sales_items.map(row => ({ ...row, progress_rate: String(row.progress_rate) })),
    operating_profit_items: progress.operating_profit_items.map(row => ({ ...row, progress_rate: String(row.progress_rate) })) };
  assert.deepEqual(progressResult.rows, [{ symbol: jpSymbol, ...projectedProgress }]);
  assert.equal(progressResult.rows[0].overview.performance_rate, String(progress.overview.performance_rate));
  assert.equal(progressResult.rows[0].current_progress_rate.sales_progress_rate, '80.125');
  assert.equal(progressResult.rows[0].sales_items[0].progress_rate, '80.125');
  assert.deepEqual(progressResult.decimals, [{}]);
  assert.equal(progressResult.pagination, undefined);
  const revised = { currency_code: 'JPY', items: [
    { announcement_date: '2026-05-12', fy_end: 202603, data_type: 'COMPANY_FORECAST', sales_value: '1,200.00',
      sales_revised_type: 'UP', op_value: '123.40', op_revised_type: 'UP',
      rp_value: '120.00', rp_revised_type: 'NOT_REVISED', np_value: '80.00', np_revised_type: 'DOWN' },
    { announcement_date: '2026-02-10', fy_end: 202603, data_type: 'COMPANY_ACTUAL', sales_value: '1,180.00',
      sales_revised_type: 'FIRST', op_value: '120.00', op_revised_type: 'FIRST',
      rp_value: '118.00', rp_revised_type: 'FIRST', np_value: '79.00', np_revised_type: 'FIRST' }] };
  const revisedResult = await researchRead(t, revisedOperation, inputs, { ret_code: 0, data: revised }, calls =>
    assert.deepEqual(calls.map(call => call.url), ['https://webapi.moomoo.com/api/v1.0/quote/JP.7203/financials/jp-performance-revised']));
  assert.deepEqual(revisedResult.rows, revised.items.map(row => ({ symbol: jpSymbol, currency_code: revised.currency_code, ...row })));
  assert.deepEqual(revisedResult.decimals, [{}, {}]);
  assert.equal(revisedResult.pagination, undefined);
  assert.deepEqual((await researchRead(t, revisedOperation, inputs, { ret_code: 0,
    data: { currency_code: 'JPY', items: [] } })).rows, []);
  for (const operation of [progressOperation, revisedOperation]) {
    for (const [code, reason] of [[-3, 'INVALID_PARAMETER'], [-7, 'INVALID_SYMBOL'], [-10, 'NO_DATA'], [-2, 'PROVIDER_ERROR']])
      await assert.rejects(researchRead(t, operation, inputs, { ret_code: code }), new RegExp(reason));
    const zeroCalls = calls => assert.equal(calls.length, 0);
    for (const bad of [{ symbol: 'HK.00700' }, { symbol: 'jp.7203' }, { ...inputs, account: 'private' }])
      await assert.rejects(researchRead(t, operation, bad, {}, zeroCalls), /INVALID_PARAMETER/);
    await assert.rejects(researchRead(t, operation, inputs, { ret_code: 0, data: operation === progressOperation ? progress : revised,
      pagination: { has_more: true } }), /INCOMPLETE_PAGE/);
  }
  const zeroCalls = calls => assert.equal(calls.length, 0);
  await assert.rejects(researchRead(t, progressOperation, { symbol: 'JP.7204' }, { ret_code: 0, data: progress }, zeroCalls, inputs), /SCOPE_DENIED/);
  for (const malformed of [
    { ...progress, overview: [] },
    { ...progress, overview: { ...progress.overview, fy_end: 10001 } },
    { ...progress, sales_items: [progress.sales_items[0], progress.sales_items[0]] },
  ]) await assert.rejects(researchRead(t, progressOperation, inputs, { ret_code: 0, data: malformed }), /INVALID_PAGE/);
  await assert.rejects(researchRead(t, revisedOperation, inputs, { ret_code: 0,
    data: { ...revised, items: [revised.items[0], revised.items[0]] } }), /INVALID_PAGE/);
});

test('sector lookup preserves opaque IDs and provider refusals', async t => {
  const inputs = { market: 'HK', plate_class: 'INDUSTRY' };
  const sector = { code: 'HK.LIST001', plate_id: 'LIST001', plate_name: 'Transport' };
  const result = await researchRead(t, 'read.plate', inputs,
    { ret_code: 0, data: { plate_list: [sector] } }, calls => {
      assert.equal(calls[0].url, 'https://webapi.moomoo.com/api/v1.0/quote/plate-list?market=HK&plate_class=INDUSTRY');
    });
  assert.deepEqual(result.rows, [sector]);
  await assert.rejects(researchRead(t, 'read.plate', { ...inputs, plate_class: 'REGION' }, { ret_code: -8 }), /UNSUPPORTED/);
  await assert.rejects(researchRead(t, 'read.plate', { ...inputs, plate_class: 'invalid' }, {},
    calls => assert.equal(calls.length, 0)), /INVALID_PARAMETER/);
});

test('Hong Kong IPO listings preserve absent prices and dates and omit private application fields', async t => {
  const inputs = { market: 'HK', request_type: 10 };
  const offering = { code: 'HK.12345', name: 'Fixture', list_time: '--', lot_size: 100,
    ipo_price_min: 0, ipo_price_max: 0, list_price: '18.5000', apply_status: 'PRIVATE' };
  const result = await researchRead(t, 'read.ipo', inputs, { ret_code: 0, data: [offering] },
    calls => assert.equal(calls[0].url, 'https://webapi.moomoo.com/api/v1.0/quote/ipo-list/hk?request_type=10'));
  assert.deepEqual(result.rows, [{ code: offering.code, name: 'Fixture', list_time: null, lot_size: 100,
    ipo_price_min: null, ipo_price_max: null, list_price: 18.5 }]);
  assert.equal(result.decimals[0].list_price, '18.5000');
  for (const wrong of [{ market: 'US' }, { market: 'HK', request_type: 12 }]) {
    await assert.rejects(researchRead(t, 'read.ipo', wrong, {}, calls => assert.equal(calls.length, 0)), /INVALID_PARAMETER/);
  }
  await assert.rejects(researchRead(t, 'read.ipo', inputs, { ret_code: 0, data: [{ ...offering, code: 'US.DEMO' }] }), /SOURCE_MAPPING_REQUIRED/);
  const empty = await researchRead(t, 'read.ipo', inputs, { ret_code: 0, data: [] });
  assert.deepEqual(empty.rows, []);
});

test('news search projects only headline metadata and keeps news IDs opaque', async t => {
  const inputs = { keyword: 'A & B', lang: 'en', source_ids: '2,42', page_size: 1 };
  const headline = { news_id: '90071992547409931', title: 'Fixture headline', news_type: 'REPORT',
    source: 'Fixture wire', publish_time: 1795490000000 };
  const result = await researchRead(t, 'read.news', inputs, { ret_code: 0, data: { items: [
    { ...headline, content: '<p>private article</p>', files: ['attachment'], source_url: 'https://example.invalid/' }
  ] } }, calls => {
    const url = new URL(calls[0].url);
    assert.equal(url.pathname, '/api/v1.0/news/search');
    for (const [key, value] of Object.entries(inputs)) assert.equal(url.searchParams.get(key), String(value));
  });
  assert.deepEqual(result.rows, [headline]);
  const rows = items => ({ ret_code: 0, data: { items } });
  await assert.rejects(researchRead(t, 'read.news', inputs, rows([headline, headline])), /INVALID_PAGE/);
  await assert.rejects(researchRead(t, 'read.news', inputs, rows([{ ...headline, news_id: 2 ** 53 }])), /PRECISION_UNKNOWN/);
  for (const wrong of [{ keyword: ' ' }, { keyword: 'x'.repeat(201) }, { source_ids: 'all' }, { account: 'other' }]) {
    await assert.rejects(researchRead(t, 'read.news', { ...inputs, ...wrong }, {}, calls => assert.equal(calls.length, 0)), /INVALID_PARAMETER/);
  }
});

test('analyst rating pages keep provider target text and allow the documented cursor without a total', async t => {
  const inputs = { analyst_uid: 'a-123', market: 'CA', page_size: 1 };
  const rating = { code: 'CA.DEMO', rating: 0, target_price: 'N/A', recommendation_date: '2026-11-20' };
  const response = { ret_code: 0, data: { items: [rating] }, pagination: { completed: false, page_flag: 'n/1+' } };
  const page = await researchRead(t, 'read.research', inputs, response);
  assert.deepEqual(page.rows, [rating]);
  assert.deepEqual(page.pagination, { completed: false, next_cursor: 'n/1+' });
  await assert.rejects(researchRead(t, 'read.research', { ...inputs, page_flag: 'n/1+' }, response), /INVALID_PAGE/);
  await assert.rejects(researchRead(t, 'read.research', inputs, { ...response, pagination: { completed: true, page_flag: '', total: -1 } }), /INVALID_PAGE/);
  assert.deepEqual((await researchRead(t, 'read.research', inputs, { ret_code: -10 })).pagination, { completed: true, next_cursor: null });
  await assert.rejects(researchRead(t, 'read.research', inputs, { ret_code: -9 }), /SCOPE_DENIED/);
});

test('Gateway research readers derive their routes, inputs, field types and cursors from descriptors', async t => {
  assert.equal(Object.keys(researchRestTools).length, 13);
  for (const [operation, tool] of Object.entries(researchRestTools)) {
    const descriptor = describeMoomooResearch(tool), inputs = descriptor.symbol_path ? { symbol: 'US.AAPL' } : {};
    for (const [name, rule] of Object.entries(descriptor.params)) {
      if (rule.required || rule.enum || name === 'market') {
        if (rule.enum) inputs[name] = rule.enum[0];
        else if (rule.integer) inputs[name] = rule.integer[0];
        else if (rule.length) inputs[name] = name === 'market' ? 'US' : 'fixture-uid';
      }
    }
    const row = {};
    for (const [name, field] of Object.entries(descriptor.fields)) {
      if (field.source === 'input') continue;
      row[name] = descriptor.decimal_text?.includes(name) ? '12.3400'
        : descriptor.date?.includes(name) ? '2026-11-20'
          : descriptor.integers?.includes(name) ? name === 'rating' ? 0 : 1
            : descriptor.text?.includes(name) ? name === 'code' ? 'US.DEMO' : 'fixture-' + name
              : 'fixture-' + name;
    }
    const data = descriptor.single_row ? row : { items: [row] };
    const response = { ret_code: 0, data };
    if (descriptor.pagination) response.pagination = { completed: false, page_flag: 'fixture-next',
      ...(descriptor.optional_total === false && { total: 1 }) };
    const result = await researchRead(t, operation, inputs, response, calls => {
      const expected = buildMoomooMarketRequest(tool, inputs);
      assert.equal(calls[0].method, expected.method);
      assert.equal(calls[0].url, 'https://webapi.moomoo.com' + expected.path);
      const [method, template] = marketRestRoutes[tool].split(' ');
      assert.equal(method, expected.method);
      assert.ok(expected.path.startsWith(template.replace('{code}', encodeURIComponent(inputs.symbol ?? ''))));
    });
    assert.equal(result.rows.length, 1, operation);
    for (const name of descriptor.decimal_text ?? []) assert.equal(result.rows[0][name], '12.3400', operation + ' ' + name);
    assert.equal(result.pagination?.next_cursor, descriptor.pagination ? 'fixture-next' : undefined, operation);
  }
});

test('Gateway research parameter bounds reject before the provider call', async t => {
  await assert.rejects(researchRead(t, 'read.analyst-stock-ratings',
    { symbol: 'US.AAPL', analyst_uid: 'fixture-uid', count: 21 },
    { ret_code: 0, data: { items: [] } }, calls => assert.equal(calls.length, 0)), /INVALID_PARAMETER/);
});
