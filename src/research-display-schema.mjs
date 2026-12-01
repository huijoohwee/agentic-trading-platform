import { researchMapping } from '../runtime/moomoo-research.mjs';
import { marketRestSpecs } from '../runtime/moomoo-market-rest.mjs';
import { describeMoomooArk, describeMoomooIpo, describeMoomooIndicators, describeMoomooMarketSnapshot, describeMoomooOwnerPlate, describeMoomooRanking, describeMoomooResearch, describeMoomooRtData, describeMoomooValuation, describeMoomooCalendar } from 'agentic-gateway/connectors/moomoo-market-rest';
import { describeMoomooReferenceData } from 'agentic-gateway/connectors/moomoo-reference-data';
import { describeMoomooSearchDiscovery } from 'agentic-gateway/connectors/moomoo-search-discovery';
import { arkTools, indicatorTools, marketSnapshotTools, rankingTools, regionalIpoTools, referenceDataTools, researchRestTools, rtDataTools, searchDiscoveryTools } from './moomoo-research-tools.mjs';
import { researchRouteUnits } from './provider-coverage.mjs';

// The builder seals these display fields. Dispatch definitions and Node runtime dependencies stay on the host.
const calendar = {
  columns: ['code', 'name', 'earnings_date', 'pub_type', 'period_text', 'eps_actual', 'eps_predict',
    'earnings_timestamp', 'price', 'published'],
  optional: ['revenue_actual', 'revenue_predict', 'ebit_actual', 'ebit_predict', 'market_cap', 'option_volume', 'iv', 'iv_rank', 'iv_percentile'],
  integers: ['earnings_timestamp'], text: ['code', 'name', 'earnings_date', 'pub_type', 'period_text'], booleans: ['published'],
  nullable: ['period_text', 'eps_actual', 'eps_predict'],
  units: researchRouteUnits('GET', '/api/v1.0/quote/earnings-calendar')
};
function columns(spec) {
  return { columns: Object.keys(spec.fields),
    ...(spec.nullable && { nullable: spec.nullable }),
    ...(spec.numeric && { decimals: spec.numeric }),
    ...(spec.integer && { integers: spec.integer }),
    ...(spec.text && { text: spec.text }),
    ...(spec.exact_integer && { exactIntegers: spec.exact_integer }),
    ...(spec.decimal_text && { decimalText: spec.decimal_text }),
    ...(spec.nested && { nested: Object.fromEntries(Object.entries(spec.nested).map(([field, child]) => [field, columns(child)])) }) };
}
function researchRestColumns(tool) {
  const spec = describeMoomooResearch(tool);
  const pageLimit = spec.row_limit
    ? spec.params[spec.row_limit.input]?.integer?.[1] ?? spec.row_limit.fallback
    : spec.series_limit ?? 600;
  return { columns: Object.keys(spec.fields), rowLimit: pageLimit,
    ...(spec.text?.length && { text: spec.text }),
    ...(spec.date?.length && { text: [...new Set([...(spec.text ?? []), ...spec.date])] }),
    ...(spec.integers?.length && { integers: spec.integers }),
    ...(spec.decimal_text?.length && { decimalText: spec.decimal_text }),
    ...(spec.pagination && { paged: true, cursorLimit: spec.cursor_limit,
      optionalTotal: spec.optional_total !== false }) };
}
function gatewayPagedColumns(spec) {
  return { columns: Object.keys(spec.fields).filter(name => !spec.optional?.includes(name)), ...(spec.optional && { optional: spec.optional }),
    ...(spec.text && { text: spec.text }),
    ...(spec.integers && { integers: spec.integers }),
    ...(spec.decimal_text && { decimalText: spec.decimal_text }),
    rowLimit: spec.params[spec.row_limit.input].integer[1], paged: true,
    cursorLimit: spec.cursor_limit, optionalTotal: true };
}
function ownerPlateColumns() {
  const spec = describeMoomooOwnerPlate();
  return { columns: Object.keys(spec.fields), optional: spec.optional, text: spec.text, rowLimit: spec.series_limit };
}
function indicatorColumns(tool) {
  const shape = spec => ({
    columns: Object.keys(spec.fields),
    ...(spec.text?.length && { text: spec.text }),
    ...(spec.integers?.length && { integers: spec.integers }),
    ...(spec.decimal_text?.length && { decimalText: spec.decimal_text }),
    ...(spec.decimal_arrays?.length && { decimalArrays: spec.decimal_arrays }),
    ...(spec.decimal_arrays?.length && { decimalArrayLimits: Object.fromEntries(spec.decimal_arrays.map(field => [field, spec.value_limit])) }),
    ...(spec.series_limit && { rowLimit: spec.series_limit }),
    ...(spec.nested && { nested: Object.fromEntries(Object.entries(spec.nested).map(([field, child]) => [field, shape(child)])) })
  });
  return shape(describeMoomooIndicators(tool));
}
function rtDataColumns() {
  const shape = spec => ({
    columns: Object.keys(spec.fields),
    ...(spec.optional && { optional: spec.optional }),
    ...(spec.text?.length && { text: spec.text }),
    ...(spec.integers?.length && { integers: spec.integers }),
    ...(spec.decimal_text?.length && { decimalText: spec.decimal_text }),
    ...(spec.series_limit && { rowLimit: spec.series_limit }),
    ...(spec.nested && { nested: Object.fromEntries(Object.entries(spec.nested).map(([field, child]) => [field, shape(child)])) })
  });
  return shape(describeMoomooRtData());
}
function marketSnapshotColumns() {
  const shape = spec => ({
    columns: Object.keys(spec.fields),
    ...(spec.optional?.length && { optional: spec.optional }),
    ...(spec.text?.length && { text: spec.text }),
    ...(spec.integers?.length && { integers: spec.integers }),
    ...(spec.integer_text?.length && { integerText: spec.integer_text }),
    ...(spec.booleans?.length && { booleans: spec.booleans }),
    ...(spec.decimal_text?.length && { decimalText: spec.decimal_text }),
    ...(spec.series_limit && { rowLimit: spec.series_limit }),
    ...(spec.nested && { objects: Object.fromEntries(Object.entries(spec.nested).map(([field, child]) => [field, shape(child)])) })
  });
  return shape(describeMoomooMarketSnapshot());
}
function referenceDataColumns(tool) {
  const spec = describeMoomooReferenceData(tool);
  return {
    columns: Object.keys(spec.fields).filter(name => !spec.optional?.includes(name)),
    ...(spec.optional && { optional: spec.optional }),
    ...(spec.text && { text: spec.text }),
    ...(spec.integers && { integers: spec.integers }),
    ...(spec.decimal_text && { decimalText: spec.decimal_text }),
    ...(spec.booleans && { booleans: spec.booleans }),
    ...(spec.nullable && { nullable: spec.nullable }),
    rowLimit: spec.row_limit ? spec.params[spec.row_limit.input].integer[1] : spec.series_limit ?? 600,
  };
}
function searchDiscoveryColumns(tool) {
  const spec = describeMoomooSearchDiscovery(tool);
  return {
    columns: Object.keys(spec.fields),
    ...(spec.text && { text: spec.text }),
    ...(spec.integers && { integers: spec.integers }),
    rowLimit: spec.row_limit ? spec.params[spec.row_limit.input].integer[1] : spec.series_limit ?? 600,
  };
}
function arkFields(names, descriptor, optional = []) {
  const dates = descriptor.date.filter(name => names.includes(name));
  return { columns: names.filter(name => !optional.includes(name)),
    ...(optional.length && { optional }),
    text: [...new Set([...descriptor.text, ...dates])].filter(name => names.includes(name)),
    integers: descriptor.integers.filter(name => names.includes(name)),
    decimalText: descriptor.decimal_text.filter(name => names.includes(name)) };
}
function arkColumns(tool) {
  const descriptor = describeMoomooArk(tool);
  const pageLimit = descriptor.row_limit
    ? descriptor.params[descriptor.row_limit.input]?.integer?.[1] ?? descriptor.row_limit.fallback
    : descriptor.series_limit ?? 1;
  return { ...arkFields(descriptor.field_names, descriptor, descriptor.optional_fields), rowLimit: pageLimit,
    ...(descriptor.pagination && { paged: true, cursorLimit: descriptor.cursor_limit, optionalTotal: true }),
    ...(descriptor.metadata_fields && { metadata: arkFields(descriptor.metadata_fields, descriptor) }),
    ...(descriptor.summary_fields && { summary: arkFields(descriptor.summary_fields, descriptor) }) };
}

