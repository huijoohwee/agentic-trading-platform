import { canonical, digest } from './rules.mjs';
import { researchDisplaySchema } from './research-display-schema.mjs';

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const decimal = /^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i;
const buybackCommon = ['symbol', 'end_date', 'end_date_str', 'share_type', 'buy_back_sum', 'buy_back_money', 'percentage'];
const buybackHk = ['publ_date', 'publ_date_str', 'currency', 'cumulative_sum', 'high_price', 'low_price', 'cumulative_percentage'];
const buybackA = ['change_reg_date', 'change_reg_date_str', 'change_date', 'change_date_str', 'advance_date', 'advance_date_str',
  'meet_pass_date', 'meet_pass_date_str', 'start_date', 'start_date_str', 'pay_date', 'pay_date_str', 'event_proce_desc',
  'seller', 'buy_back_mode', 'volume_floor', 'volume_ceiling', 'value_floor', 'value_ceiling', 'price_floor', 'price_ceiling'];
const buybackHkDates = ['publ_date', 'end_date'];
const buybackADates = ['change_reg_date', 'change_date', 'advance_date', 'meet_pass_date', 'start_date', 'end_date', 'pay_date'];
const buybackQuantities = ['buy_back_sum', 'cumulative_sum', 'volume_floor', 'volume_ceiling'];
const buybackAmounts = ['buy_back_money', 'percentage', 'high_price', 'low_price', 'cumulative_percentage',
  'value_floor', 'value_ceiling', 'price_floor', 'price_ceiling'];
function check(ok, message = 'The file contains an invalid research result.') {
  if (!ok) throw Error(message);
}
function isoTime(ms) {
  check(Number.isSafeInteger(ms) && Math.abs(ms) <= 8.64e15);
  return new Date(ms).toISOString();
}
function projectRow(source, schema, precise = {}) {
  check(object(source) && object(precise));
  const row = {};
  const optional = (schema.optional ?? []).filter(key => Object.hasOwn(source, key));
  const optionalColumns = new Set(schema.optional ?? []);
  for (const key of [...schema.columns.filter(key => !optionalColumns.has(key)), ...optional]) {
    check(Object.hasOwn(source, key));
    const value = source[key];
    check(value !== null || schema.nullable?.includes(key) || optional.includes(key));
    const child = schema.nested?.[key] ?? schema.objects?.[key];
    if (child && schema.nested?.[key]) {
      check(Array.isArray(value));
      row[key] = value.map(item => projectRow(item, child));
    } else if (child) {
      row[key] = projectRow(value, child);
    } else if (schema.textArrays?.includes(key)) {
      check(Array.isArray(value) && value.length <= (schema.textArrayLimits?.[key] ?? 600), 'Invalid saved text array.');
      row[key] = value.map(item => {
        check(typeof item === 'string', 'Invalid saved text array item.');
        return item;
      });
    } else if (schema.decimalArrays?.includes(key)) {
      check(Array.isArray(value) && value.length <= (schema.decimalArrayLimits?.[key] ?? 600), 'Invalid saved decimal array.');
      row[key] = value.map(item => {
        check(typeof item === 'string' && item.length <= 96 && decimal.test(item) && Number.isFinite(Number(item)),
          'Invalid saved decimal array item.');
        return item;
      });
    } else if (Object.hasOwn(precise, key)) {
      const exact = precise[key];
      check(typeof exact === 'string' && exact.length <= 64 && decimal.test(exact) &&
        Number.isFinite(value) && Number(exact) === value, 'A source decimal disagrees with its projected value.');
      row[key] = exact;
    } else {
      check(value === null || ['string', 'boolean'].includes(typeof value) || Number.isFinite(value));
      check(value === null || !schema.decimals?.includes(key), 'A source decimal is missing.');
      check(!Number.isInteger(value) || Number.isSafeInteger(value), 'An integer has lost source precision.');
      row[key] = value;
    }
    if (value !== null) {
      if (schema.integers?.includes(key)) check(Number.isSafeInteger(value));
      if (schema.text?.includes(key)) check(typeof value === 'string');
      if (schema.integerText?.includes(key)) check(typeof value === 'string' && /^-?\d+$/.test(value));
      if (schema.booleans?.includes(key)) check(typeof value === 'boolean');
      if (schema.exactIntegers?.includes(key)) check(typeof value === 'string' && /^-?\d{1,20}$/.test(value));
      if (schema.decimalText?.includes(key)) check(typeof value === 'string' && decimal.test(value));
    }
  }
  return row;
}

