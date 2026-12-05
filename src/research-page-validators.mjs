import { researchDisplaySchema } from './research-display-schema.mjs';

export const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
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

export function check(ok, message = 'The file contains an invalid research result.') {
  if (!ok) throw Error(message);
}
export function isoTime(ms) {
  check(Number.isSafeInteger(ms) && Math.abs(ms) <= 8.64e15);
  return new Date(ms).toISOString();
}
export function earningsWhole(value, min, max, message) {
  check(Number.isSafeInteger(value) && value >= min && value <= max, message);
}
export function projectRow(source, schema, precise = {}) {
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

export function validateBuybackRow(row) {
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
export function validateDividendStatisticsRow(row, symbol) {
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
export const revenueFinancialTypes = new Set([0, 1, 2, 3, 4, 5, 6, 7, 8]);
export function revenueText(value, max) {
  return typeof value === 'string' && value.length > 0 && value.length <= max && value.isWellFormed() &&
    Array.from(value).every(char => { const code = char.charCodeAt(0); return code > 31 && code !== 127; });
}
export function revenueDecimal(value) {
  return typeof value === 'string' && value.length <= 96 && decimal.test(value) && Number.isFinite(Number(value));
}
export function validateRevenueBreakdownRow(row, symbol) {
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
export function validateIndicatorBacktest(rows, symbol) {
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
export function validateIndicatorPolarity(rows, symbol) {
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
export function validateSearchQuote(rows) {
  for (const row of rows) {
    check(typeof row.code === 'string' && row.code.length <= 128 && /^[A-Z0-9_]+\.[A-Za-z0-9_.-]+$/.test(row.code),
      'Invalid saved search symbol.');
    check(typeof row.sec_type === 'string' || Number.isSafeInteger(row.sec_type) && row.sec_type >= 0 && row.sec_type <= 2147483647,
      'Invalid saved security type.');
    if (Object.hasOwn(row, 'stock_id')) exactIdentifier(row.stock_id);
  }
}
const communityContentTypes = new Set(['FEED', 'TOPIC', 'LIVE']);
export function validateCommunitySearch(rows) {
  for (const row of rows) {
    check(communityContentTypes.has(row.community_type), 'Invalid saved community type.');
    earningsWhole(row.publish_time, 0, 8640000000000000, 'Invalid saved community publication clock.');
  }
}
export function validateSearchHotStocks(rows) {
  for (const row of rows) {
    check(typeof row.code === 'string' && row.code.length <= 128 && /^[A-Z0-9_]+\.[A-Za-z0-9_.-]+$/.test(row.code),
      'Invalid saved hot-stock symbol.');
    check(typeof row.sec_type === 'string' || Number.isSafeInteger(row.sec_type) && row.sec_type >= 0 && row.sec_type <= 2147483647,
      'Invalid saved security type.');
  }
}
export function validateStockBasicInfo(rows) {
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
export function validateHistoricalInfo(rows, symbol) {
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
export function validatePlateStocks(rows) {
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
export function validateEconomicCalendar(rows) {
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
export function validateOwnerPlate(rows, symbol) {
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
export function validateRtData(rows, symbol) {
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
export function validateMarketSnapshot(rows, codeList) {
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
export function validateFinancialEstimates(rows, symbol) {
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