const level = { columns: ['price', 'raw_volume', 'volume', 'order_count'], decimalText: ['price', 'volume'],
  exactIntegers: ['raw_volume'], integers: ['order_count'], nullable: ['volume'] };
const distributionAmounts = ['in', 'out'].flatMap(side =>
  ['super', 'big', 'mid', 'small'].map(size => 'capital_' + side + '_' + size));
const flowAmounts = ['in_flow', 'main_in_flow', 'super_in_flow', 'big_in_flow', 'mid_in_flow', 'sml_in_flow'];
const optionalFlow = ['main_deal_ratio', 'acc_main_in_flow'];
const estimateDisplayRow = {
  columns: ['fiscal_year', 'fiscal_quarter', 'period_str', 'actual_value', 'consensus_mean', 'num_analysts', 'currency'],
  integers: ['fiscal_year', 'fiscal_quarter', 'num_analysts'],
  text: ['period_str', 'currency'],
  decimalText: ['actual_value', 'consensus_mean'],
  rowLimit: 20,
};
const earningsIndicatorDisplayRow = {
  columns: ['indicator_type', 'actual_value', 'actual_yoy', 'predict_value', 'predict_yoy', 'last_year_actual_value',
    'surprise_diff', 'surprise_pct', 'surprise_label', 'is_only_predict'],
  text: ['indicator_type', 'actual_value', 'predict_value', 'last_year_actual_value', 'surprise_diff', 'surprise_label'],
  decimalText: ['actual_yoy', 'predict_yoy', 'surprise_pct'], booleans: ['is_only_predict'], rowLimit: 4,
};
const jpOverviewDisplay = {
  columns: ['fy_end', 'ordinary_profit', 'performance_rate', 'announcement_date'],
  integers: ['fy_end'], text: ['ordinary_profit', 'announcement_date'], decimalText: ['performance_rate'],
};
const jpCurrentProgressDisplay = {
  columns: ['fy_end', 'sales_progress_rate', 'op_progress_rate', 'rp_progress_rate', 'np_progress_rate'],
  integers: ['fy_end'], decimalText: ['sales_progress_rate', 'op_progress_rate', 'rp_progress_rate', 'np_progress_rate'],
};
const jpProgressItemDisplay = {
  columns: ['fy_end', 'period_type', 'actual_value', 'progress_rate', 'initial_company_forecast', 'latest_company_forecast',
    'analyst_consensus'],
  integers: ['fy_end', 'period_type'], decimalText: ['progress_rate'],
  text: ['actual_value', 'initial_company_forecast', 'latest_company_forecast', 'analyst_consensus'], rowLimit: 100,
};
const marketColumns = {
  ...Object.fromEntries(Object.entries(referenceDataTools).map(([operation, tool]) => [operation, referenceDataColumns(tool)])),
  ...Object.fromEntries(Object.entries(searchDiscoveryTools).map(([operation, tool]) => [operation, searchDiscoveryColumns(tool)])),
  ...Object.fromEntries(Object.entries(arkTools).map(([operation, tool]) => [operation, arkColumns(tool)])),
  ...Object.fromEntries(Object.entries(indicatorTools).map(([operation, tool]) => [operation, indicatorColumns(tool)])),
  ...Object.fromEntries(Object.entries(rtDataTools).map(([operation]) => [operation, rtDataColumns()])),
  ...Object.fromEntries(Object.entries(marketSnapshotTools).map(([operation]) => [operation, marketSnapshotColumns()])),
  ...Object.fromEntries(Object.entries(researchRestTools).map(([operation, tool]) =>
    [operation, researchRestColumns(tool)])),
  ...Object.fromEntries(Object.entries(regionalIpoTools).map(([operation, tool]) => {
    const { textFields, integerFields, decimalFields, booleanFields } = describeMoomooIpo(tool);
    return [operation, { columns: ['code', 'name'], optional: [...textFields.slice(2), ...integerFields, ...decimalFields, ...booleanFields],
      text: textFields, integerText: integerFields, decimalText: decimalFields, booleans: booleanFields }];
  })),
  ...Object.fromEntries(Object.entries(rankingTools).map(([operation, tool]) => {
    const { textFields, integerFields, decimalFields, maxPageSize, maxCursorLength } = describeMoomooRanking(tool);
    return [operation, { columns: [...textFields, ...decimalFields, ...integerFields], text: textFields,
      decimalText: decimalFields, integerText: integerFields, rowLimit: maxPageSize, cursorLimit: maxCursorLength, paged: true }];
  })),
  'read.dividend-calendar': { columns: ['code', 'name', 'statement', 'ex_date', 'record_date', 'dividend_payable_date'],
    text: ['code', 'name', 'statement', 'ex_date', 'record_date', 'dividend_payable_date'],
    nullable: ['record_date', 'dividend_payable_date'], paged: true, rowLimit: 200 },
  'read.economic-calendar': { columns: ['article_id', 'title', 'timestamp', 'item_type', 'country', 'star'],
    optional: ['previous', 'consensus', 'actual', 'detail_url', 'is_focus'],
    text: ['article_id', 'title', 'country', 'previous', 'consensus', 'actual', 'detail_url'],
    integers: ['timestamp', 'star'], booleans: ['is_focus'], paged: true, rowLimit: 100 },
  'read.economic-calendar-hot': gatewayPagedColumns(describeMoomooCalendar('quote_economic_calendar_hot')),
  'read.economic-calendar-search': gatewayPagedColumns(describeMoomooCalendar('quote_economic_calendar_search')),
  'read.plate-stocks': gatewayPagedColumns(describeMoomooValuation('quote_valuation_plate_stock_list')),
  'read.capital-distribution': { columns: ['symbol', 'update_time', ...distributionAmounts], rowLimit: 1,
    text: ['symbol'], integers: ['update_time'], decimalText: distributionAmounts },
  'read.capital-flow-history': { columns: ['symbol', 'period_type', 'capital_flow_item_time', ...flowAmounts],
    text: ['symbol', 'period_type'], integers: ['capital_flow_item_time'], optional: optionalFlow,
    decimalText: [...flowAmounts, ...optionalFlow], rowLimit: 1000, paged: true },
  'read.analyst-consensus': { columns: ['symbol', 'rating', 'total', 'strong_buy', 'buy', 'hold', 'underperform', 'sell',
      'average', 'highest', 'lowest', 'update_time', 'update_time_str'],
    optional: ['num_of_target_analysts'], nullable: ['num_of_target_analysts'], rowLimit: 1,
    text: ['symbol', 'update_time_str'], integers: ['rating', 'total', 'num_of_target_analysts', 'update_time'],
    decimalText: ['strong_buy', 'buy', 'hold', 'underperform', 'sell', 'average', 'highest', 'lowest'] },
  'read.dividend-statistics': { columns: ['symbol', 'dividend_count', 'dividend_yield_ttm', 'payout_ratio_lfy',
      'distribution_frequency', 'recent_statement', 'recent_ex_date', 'recent_payable_date', 'recent_pub_date',
      'recent_ex_date_timestamp', 'annual_dividends'],
    optional: ['next_statement', 'next_ex_date', 'next_payable_date', 'next_pub_date'], rowLimit: 1,
    integers: ['dividend_count', 'distribution_frequency', 'recent_ex_date_timestamp'],
    text: ['symbol', 'recent_statement', 'recent_ex_date', 'recent_payable_date', 'recent_pub_date',
      'next_statement', 'next_ex_date', 'next_payable_date', 'next_pub_date'],
    decimalText: ['dividend_yield_ttm', 'payout_ratio_lfy'],
    nested: { annual_dividends: { columns: ['year', 'annual_dividend_per_share', 'annual_dividend_yield', 'currency'],
      text: ['year', 'currency'], decimalText: ['annual_dividend_per_share', 'annual_dividend_yield'], rowLimit: 30 } } },
  'read.stock-splits': { columns: ['symbol', 'reform_type', 'rate', 'event_status', 'scheme_statement',
      'dir_deci_pub_date', 'dir_deci_pub_date_str', 'ex_date', 'ex_date_str', 'sm_deci_date', 'sm_deci_date_str',
      'new_par_value', 'shares_after_effect', 'new_trade_unit', 'temp_share_code', 'temp_share_abbr_name'],
    optional: ['temp_trade_begin_date', 'temp_trade_begin_date_str', 'simul_trade_begin_date', 'simul_trade_begin_date_str',
      'simul_trade_end_date', 'simul_trade_end_date_str'],
    text: ['symbol', 'reform_type', 'rate', 'event_status', 'scheme_statement', 'temp_share_code', 'temp_share_abbr_name',
      'dir_deci_pub_date_str', 'ex_date_str', 'sm_deci_date_str', 'temp_trade_begin_date_str', 'simul_trade_begin_date_str', 'simul_trade_end_date_str'],
    integers: ['dir_deci_pub_date', 'ex_date', 'sm_deci_date', 'temp_trade_begin_date', 'simul_trade_begin_date', 'simul_trade_end_date', 'new_trade_unit'],
    decimalText: ['new_par_value', 'shares_after_effect'] },
  'read.stock-buybacks': { columns: ['symbol', 'end_date', 'end_date_str', 'share_type', 'buy_back_sum', 'buy_back_money', 'percentage'],
    optional: ['publ_date', 'publ_date_str', 'currency', 'cumulative_sum', 'high_price', 'low_price', 'cumulative_percentage',
      'change_reg_date', 'change_reg_date_str', 'change_date', 'change_date_str', 'advance_date', 'advance_date_str',
      'meet_pass_date', 'meet_pass_date_str', 'start_date', 'start_date_str', 'pay_date', 'pay_date_str',
      'event_proce_desc', 'seller', 'buy_back_mode', 'volume_floor', 'volume_ceiling', 'value_floor', 'value_ceiling', 'price_floor', 'price_ceiling'],
    text: ['symbol', 'currency', 'share_type', 'event_proce_desc', 'seller', 'buy_back_mode', 'publ_date_str', 'end_date_str',
      'change_reg_date_str', 'change_date_str', 'advance_date_str', 'meet_pass_date_str', 'start_date_str', 'pay_date_str'],
    integers: ['publ_date', 'end_date', 'buy_back_sum', 'cumulative_sum', 'change_reg_date', 'change_date', 'advance_date',
      'meet_pass_date', 'start_date', 'pay_date', 'volume_floor', 'volume_ceiling'],
    decimalText: ['buy_back_money', 'percentage', 'high_price', 'low_price', 'cumulative_percentage',
      'value_floor', 'value_ceiling', 'price_floor', 'price_ceiling'], rowLimit: 50, paged: true, cursorLimit: 1000,
    optionalTotal: true },
  'read.financial-estimates': { columns: ['symbol', 'period_type', 'currency', 'historical_estimates', 'future_estimates'],
    text: ['symbol', 'period_type', 'currency'], rowLimit: 1,
    nested: { historical_estimates: estimateDisplayRow, future_estimates: estimateDisplayRow } },
  'read.owner-plate': ownerPlateColumns(),
  'read.earnings-card': { columns: ['symbol', 'fiscal_year', 'period', 'currency_code', 'publish_time', 'publish_type',
      'scheme', 'highlights_content', 'performance_insights', 'indicators'], rowLimit: 1,
    integers: ['fiscal_year', 'publish_time'],
    text: ['symbol', 'period', 'currency_code', 'publish_type', 'scheme', 'highlights_content'],
    textArrays: ['performance_insights'], textArrayLimits: { performance_insights: 100 },
    nested: { indicators: earningsIndicatorDisplayRow } },
  'read.jp-performance-progress': { columns: ['symbol', 'currency_code', 'overview', 'current_progress_rate', 'sales_items',
      'operating_profit_items', 'ordinary_profit_items', 'net_profit_items'], rowLimit: 1,
    text: ['symbol', 'currency_code'],
    objects: { overview: jpOverviewDisplay, current_progress_rate: jpCurrentProgressDisplay },
    nested: { sales_items: jpProgressItemDisplay, operating_profit_items: jpProgressItemDisplay,
      ordinary_profit_items: jpProgressItemDisplay, net_profit_items: jpProgressItemDisplay } },
  'read.jp-performance-revised': { columns: ['symbol', 'currency_code', 'announcement_date', 'fy_end', 'data_type',
      'sales_value', 'sales_revised_type', 'op_value', 'op_revised_type', 'rp_value', 'rp_revised_type',
      'np_value', 'np_revised_type'], rowLimit: 200, integers: ['fy_end'],
    text: ['symbol', 'currency_code', 'announcement_date', 'data_type', 'sales_value', 'sales_revised_type',
      'op_value', 'op_revised_type', 'rp_value', 'rp_revised_type', 'np_value', 'np_revised_type'] },
  'read.revenue-breakdown': { columns: ['symbol', 'period', 'currency_code', 'breakdown_list', 'screen_date_list'], rowLimit: 1,
    text: ['symbol', 'period', 'currency_code'],
    nested: {
      breakdown_list: { columns: ['type', 'item_list'], integers: ['type'], rowLimit: 4,
        nested: { item_list: { columns: ['name', 'main_oper_income', 'ratio'], text: ['name'],
          decimalText: ['main_oper_income', 'ratio'], rowLimit: 600 } } },
      screen_date_list: { columns: ['date', 'period_text', 'financial_type'], integers: ['date', 'financial_type'],
        text: ['period_text'], rowLimit: 600 } } },
  'read.earnings-price-history': { columns: ['symbol', 'fiscal_year', 'financial_type', 'period_text', 'is_current',
      'pub_trading_day', 'pub_trading_day_str', 'pub_time', 'pub_time_str', 'pub_type',
      'predict_vola_ratio_newest', 'predict_vola_ratio_highest', 'predict_vola_val_newest', 'predict_vola_val_highest',
      'option_iv_crush', 'option_strike_date_iv_crush', 'trading_day', 'trading_day_str', 'open_price', 'close_price',
      'highest_price', 'lowest_price', 'last_close_price', 'volume', 'schedule_delta', 'schedule_close_price'],
    text: ['symbol', 'period_text', 'pub_trading_day_str', 'pub_time_str', 'trading_day_str'],
    integers: ['fiscal_year', 'financial_type', 'pub_trading_day', 'pub_time', 'pub_type', 'trading_day', 'volume', 'schedule_delta'],
    booleans: ['is_current'],
    decimalText: ['predict_vola_ratio_newest', 'predict_vola_ratio_highest', 'predict_vola_val_newest', 'predict_vola_val_highest',
      'option_iv_crush', 'option_strike_date_iv_crush', 'open_price', 'close_price', 'highest_price', 'lowest_price',
      'last_close_price', 'schedule_close_price'], rowLimit: 5000 },
  'read.earnings-price-move': { columns: ['symbol', 'fiscal_year', 'financial_type', 'period_text',
      'pub_trading_day', 'pub_trading_day_str', 'pub_type', 'price_info_index', 'day_offset', 'trading_day',
      'trading_day_str', 'open_price', 'close_price', 'highest_price', 'lowest_price', 'last_close_price',
      'option_iv', 'option_hv', 'volume', 'volume_precision'],
    text: ['symbol', 'period_text', 'pub_trading_day_str', 'trading_day_str'],
    integers: ['fiscal_year', 'financial_type', 'pub_trading_day', 'pub_type', 'price_info_index', 'day_offset',
      'trading_day', 'volume', 'volume_precision'],
    decimalText: ['open_price', 'close_price', 'highest_price', 'lowest_price', 'last_close_price', 'option_iv', 'option_hv'],
    summary: { columns: ['overview_recent_period_count', 'overview_avg_earnings_day_change_pct'],
      integers: ['overview_recent_period_count'], decimalText: ['overview_avg_earnings_day_change_pct'] }, rowLimit: 5000 },
  'read.market-state': { columns: ['symbol', 'market_state', 'broker_id', 'time_date', 'stock_name', 'sc_name', 'tc_name', 'traded_seconds', 'total_seconds', 'trade_section', 'broker_ids'],
    text: ['symbol', 'market_state', 'stock_name', 'sc_name', 'tc_name', 'traded_seconds', 'total_seconds', 'trade_section', 'broker_ids'],
    integers: ['time_date', 'broker_id'], nullable: ['time_date', 'broker_id', 'stock_name', 'sc_name', 'tc_name', 'traded_seconds', 'total_seconds', 'trade_section', 'broker_ids'] },
  'read.trading-days': { columns: ['market', 'market_date', 'trade_date_type', 'trade_second'],
    text: ['market', 'market_date', 'trade_date_type'], integers: ['trade_second'] },
  'read.ticker': { columns: ['symbol', 'name', 'market_date', 'time_ms', 'last', 'price_source', 'open', 'high', 'low', 'prev_close', 'volume', 'turnover', 'suspended'],
    text: ['symbol', 'name', 'market_date', 'price_source'], integers: ['time_ms'], booleans: ['suspended'], exactIntegers: ['volume'],
    decimalText: ['last', 'open', 'high', 'low', 'prev_close', 'turnover'], nullable: ['open', 'high', 'low', 'prev_close', 'volume', 'turnover', 'suspended'] },
  'read.depth': { columns: ['symbol', 'name', 'exchange', 'time_ms', 'volume_precision', 'bid_flag', 'ask_flag', 'bids', 'asks'],
    text: ['symbol', 'name', 'exchange'], integers: ['time_ms', 'volume_precision', 'bid_flag', 'ask_flag'],
    nullable: ['volume_precision'], nested: { bids: level, asks: level } },
  'read.tape': { columns: ['symbol', 'time_ms', 'sequence', 'price', 'price_ex', 'raw_volume', 'volume_precision', 'volume', 'turnover',
      'direction', 'tick_type', 'period', 'pred_side', 'trade_type'], rowLimit: 750, integers: ['time_ms', 'volume_precision'], exactIntegers: ['sequence'],
    text: ['symbol', 'direction', 'tick_type', 'period', 'pred_side', 'trade_type'], decimalText: ['price', 'price_ex', 'raw_volume', 'volume', 'turnover'],
    nullable: ['price_ex', 'volume_precision', 'volume', 'pred_side', 'trade_type'] },
  'read.candles': { columns: ['symbol', 'time_ms', 'market_date', 'open', 'high', 'low', 'close', 'prev_close', 'volume', 'turnover',
      'turnover_rate_pct', 'change_pct', 'ktype', 'autype', 'extended_time', 'pred_side'],
    text: ['symbol', 'market_date'], integers: ['time_ms', 'ktype', 'autype', 'extended_time', 'pred_side'], exactIntegers: ['volume'],
    decimalText: ['open', 'high', 'low', 'close', 'prev_close', 'turnover', 'turnover_rate_pct', 'change_pct'], nullable: ['prev_close', 'turnover_rate_pct', 'change_pct'] }
};
const currentBars = marketColumns['read.candles'];
marketColumns['read.candle-history'] = {
  ...currentBars, rowLimit: 370, paged: true,
  columns: [...currentBars.columns, 'raw_volume', 'volume_precision', 'utc_offset_minutes', 'pe_ratio', 'open_interest',
    'reported_settle_price', 'implied_volatility_pct', 'name', 'sc_name', 'tc_name'],
  integers: [...currentBars.integers, 'volume_precision', 'utc_offset_minutes'],
  exactIntegers: ['raw_volume', 'open_interest'],
  decimalText: [...currentBars.decimalText, 'volume', 'pe_ratio', 'reported_settle_price', 'implied_volatility_pct'],
  text: [...currentBars.text, 'name', 'sc_name', 'tc_name'],
  nullable: [...currentBars.nullable, 'market_date', 'volume', 'volume_precision', 'utc_offset_minutes', 'pe_ratio', 'open_interest',
    'reported_settle_price', 'implied_volatility_pct', 'name', 'sc_name', 'tc_name']
};
export const researchDisplaySchema = { 'read.calendar': calendar,
  ...Object.fromEntries(Object.entries(marketRestSpecs).map(([operation, spec]) =>
    [operation, { ...marketColumns[operation], units: researchRouteUnits(spec.method, spec.path) }])),
  ...Object.fromEntries(Object.entries(researchMapping.operations).map(([operation, spec]) => {
    const shape = operation === 'read.stock-screen'
      ? { columns: ['symbol', 'name', 'factors'], text: ['symbol', 'name'],
        nested: { factors: { columns: ['factor', 'raw', 'value'], text: ['factor'], exactIntegers: ['raw'], decimalText: ['value'] } } }
      : columns(spec);
    return [operation, { ...shape, units: researchRouteUnits(spec.method, spec.path), paged: Boolean(spec.pagination) || operation === 'read.stock-screen' }];
  }))
};