function validateBuybackRow(row) {
  const hk = buybackHk.some(key => Object.hasOwn(row, key));
  const a = buybackA.some(key => Object.hasOwn(row, key));
  check(hk !== a, 'A saved buyback row must have exactly one market shape.');
  const shape = hk ? buybackHk : buybackA, other = hk ? buybackA : buybackHk;
  check([...buybackCommon, ...shape].every(key => Object.hasOwn(row, key)), 'A saved buyback row is incomplete.');
  check(other.every(key => !Object.hasOwn(row, key)), 'A saved buyback row mixes market shapes.');
  for (const key of hk ? buybackHkDates : buybackADates) {
    check(Number.isSafeInteger(row[key]) && row[key] >= 0 && row[key] <= 8.64e15, 'Invalid buyback millisecond clock.');
    const text = row[key + '_str'];
    check(typeof text === 'string' && /^\d{4}-\d\d-\d\d$/.test(text));
    const millis = Date.parse(text + 'T00:00:00Z');
    check(Number.isFinite(millis) && new Date(millis).toISOString().slice(0, 10) === text, 'Invalid buyback market date.');
  }
  for (const key of buybackQuantities) if (Object.hasOwn(row, key))
    check(Number.isSafeInteger(row[key]) && row[key] >= 0, 'Invalid buyback quantity.');
  for (const key of buybackAmounts) if (Object.hasOwn(row, key))
    check(typeof row[key] === 'string' && row[key].length <= 96 && decimal.test(row[key]) && Number.isFinite(Number(row[key])),
      'Invalid buyback decimal.');
}

function dividendDate(value) {
  check(typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value));
  const millis = Date.parse(value + 'T00:00:00Z');
  check(Number.isFinite(millis) && new Date(millis).toISOString().slice(0, 10) === value, 'Invalid dividend market date.');
}
function validateDividendStatisticsRow(row, symbol) {
  check(row.symbol === (symbol ?? row.symbol), 'A saved dividend row has the wrong symbol.');
  for (const key of ['dividend_count', 'distribution_frequency'])
    check(Number.isSafeInteger(row[key]) && row[key] >= 0, 'Invalid dividend count.');
  check(Number.isSafeInteger(row.recent_ex_date_timestamp) && row.recent_ex_date_timestamp >= 0 &&
    row.recent_ex_date_timestamp <= 8.64e12, 'Invalid dividend ex-date timestamp.');
  for (const key of ['dividend_yield_ttm', 'payout_ratio_lfy'])
    check(typeof row[key] === 'string' && row[key].length <= 96 && decimal.test(row[key]) && Number.isFinite(Number(row[key])),
      'Invalid dividend decimal.');
  for (const key of ['recent_ex_date', 'recent_payable_date', 'recent_pub_date']) dividendDate(row[key]);
  const next = ['next_statement', 'next_ex_date', 'next_payable_date', 'next_pub_date'];
  const present = next.filter(key => Object.hasOwn(row, key));
  check(present.length === 0 || present.length === next.length, 'A saved next dividend is incomplete.');
  if (present.length) for (const key of ['next_ex_date', 'next_payable_date', 'next_pub_date']) dividendDate(row[key]);
  check(Array.isArray(row.annual_dividends) && row.annual_dividends.length <= 30, 'Invalid annual dividend rows.');
  for (let i = 0; i < row.annual_dividends.length; i += 1) {
    const annual = row.annual_dividends[i];
    check(typeof annual.year === 'string' && /^\d{4}$/.test(annual.year) && annual.year !== '0000', 'Invalid dividend year.');
    if (i) check(annual.year < row.annual_dividends[i - 1].year, 'Annual dividends must be newest first.');
    for (const key of ['annual_dividend_per_share', 'annual_dividend_yield'])
      check(typeof annual[key] === 'string' && annual[key].length <= 96 && decimal.test(annual[key]) &&
        Number.isFinite(Number(annual[key])), 'Invalid annual dividend decimal.');
  }
}

