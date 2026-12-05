import { canonical, digest } from './rules.mjs';
import { researchDisplaySchema } from './research-display-schema.mjs';
import {
  check, earningsWhole, isoTime, object, projectRow, revenueDecimal, revenueFinancialTypes, revenueText,
  validateBuybackRow, validateCommunitySearch, validateDividendStatisticsRow, validateEconomicCalendar,
  validateFinancialEstimates, validateHistoricalInfo, validateIndicatorBacktest, validateIndicatorPolarity,
  validateMarketSnapshot, validateOwnerPlate, validatePlateStocks, validateRevenueBreakdownRow, validateRtData,
  validateSearchHotStocks, validateSearchQuote, validateStockBasicInfo,
} from './research-page-validators.mjs';

const earningsPublicationTypes = new Set([0, 1, 2]);
const historyDecimals = ['predict_vola_ratio_newest', 'predict_vola_ratio_highest', 'predict_vola_val_newest',
  'predict_vola_val_highest', 'option_iv_crush', 'option_strike_date_iv_crush', 'open_price', 'close_price',
  'highest_price', 'lowest_price', 'last_close_price', 'schedule_close_price'];
const moveDecimals = ['open_price', 'close_price', 'highest_price', 'lowest_price', 'last_close_price', 'option_iv', 'option_hv'];
function earningsDate(value) {
  check(typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value), 'Invalid earnings market date.');
  const millis = Date.parse(value + 'T00:00:00Z');
  check(Number.isFinite(millis) && new Date(millis).toISOString().slice(0, 10) === value, 'Invalid earnings market date.');
}
function earningsTime(value) {
  check(typeof value === 'string' && /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(value), 'Invalid earnings disclosure time.');
  const millis = Date.parse(value.replace(' ', 'T') + 'Z');
  check(Number.isFinite(millis) && new Date(millis).toISOString().slice(0, 19).replace('T', ' ') === value,
    'Invalid earnings disclosure time.');
}
function validateEarningsPriceHistory(rows, symbol) {
  const stableFields = ['fiscal_year', 'financial_type', 'period_text', 'is_current', 'pub_trading_day',
    'pub_trading_day_str', 'pub_time', 'pub_time_str', 'pub_type', 'trading_day', 'trading_day_str'];
  const seen = new Set();
  let currentCount = 0;
  for (let start = 0; start < rows.length;) {
    let end = start + 1;
    while (end < rows.length && stableFields.every(key => Object.is(rows[end][key], rows[start][key]))) end += 1;
    const group = rows.slice(start, end);
    check(group.length === 30, 'Invalid earnings history schedule length.');
    check(group.every((row, index) => row.schedule_delta === index - 15), 'Invalid earnings history schedule order.');
    const key = JSON.stringify([group[0].fiscal_year, group[0].financial_type, group[0].period_text, group[0].pub_trading_day]);
    check(!seen.has(key), 'Duplicate earnings history period.');
    if (group[0].is_current) currentCount += 1;
    seen.add(key);
    for (const row of group) {
      check(row.symbol === (symbol ?? row.symbol), 'A saved earnings row has the wrong symbol.');
      earningsWhole(row.fiscal_year, 0, 9999, 'Invalid earnings fiscal year.');
      check(revenueFinancialTypes.has(row.financial_type), 'Invalid earnings financial type.');
      check(revenueText(row.period_text, 64), 'Invalid earnings period text.');
      check(typeof row.is_current === 'boolean', 'Invalid earnings current-period flag.');
      check(earningsPublicationTypes.has(row.pub_type), 'Invalid earnings publication type.');
      earningsWhole(row.pub_trading_day, 0, 8.64e15, 'Invalid earnings publication clock.');
      earningsWhole(row.pub_time, 0, 8.64e12, 'Invalid earnings disclosure clock.');
      earningsWhole(row.trading_day, 0, 8.64e15, 'Invalid earnings trading clock.');
      earningsWhole(row.volume, 0, Number.MAX_SAFE_INTEGER, 'Invalid earnings volume.');
      earningsWhole(row.schedule_delta, -15, 14, 'Invalid earnings schedule delta.');
      earningsDate(row.pub_trading_day_str);
      earningsTime(row.pub_time_str);
      earningsDate(row.trading_day_str);
      check(historyDecimals.every(key => revenueDecimal(row[key])), 'Invalid earnings decimal.');
    }
    start = end;
  }
  check(currentCount <= 1, 'Multiple current earnings periods.');
}
function validateEarningsPriceMove(rows, summary, symbol) {
  const stableFields = ['fiscal_year', 'financial_type', 'period_text', 'pub_trading_day', 'pub_trading_day_str',
    'pub_type', 'price_info_index'];
  const seen = new Set();
  let periods = 0;
  for (let start = 0; start < rows.length;) {
    let end = start + 1;
    while (end < rows.length && stableFields.every(key => Object.is(rows[end][key], rows[start][key]))) end += 1;
    const group = rows.slice(start, end);
    const key = JSON.stringify([group[0].fiscal_year, group[0].financial_type, group[0].period_text, group[0].pub_trading_day]);
    check(!seen.has(key), 'Duplicate earnings movement period.');
    const offsets = group.map(row => row.day_offset);
    check(new Set(offsets).size === offsets.length, 'Duplicate earnings movement day offset.');
    const zero = offsets.indexOf(0);
    check(zero >= 0 && offsets.lastIndexOf(0) === zero && group[0].price_info_index === zero,
      'Invalid earnings movement disclosure index.');
    for (const row of group) {
      check(row.symbol === (symbol ?? row.symbol), 'A saved earnings row has the wrong symbol.');
      earningsWhole(row.fiscal_year, 0, 9999, 'Invalid earnings fiscal year.');
      check(revenueFinancialTypes.has(row.financial_type), 'Invalid earnings financial type.');
      check(revenueText(row.period_text, 64), 'Invalid earnings period text.');
      check(earningsPublicationTypes.has(row.pub_type), 'Invalid earnings publication type.');
      earningsWhole(row.pub_trading_day, 0, 8.64e12, 'Invalid earnings publication clock.');
      earningsWhole(row.trading_day, 0, 8.64e12, 'Invalid earnings trading clock.');
      earningsWhole(row.price_info_index, 0, 4999, 'Invalid earnings movement disclosure index.');
      check(Number.isSafeInteger(row.day_offset), 'Invalid earnings movement day offset.');
      earningsWhole(row.volume, 0, Number.MAX_SAFE_INTEGER, 'Invalid earnings volume.');
      earningsWhole(row.volume_precision, 0, Number.MAX_SAFE_INTEGER, 'Invalid earnings volume precision.');
      earningsDate(row.pub_trading_day_str);
      earningsDate(row.trading_day_str);
      check(moveDecimals.every(key => revenueDecimal(row[key])), 'Invalid earnings decimal.');
    }
    seen.add(key);
    periods += 1;
    start = end;
  }
  check(periods <= 50, 'Too many earnings movement periods.');
  earningsWhole(summary.overview_recent_period_count, 0, 50, 'Invalid earnings overview count.');
  check(summary.overview_recent_period_count <= periods, 'Invalid earnings overview period count.');
  check(revenueDecimal(summary.overview_avg_earnings_day_change_pct), 'Invalid earnings overview decimal.');
}