const revenueBreakdownTypes = new Set([1, 2, 4, 8]);
const revenueFinancialTypes = new Set([0, 1, 2, 3, 4, 5, 6, 7, 8]);
function revenueText(value, max) {
  return typeof value === 'string' && value.length > 0 && value.length <= max && value.isWellFormed() &&
    Array.from(value).every(char => { const code = char.charCodeAt(0); return code > 31 && code !== 127; });
}
function revenueDecimal(value) {
  return typeof value === 'string' && value.length <= 96 && decimal.test(value) && Number.isFinite(Number(value));
}
function validateRevenueBreakdownRow(row, symbol) {
  check(row.symbol === (symbol ?? row.symbol), 'A saved revenue row has the wrong symbol.');
  check(revenueText(row.period, 64), 'Invalid revenue period.');
  check(typeof row.currency_code === 'string' && /^[A-Z]{1,10}$/.test(row.currency_code), 'Invalid revenue currency.');
  check(Array.isArray(row.breakdown_list) && row.breakdown_list.length <= 4, 'Invalid revenue dimensions.');
  const types = row.breakdown_list.map(item => item.type);
  check(types.every(type => revenueBreakdownTypes.has(type)) && new Set(types).size === types.length, 'Invalid revenue dimension type.');
  for (const dimension of row.breakdown_list) {
    check(Array.isArray(dimension.item_list) && dimension.item_list.length > 0 && dimension.item_list.length <= 600, 'Invalid revenue items.');
    const names = dimension.item_list.map(item => item.name);
    check(names.every(name => revenueText(name, 512)) && new Set(names).size === names.length, 'Invalid revenue item name.');
    for (const item of dimension.item_list) {
      check(revenueDecimal(item.main_oper_income), 'Invalid revenue amount.');
      check(revenueDecimal(item.ratio) && Number(item.ratio) >= 0 && Number(item.ratio) <= 100, 'Invalid revenue ratio.');
    }
  }
  check(Array.isArray(row.screen_date_list) && row.screen_date_list.length <= 600, 'Invalid revenue periods.');
  const keys = row.screen_date_list.map(item => item.date + ':' + item.financial_type);
  check(new Set(keys).size === keys.length, 'Duplicate revenue period.');
  for (const period of row.screen_date_list) {
    check(Number.isSafeInteger(period.date) && period.date >= 0 && period.date <= 99999999999, 'Invalid revenue period date.');
    check(revenueFinancialTypes.has(period.financial_type), 'Invalid revenue financial type.');
    check(revenueText(period.period_text, 64), 'Invalid revenue period text.');
  }
}

function savedSymbol(value) {
  check(typeof value === 'string' && value.length <= 32 && /^[A-Z0-9_]+\.[A-Za-z0-9_.-]+$/.test(value),
    'Invalid saved market symbol.');
}
const indicatorPeriods = new Set(['DAY_1', 'HOUR_1', 'MINUTE_1']);
const indicatorPolarities = new Set(['SEVERELY_OVER_BOUGHT', 'OVER_BOUGHT', 'NEUTRAL', 'OVER_SOLD', 'SEVERELY_OVER_SOLD']);
function validateIndicatorBacktest(rows, symbol) {
  check(rows.length === 1, 'A saved indicator backtest must contain one aggregate row.');
  const row = rows[0];
  savedSymbol(row.symbol);
  check(row.symbol === (symbol ?? row.symbol), 'A saved indicator backtest has the wrong symbol.');
  earningsWhole(row.indicator_id, 1, 15, 'Invalid indicator ID.');
  check(indicatorPeriods.has(row.period), 'Invalid indicator period.');
  check(indicatorPolarities.has(row.polarity), 'Invalid indicator polarity.');
  for (const key of ['occurs_total', 'occurs_up', 'occurs_down'])
    earningsWhole(row[key], 0, Number.MAX_SAFE_INTEGER, 'Invalid indicator occurrence count.');
  const counted = row.occurs_up + row.occurs_down;
  check(Number.isSafeInteger(counted) && counted <= row.occurs_total, 'Invalid indicator occurrence total.');
  for (const key of ['probability_up', 'probability_down'])
    check(revenueDecimal(row[key]) && Number(row[key]) >= 0 && Number(row[key]) <= 100, 'Invalid indicator probability.');
  for (const key of ['avg_change_pct', 'max_up_pct', 'max_down_pct'])
    check(revenueDecimal(row[key]), 'Invalid indicator percentage.');
}
function validateIndicatorPolarity(rows, symbol) {
  check(rows.length === 1, 'A saved indicator polarity must contain one aggregate row.');
  const row = rows[0];
  savedSymbol(row.symbol);
  check(row.symbol === (symbol ?? row.symbol), 'A saved indicator polarity has the wrong symbol.');
  check(indicatorPeriods.has(row.period), 'Invalid indicator period.');
  check(revenueDecimal(row.overall_score), 'Invalid indicator score.');
  earningsWhole(row.update_time, 0, 8.64e15, 'Invalid indicator update clock.');
  check(Array.isArray(row.items) && row.items.length <= 15, 'Invalid indicator items.');
  const ids = row.items.map(item => item?.indicator_id);
  check(new Set(ids).size === ids.length, 'Duplicate indicator ID.');
  for (const item of row.items) {
    check(object(item), 'Invalid indicator item.');
    earningsWhole(item.indicator_id, 1, 15, 'Invalid indicator ID.');
    check(typeof item.indicator_name === 'string' && item.indicator_name.length > 0 && item.indicator_name.length <= 256,
      'Invalid indicator name.');
    check(indicatorPolarities.has(item.polarity), 'Invalid indicator polarity.');
    check(Array.isArray(item.values) && item.values.length <= 600 && item.values.every(revenueDecimal),
      'Invalid indicator values.');
  }
}
function exactIdentifier(value) {
  check(typeof value === 'string' && /^\d{1,96}$/.test(value), 'Invalid saved exact identifier.');
}
function validateSearchQuote(rows) {
  for (const row of rows) {
    check(typeof row.code === 'string' && row.code.length <= 128 && /^[A-Z0-9_]+\.[A-Za-z0-9_.-]+$/.test(row.code),
      'Invalid saved search symbol.');
    check(typeof row.sec_type === 'string' || Number.isSafeInteger(row.sec_type) && row.sec_type >= 0 && row.sec_type <= 2147483647,
      'Invalid saved security type.');
    if (Object.hasOwn(row, 'stock_id')) exactIdentifier(row.stock_id);
  }
}
const communityContentTypes = new Set(['FEED', 'TOPIC', 'LIVE']);
function validateCommunitySearch(rows) {
  for (const row of rows) {
    check(communityContentTypes.has(row.community_type), 'Invalid saved community type.');
    earningsWhole(row.publish_time, 0, 8640000000000000, 'Invalid saved community publication clock.');
  }
}
function validateSearchHotStocks(rows) {
  for (const row of rows) {
    check(typeof row.code === 'string' && row.code.length <= 128 && /^[A-Z0-9_]+\.[A-Za-z0-9_.-]+$/.test(row.code),
      'Invalid saved hot-stock symbol.');
    check(typeof row.sec_type === 'string' || Number.isSafeInteger(row.sec_type) && row.sec_type >= 0 && row.sec_type <= 2147483647,
      'Invalid saved security type.');
  }
}
function validateStockBasicInfo(rows) {
  const codes = rows.map(row => row.code);
  check(new Set(codes).size === rows.length, 'Duplicate stock-basicinfo symbol.');
  for (const row of rows) {
    savedSymbol(row.code);
    earningsWhole(row.lot_size, 0, Number.MAX_SAFE_INTEGER, 'Invalid stock lot size.');
    earningsWhole(row.listing_date, 0, 8.64e15, 'Invalid stock listing date.');
    exactIdentifier(row.stock_id);
    check(typeof row.suspension === 'boolean' && typeof row.main_contract === 'boolean', 'Invalid stock contract flags.');
    check(row.contract_size === null || Number.isSafeInteger(row.contract_size) && row.contract_size >= 0,
      'Invalid stock contract size.');
  }
}
function validateHistoricalInfo(rows, symbol) {
  const identities = rows.map(row => row.symbol + ':' + row.date);
  check(new Set(identities).size <= 1, 'Mixed historical-info identities.');
  for (const row of rows) {
    savedSymbol(row.symbol);
    check(row.symbol === (symbol ?? row.symbol), 'A saved historical row has the wrong symbol.');
    dividendDate(row.date);
    for (const key of ['listing_time', 'delisting_time']) if (Object.hasOwn(row, key))
      earningsWhole(row[key], 0, 8.64e12, 'Invalid historical listing clock.');
  }
}
function validatePlateStocks(rows) {
  const symbols = rows.map(row => row.symbol);
  check(new Set(symbols).size === rows.length, 'Duplicate plate-stock symbol.');
  for (const row of rows) {
    savedSymbol(row.symbol);
    check(typeof row.name === 'string', 'Invalid plate-stock name.');
    for (const key of ['sc_name', 'tc_name']) if (Object.hasOwn(row, key))
      check(typeof row[key] === 'string', 'Invalid plate-stock translation.');
    for (const key of ['valuation_val', 'market_cap', 'forward_value']) if (Object.hasOwn(row, key))
      check(revenueDecimal(row[key]), 'Invalid plate-stock decimal.');
    check(revenueDecimal(row.valuation_percentile) && Number(row.valuation_percentile) >= 0 &&
      Number(row.valuation_percentile) <= 100, 'Invalid plate-stock percentile.');
  }
}
function validateEconomicCalendar(rows) {
  const identities = rows.map(row => row.unique_id);
  check(new Set(identities).size === rows.length, 'Duplicate economic event.');
  for (const row of rows) {
    check(row.star >= 0 && row.star <= 5, 'Invalid economic event importance.');
    earningsWhole(row.event_time, 0, 8.64e12, 'Invalid economic event clock.');
    earningsWhole(row.country, 0, Number.MAX_SAFE_INTEGER, 'Invalid economic event country.');
  }
}