const earningsCardPeriods = new Set(['Q1', 'Q2', 'Q3', 'Q4', 'H1', 'Q9', 'FY']);
const earningsCardPublishTypes = new Set(['PRE_MARKET', 'AFTER_HOURS', 'REGULAR']);
const earningsCardIndicatorTypes = new Set(['OPERATING_REVENUE', 'BASIC_EPS', 'NET_INCOME', 'NET_INCOME_COMMON_SHAREHOLDER']);
const earningsCardSurpriseLabels = new Set(['BEAT', 'MISS', 'MEET', 'NONE']);
const jpDataTypes = new Set(['COMPANY_FORECAST', 'COMPANY_ACTUAL']);
const jpRevisionTypes = new Set(['FIRST', 'NOT_REVISED', 'UP', 'DOWN']);
const jpMetricArrays = ['sales_items', 'operating_profit_items', 'ordinary_profit_items', 'net_profit_items'];
function earningsSourceText(value, max, content = false) {
  return typeof value === 'string' && value.length <= max && value.isWellFormed() &&
    !(content ? /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u : /[\u0000-\u001f\u007f]/u).test(value);
}
function earningsCurrency(value) {
  check(typeof value === 'string' && /^[A-Z]{1,10}$/.test(value), 'Invalid earnings currency.');
}
function earningsFiscalMonth(value) {
  earningsWhole(value, 100001, 999912, 'Invalid fiscal month.');
  check(value % 100 >= 1 && value % 100 <= 12, 'Invalid fiscal month.');
}
function jpSavedSymbol(value, symbol) {
  check(typeof value === 'string' && value.length <= 32 && /^[A-Z0-9_]+\.[A-Za-z0-9_.-]+$/.test(value) &&
    value.startsWith('JP.') && value === (symbol ?? value), 'A saved JP row has the wrong symbol.');
}
function validateEarningsCard(rows, symbol) {
  check(rows.length === 1, 'A saved earnings card must contain one aggregate row.');
  const row = rows[0];
  check(typeof row.symbol === 'string' && row.symbol.length <= 32 && /^[A-Z0-9_]+\.[A-Za-z0-9_.-]+$/.test(row.symbol) &&
    row.symbol === (symbol ?? row.symbol), 'A saved earnings card has the wrong symbol.');
  earningsWhole(row.fiscal_year, 1000, 9999, 'Invalid earnings card fiscal year.');
  check(earningsCardPeriods.has(row.period), 'Invalid earnings card period.');
  earningsCurrency(row.currency_code);
  earningsWhole(row.publish_time, 0, 8.64e12, 'Invalid earnings card publication clock.');
  check(earningsCardPublishTypes.has(row.publish_type), 'Invalid earnings card publication type.');
  check(earningsSourceText(row.scheme, 2048), 'Invalid earnings card scheme.');
  try {
    const url = new URL(row.scheme);
    check(['https:', 'http:'].includes(url.protocol) && !url.username && !url.password, 'Invalid earnings card scheme.');
  } catch { check(false, 'Invalid earnings card scheme.'); }
  check(earningsSourceText(row.highlights_content, 16000, true), 'Invalid earnings card highlights.');
  check(Array.isArray(row.performance_insights) && row.performance_insights.length <= 100 &&
    row.performance_insights.every(value => earningsSourceText(value, 4096, true)), 'Invalid earnings card insights.');
  check(Array.isArray(row.indicators) && row.indicators.length <= 4, 'Invalid earnings card indicators.');
  const types = row.indicators.map(item => item.indicator_type);
  check(types.every(type => earningsCardIndicatorTypes.has(type)) && new Set(types).size === types.length,
    'Invalid or duplicate earnings card indicator.');
  for (const item of row.indicators) {
    for (const key of ['actual_value', 'predict_value', 'last_year_actual_value', 'surprise_diff'])
      check(earningsSourceText(item[key], 256), 'Invalid earnings card indicator amount.');
    for (const key of ['actual_yoy', 'predict_yoy', 'surprise_pct'])
      check(revenueDecimal(item[key]), 'Invalid earnings card indicator decimal.');
    check(earningsCardSurpriseLabels.has(item.surprise_label), 'Invalid earnings card surprise label.');
    check(typeof item.is_only_predict === 'boolean', 'Invalid earnings card prediction flag.');
  }
}
function validateJpProgressItem(item) {
  earningsFiscalMonth(item.fy_end);
  earningsWhole(item.period_type, 0, Number.MAX_SAFE_INTEGER, 'Invalid JP period type.');
  for (const key of ['actual_value', 'initial_company_forecast', 'latest_company_forecast', 'analyst_consensus'])
    check(earningsSourceText(item[key], 256), 'Invalid JP progress amount.');
  check(revenueDecimal(item.progress_rate), 'Invalid JP progress rate.');
}
function validateJpPerformanceProgress(rows, symbol) {
  check(rows.length === 1, 'A saved JP progress page must contain one aggregate row.');
  const row = rows[0];
  jpSavedSymbol(row.symbol, symbol);
  earningsCurrency(row.currency_code);
  check(object(row.overview) && object(row.current_progress_rate), 'Invalid JP progress aggregates.');
  earningsFiscalMonth(row.overview.fy_end);
  check(earningsSourceText(row.overview.ordinary_profit, 256), 'Invalid JP ordinary profit.');
  check(revenueDecimal(row.overview.performance_rate), 'Invalid JP performance rate.');
  earningsDate(row.overview.announcement_date);
  earningsFiscalMonth(row.current_progress_rate.fy_end);
  for (const key of ['sales_progress_rate', 'op_progress_rate', 'rp_progress_rate', 'np_progress_rate'])
    check(revenueDecimal(row.current_progress_rate[key]), 'Invalid JP current progress rate.');
  for (const key of jpMetricArrays) {
    const items = row[key];
    check(Array.isArray(items) && items.length <= 100, 'Invalid JP progress items.');
    const identities = items.map(item => item.fy_end + ':' + item.period_type);
    check(new Set(identities).size === identities.length, 'Duplicate JP progress item.');
    items.forEach(validateJpProgressItem);
  }
}
function validateJpPerformanceRevised(rows, symbol) {
  check(rows.length <= 200, 'Too many saved JP revision rows.');
  const identities = new Set();
  for (const row of rows) {
    jpSavedSymbol(row.symbol, symbol);
    earningsCurrency(row.currency_code);
    earningsDate(row.announcement_date);
    earningsFiscalMonth(row.fy_end);
    check(jpDataTypes.has(row.data_type), 'Invalid JP revision data type.');
    for (const key of ['sales', 'op', 'rp', 'np']) {
      check(earningsSourceText(row[key + '_value'], 256), 'Invalid JP revised amount.');
      check(jpRevisionTypes.has(row[key + '_revised_type']), 'Invalid JP revision type.');
    }
    const identity = JSON.stringify([row.announcement_date, row.fy_end, row.data_type]);
    check(!identities.has(identity), 'Duplicate JP revision row.');
    identities.add(identity);
  }
}