const ownerPlateTypes = new Set(['INDUSTRY', 'CONCEPT', 'OTHER']);
const ownerPlateOptional = ['sc_name', 'tc_name', 'plate_sc_name', 'plate_tc_name'];
function validateOwnerPlate(rows, symbol) {
  check(rows.length <= 600, 'Too many saved owner-plate rows.');
  for (const row of rows) {
    check(object(row), 'Invalid saved owner-plate row.');
    check(typeof row.symbol === 'string' && row.symbol.length <= 32 && /^[A-Z0-9_]+\.[A-Za-z0-9_.-]+$/.test(row.symbol) &&
      row.symbol === (symbol ?? row.symbol), 'A saved owner-plate row has the wrong symbol.');
    for (const key of ['name', 'plate_code', 'plate_name'])
      check(typeof row[key] === 'string', 'Invalid owner-plate field.');
    for (const key of ownerPlateOptional) if (Object.hasOwn(row, key))
      check(typeof row[key] === 'string', 'Invalid owner-plate translation.');
    check(ownerPlateTypes.has(row.plate_type), 'Invalid owner-plate type.');
  }
}

const rtDataRequestSections = new Set(['NORMAL', 'FULL', 'PREMARKET', 'AFTERHOURS', 'HK_DARK', 'OVERNIGHT']);
const rtDataTradeSections = new Set(['AUCTION', 'MORNING', 'AFTERNOON', 'NIGHT', 'US_PREMARKET', 'US_AFTERHOURS',
  'HK_DARK', 'FUT_PART1', 'FUT_PART2', 'STIB_AFTERHOURS', 'US_OVERNIGHT', 'US_REGULAR', 'DEFAULT',
  'REGULAR', 'US_INDEX_OPT_REGULAR', 'US_INDEX_OPT_GLOBAL', 'US_INDEX_OPT_CURB', 'JP_INDEX_OPT_NIGHT',
  'JP_INDEX_OPT_REGULAR']);