function pagination(page, required, operation, rows) {
  if (page === undefined && !required) return null;
  check(object(page) && typeof page.completed === 'boolean');
  check(page.completed ? page.next_cursor === null : typeof page.next_cursor === 'string' &&
    page.next_cursor.length > 0 && page.next_cursor.length <= 1000, 'Invalid continuation cursor.');
  if (Object.hasOwn(page, 'total')) check(Number.isSafeInteger(page.total) && page.total >= 0);
  const limit = researchDisplaySchema[operation].cursorLimit;
  if (limit !== undefined) {
    if (researchDisplaySchema[operation].optionalTotal !== true)
      check(Number.isSafeInteger(page.total) && page.total >= 0);
    else if (Object.hasOwn(page, 'total')) check(Number.isSafeInteger(page.total) && page.total >= 0);
    check(page.next_cursor === null || (page.next_cursor.length <= limit && !/[\u0000-\u001f\u007f]/u.test(page.next_cursor)));
  }
  if (operation === 'read.dividend-calendar' || operation === 'read.economic-calendar') {
    check(Number.isSafeInteger(page.total) && page.total >= 0);
    check(page.next_cursor === null || page.next_cursor.length <= (operation === 'read.dividend-calendar' ? 64 : 128));
  }
  if (operation === 'read.capital-flow-history') {
    const time = page.next_time;
    check(page.completed ? time === null : Number.isSafeInteger(time) && time > 0 && rows.length > 0);
    check(page.next_cursor === (time?.toString() ?? null) && rows.every(row => time === null || time <= row.capital_flow_item_time));
    return { completed: page.completed, cursor: page.next_cursor, total: null, nextTime: time };
  }
  if (operation === 'read.candle-history') {
    const { next_page_token: token, next_time: time } = page;
    check(token === null || (typeof token === 'string' && /^[0-9a-f]{48}$/.test(token)));
    check(time === null || (Number.isSafeInteger(time) && time !== 0 && Math.abs(time) <= 8.64e15));
    check(page.next_cursor === (token ?? time?.toString() ?? null));
    check(page.completed || rows.length > 0);
    check(time === null || rows.every(row => time <= row.time_ms));
    return { completed: page.completed, cursor: page.next_cursor, total: null, token, nextTime: time };
  }
  if (operation === 'read.stock-buybacks') {
    check(Object.hasOwn(page, 'next_page_token'));
    check(page.completed ? page.next_page_token === null : page.next_page_token === page.next_cursor && rows.length > 0,
      'Invalid buyback continuation.');
  }
  if (['read.plate-stocks', 'read.economic-calendar-hot', 'read.economic-calendar-search'].includes(operation)) {
    check(Object.hasOwn(page, 'next_page_token'));
    check(page.completed ? page.next_page_token === null
      : page.next_page_token === page.next_cursor && rows.length > 0, 'Invalid market continuation.');
    if (operation === 'read.plate-stocks')
      check(page.next_cursor === null || /^-?[0-9]+$/.test(page.next_cursor), 'Invalid plate-stock cursor.');
  }
  return { completed: page.completed, cursor: page.next_cursor, total: page.total ?? null };
}