function scaledVolume(raw, precision) {
  const digits = String(raw);
  if (precision === 0) return digits;
  const point = digits.length - precision;
  if (point <= 0) return '0.' + '0'.repeat(-point) + digits;
  return digits.slice(0, point) + '.' + digits.slice(point);
}
function validateRtData(rows, symbol) {
  check(rows.length <= 24, 'Too many saved rt-data sections.');
  if (symbol != null) savedSymbol(symbol);
  if (rows.length === 0) return;
  const sections = new Set();
  let totalPoints = 0;
  let precision;
  let requestSection;
  for (const row of rows) {
    check(object(row), 'Invalid saved rt-data section.');
    check(row.symbol === symbol && row.code === symbol, 'A saved rt-data section has the wrong symbol.');
    check(rtDataRequestSections.has(row.request_section), 'Invalid rt-data request section.');
    check(rtDataTradeSections.has(row.trade_section), 'Invalid rt-data trade section.');
    check(!sections.has(row.trade_section), 'Duplicate rt-data trade section.');
    sections.add(row.trade_section);
    for (const key of ['name', 'sc_name', 'tc_name']) if (Object.hasOwn(row, key))
      check(typeof row[key] === 'string', 'Invalid rt-data name.');
    check(revenueDecimal(row.last_close), 'Invalid rt-data last close.');
    earningsWhole(row.volume_precision, 0, 18, 'Invalid rt-data volume precision.');
    if (precision === undefined) precision = row.volume_precision;
    check(row.volume_precision === precision, 'Mixed rt-data volume precision.');
    if (requestSection === undefined) requestSection = row.request_section;
    check(row.request_section === requestSection, 'Mixed rt-data request sections.');
    check(Array.isArray(row.point_list) && row.point_list.length <= 5000, 'Invalid rt-data point list.');
    totalPoints += row.point_list.length;
    check(totalPoints <= 12000, 'Too many saved rt-data points.');
    const times = new Set();
    for (const point of row.point_list) {
      check(object(point), 'Invalid saved rt-data point.');
      earningsWhole(point.time, 0, 8.64e15, 'Invalid rt-data millisecond clock.');
      check(!times.has(point.time), 'Duplicate rt-data point clock.');
      times.add(point.time);
      earningsWhole(point.raw_volume, 0, Number.MAX_SAFE_INTEGER, 'Invalid rt-data raw volume.');
      for (const key of ['open', 'high', 'low', 'cur_price', 'turnover'])
        check(revenueDecimal(point[key]), 'Invalid rt-data decimal.');
      check(point.volume === scaledVolume(point.raw_volume, row.volume_precision), 'Invalid rt-data scaled volume.');
    }
  }
}