export async function exampleCalendarPage() {
  const { marketRead } = await import('./market-reads.mjs');
  const operation = 'read.calendar', schema = researchDisplaySchema[operation];
  const inputs = { market: 'US', begin_date: '2026-11-19', end_date: '2026-11-21' };
  const example = marketRead(operation, inputs, Date.UTC(2026, 10, 19));
  return { operation, binding: example.source, units: schema.units, rows: example.rows.map(row => projectRow(row, schema)) };
}

export async function readResearchPage(file) {
  check(object(file));
  if (file.schema === 'trading-calendar-fixture/v1') {
    const { digest: checksum, ...body } = file;
    check(body.operation === 'read.calendar' && body.source === 'synthetic-market/v1' && typeof checksum === 'string');
    check(await digest(canonical(body)) === checksum, 'The calendar fixture checksum does not match.');
    check(Number.isSafeInteger(body.ledger_revision) && body.ledger_revision >= 1);
    const schema = researchDisplaySchema[body.operation];
    return { operation: body.operation, binding: 'Synthetic calendar export', revision: body.ledger_revision,
      units: schema.units, rows: [projectRow(body, schema)], pagination: null };
  }
  let envelope = file;
  if (Object.hasOwn(file, 'jsonrpc')) {
    check(file.jsonrpc === '2.0' && file.result?.isError === false && !Object.hasOwn(file, 'error'),
      'Expected a successful Gateway MCP tool result.');
    envelope = file.result.structuredContent;
  }
  check(envelope?.status === 'OK' && object(envelope.provenance) && object(envelope.data),
    'Expected a successful Gateway research result.');
  const { data, provenance, ledger_revision: revision } = envelope;
  const { operation, provider, source } = provenance;
  check(Object.hasOwn(researchDisplaySchema, operation), 'This operation has no research display mapping.');
  check(typeof provider === 'string' && provider.length > 0 && provider.length <= 128 &&
    Number.isSafeInteger(revision) && revision >= 1);
  const mock = source === 'MOCK' && data.source === 'synthetic-market/v1' && operation === 'read.calendar';
  check(mock || (source === 'PROVIDER' && data.source === 'AUTHENTICATED_ADAPTER'), 'Unrecognized Gateway research source.');
  const schema = researchDisplaySchema[operation];
  check(Array.isArray(data.rows) && data.rows.length <= (schema.rowLimit ?? 600));
  check((mock && data.decimals === undefined) || (Array.isArray(data.decimals) && data.decimals.length === data.rows.length),
    'The source decimals do not match the page.');
  const observed = isoTime(data.at);
  const marketSymbol = data.market?.symbol;
  check(marketSymbol == null || typeof marketSymbol === 'string' && marketSymbol.length <= 128);
  const rows = data.rows.map((row, i) => projectRow(row, schema, data.decimals?.[i]));
  const symbol = ['read.historical-info', 'read.indicator-backtest', 'read.indicator-polarity'].includes(operation)
    ? marketSymbol ?? rows[0]?.symbol : marketSymbol;
  check(symbol == null || typeof symbol === 'string' && symbol.length <= 128);
  if (operation === 'read.search-quote') validateSearchQuote(rows);
  if (operation === 'read.community-search') validateCommunitySearch(rows);
  if (operation === 'read.search-hot-stocks') validateSearchHotStocks(rows);
  if (operation === 'read.stock-basicinfo') validateStockBasicInfo(rows);
  if (operation === 'read.historical-info') validateHistoricalInfo(rows, symbol);
  if (operation === 'read.stock-buybacks') rows.forEach(validateBuybackRow);
  if (operation === 'read.dividend-statistics') {
    check(data.rows.every(row => !Object.hasOwn(row, 'next_ex_date_timestamp')), 'A next dividend cannot have an ex-date timestamp.');
    rows.forEach(row => validateDividendStatisticsRow(row, symbol));
  }
  if (operation === 'read.revenue-breakdown') rows.forEach(row => validateRevenueBreakdownRow(row, symbol));
  if (operation === 'read.financial-estimates') validateFinancialEstimates(rows, symbol);
  if (operation === 'read.owner-plate') validateOwnerPlate(rows, symbol);
  if (operation === 'read.rt-data') validateRtData(rows, symbol);
  if (operation === 'read.market-snapshot') validateMarketSnapshot(rows, data.market?.code_list);
  if (operation === 'read.indicator-backtest') validateIndicatorBacktest(rows, symbol);
  if (operation === 'read.indicator-polarity') validateIndicatorPolarity(rows, symbol);
  if (operation === 'read.plate-stocks') validatePlateStocks(rows);
  if (['read.economic-calendar-hot', 'read.economic-calendar-search'].includes(operation)) validateEconomicCalendar(rows);
  if (operation === 'read.earnings-card') validateEarningsCard(rows, symbol);
  if (operation === 'read.jp-performance-progress') validateJpPerformanceProgress(rows, symbol);
  if (operation === 'read.jp-performance-revised') validateJpPerformanceRevised(rows, symbol);
  if (operation === 'read.earnings-price-history') validateEarningsPriceHistory(rows, symbol);
  if (operation === 'read.economic-calendar') check(rows.every(row =>
    row.star >= 0 && row.star <= 5 && row.timestamp >= 0 && row.timestamp <= 8.64e12 &&
    (typeof row.item_type === 'string' || Number.isSafeInteger(row.item_type) && row.item_type >= 0)));
  if (operation === 'read.capital-flow-history') {
    const times = rows.map(row => row.capital_flow_item_time);
    check(new Set(times).size === rows.length && times.every(time => time >= 0 && time <= 8.64e15));
    check(rows.every(row => row.symbol === (symbol ?? rows[0].symbol) && row.period_type === rows[0].period_type &&
      ['DAY', 'WEEK', 'MONTH'].includes(row.period_type)));
  }
  if (operation === 'read.capital-distribution') check(rows.every(row =>
    row.update_time >= 0 && row.update_time <= 8.64e15 && row.symbol === (symbol ?? row.symbol)));
  if (operation === 'read.candle-history') check(rows.every(row => Math.abs(row.time_ms) <= 8.64e15));
  // REST ingestion keeps provider context inside the signed page attestation.
  const attestedPage = data.market_attestation?.header;
  const metadataSource = data.metadata ?? attestedPage?.metadata;
  const summarySource = data.summary ?? attestedPage?.summary;
  const metadata = schema.metadata ? projectRow(metadataSource, schema.metadata) : undefined;
  const summary = schema.summary ? projectRow(summarySource, schema.summary) : undefined;
  if (operation === 'read.earnings-price-move') validateEarningsPriceMove(rows, summary, symbol);
  return { operation, binding: provider + ' · ' + source, observed, symbol, revision, units: schema.units,
    ...(metadata && { metadata }), ...(summary && { summary }),
    rows, pagination: pagination(data.pagination, schema.paged, operation, rows),
    ...(Object.hasOwn(data, 'last_valid_time_ms') && {
      lastValid: data.last_valid_time_ms === null ? null : isoTime(data.last_valid_time_ms) }) };
}