function snapshotIntegerText(value, signed = false) {
  check(typeof value === 'string' && (signed ? /^-?\d+$/ : /^\d+$/).test(value), 'Invalid saved snapshot integer text.');
  const number = BigInt(value);
  check(number >= (signed ? -9223372036854775808n : 0n) && number <= 9223372036854775807n,
    'Invalid saved snapshot integer range.');
}
function validateSnapshotNumbers(row, schema) {
  for (const key of schema.integers ?? []) if (Object.hasOwn(row, key))
    check(Number.isSafeInteger(row[key]) && row[key] >= 0, 'Invalid saved snapshot integer.');
  for (const key of schema.decimalText ?? []) if (Object.hasOwn(row, key))
    check(revenueDecimal(row[key]), 'Invalid saved snapshot decimal.');
  for (const key of schema.integerText ?? []) if (Object.hasOwn(row, key))
    snapshotIntegerText(row[key], key.endsWith('_change'));
  for (const [key, child] of Object.entries(schema.objects ?? {})) if (Object.hasOwn(row, key))
    validateSnapshotNumbers(row[key], child);
}
function validateMarketSnapshot(rows, codeList) {
  check(Array.isArray(codeList) && codeList.length >= 1 && codeList.length <= 400, 'Invalid saved snapshot request.');
  codeList.forEach(savedSymbol);
  check(new Set(codeList).size === codeList.length, 'Duplicate saved snapshot request symbol.');
  check(rows.length <= 400, 'Too many saved snapshot rows.');
  const requested = new Set(codeList), seen = new Set(), schema = researchDisplaySchema['read.market-snapshot'];
  for (const row of rows) {
    check(object(row), 'Invalid saved snapshot row.');
    savedSymbol(row.symbol);
    savedSymbol(row.code);
    check(row.symbol === row.code, 'A saved snapshot row has mismatched symbols.');
    check(requested.has(row.code), 'A saved snapshot row was not requested.');
    check(!seen.has(row.code), 'Duplicate saved snapshot row.');
    seen.add(row.code);
    check(/^\d{4}-\d{2}-\d{2}$/.test(row.data_date), 'Invalid saved snapshot market date.');
    const millis = Date.parse(row.data_date + 'T00:00:00Z');
    check(Number.isFinite(millis) && new Date(millis).toISOString().slice(0, 10) === row.data_date,
      'Invalid saved snapshot market date.');
    validateSnapshotNumbers(row, schema);
  }
}

const estimatePeriodTypes = new Set(['AUTO', 'QUARTERLY', 'SEMI_ANNUAL', 'ANNUAL']);
const estimateSuffixes = Object.freeze({ QUARTERLY: /^Q[1-4]$/, SEMI_ANNUAL: /^H[12]$/, ANNUAL: /^FY$/ });
function validateFinancialEstimates(rows, symbol) {
  check(rows.length === 1, 'A saved estimate page must contain one aggregate row.');
  const row = rows[0];
  check(typeof row.symbol === 'string' && row.symbol.length <= 32 && /^[A-Z0-9_]+\.[A-Za-z0-9_.-]+$/.test(row.symbol) &&
    row.symbol === (symbol ?? row.symbol), 'A saved estimate row has the wrong symbol.');
  check(estimatePeriodTypes.has(row.period_type), 'Invalid estimate period type.');
  check(typeof row.currency === 'string' && /^[A-Z]{1,10}$/.test(row.currency), 'Invalid estimate currency.');
  const seen = new Set();
  for (const key of ['historical_estimates', 'future_estimates']) {
    check(Array.isArray(row[key]) && row[key].length <= 20, 'Invalid estimate rows.');
    for (const item of row[key]) {
      check(object(item), 'Invalid estimate row.');
      earningsWhole(item.fiscal_year, 1000, 9999, 'Invalid estimate fiscal year.');
      earningsWhole(item.fiscal_quarter, 1, 4, 'Invalid estimate fiscal quarter.');
      check(typeof item.period_str === 'string', 'Invalid estimate period.');
      const match = /^(\d{4})\/(Q[1-4]|H[12]|FY)$/.exec(item.period_str);
      check(match && Number(match[1]) === item.fiscal_year, 'Invalid estimate period year.');
      const suffix = match[2];
      if (suffix.startsWith('Q')) check(Number(suffix.slice(1)) === item.fiscal_quarter, 'Invalid estimate fiscal quarter.');
      if (row.period_type !== 'AUTO') check(estimateSuffixes[row.period_type].test(suffix), 'Invalid estimate period family.');
      check(item.currency === row.currency, 'Estimate currency mismatch.');
      check(revenueDecimal(item.actual_value) && revenueDecimal(item.consensus_mean), 'Invalid estimate decimal.');
      earningsWhole(item.num_analysts, 0, Number.MAX_SAFE_INTEGER, 'Invalid estimate analyst count.');
      check(!seen.has(item.period_str), 'Duplicate estimate period.');
      seen.add(item.period_str);
    }
  }
}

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
function earningsWhole(value, min, max, message) {
  check(Number.isSafeInteger(value) && value >= min && value <= max, message);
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
