import fieldRegister from 'agentic-gateway/connectors/moomoo-fields.json' with { type: 'json' };
import { arkTools, indicatorTools, marketSnapshotTools, rankingTools, ipoMcpTools, ipoRestOnlyTools, researchRestTools, researchTools, referenceDataTools, rtDataTools, searchDiscoveryTools, sessionTools } from '../src/moomoo-research-tools.mjs';
import { buildMoomooSessionArguments, buildMoomooCapitalFlowArguments, describeMoomooCapitalFlow, buildMoomooAnalystConsensusArguments, describeMoomooAnalystConsensus, buildMoomooCorporateActionsArguments, describeMoomooCorporateActions, buildMoomooFinancialsArguments, describeMoomooFinancials, buildMoomooValuationArguments, describeMoomooValuation, buildMoomooCalendarArguments, describeMoomooCalendar, buildMoomooOwnerPlateArguments, describeMoomooOwnerPlate, buildMoomooRtDataArguments, describeMoomooRtData, buildMoomooIpoArguments, describeMoomooIpo, buildMoomooHistoryArguments, describeMoomooHistory, buildMoomooMarketRequest, projectMoomooMarketResponse, marketRestRoutes } from 'agentic-gateway/connectors/moomoo-market-rest';
import { buildMoomooMarketSnapshotArguments, describeMoomooMarketSnapshot } from 'agentic-gateway/connectors/moomoo-market-snapshot';
import { buildMoomooReferenceDataArguments, buildMoomooReferenceDataRequest, describeMoomooReferenceData, projectMoomooReferenceDataResponse, referenceDataRoutes } from 'agentic-gateway/connectors/moomoo-reference-data';
import { buildMoomooSearchDiscoveryArguments, buildMoomooSearchDiscoveryRequest, describeMoomooSearchDiscovery, projectMoomooSearchDiscoveryResponse, searchDiscoveryRoutes } from 'agentic-gateway/connectors/moomoo-search-discovery';
import { requireThat, sha } from './core.mjs';
import { researchMapping } from './moomoo-research.mjs';

const profile = 'moomoo-market-rest/v1';
const restOnly = {
  ...arkTools, ...indicatorTools, ...rankingTools, ...ipoRestOnlyTools, ...researchRestTools,
  'read.search-quote': referenceDataTools['read.search-quote'],
  'read.historical-info': referenceDataTools['read.historical-info'],
  'read.search-hot-stocks': searchDiscoveryTools['read.search-hot-stocks'],
  'read.search-hot-topics': searchDiscoveryTools['read.search-hot-topics'],
  'read.dividend-calendar': 'rest_dividend_calendar',
  'read.dividend-statistics': 'quote_corporate_actions_dividend_statistics',
  'read.economic-calendar': 'rest_economic_calendar_list',
  'read.financial-estimates': 'quote_financials_estimate',
  'read.earnings-card': 'quote_financials_earnings_card',
  'read.jp-performance-progress': 'quote_financials_jp_performance_progress',
  'read.jp-performance-revised': 'quote_financials_jp_performance_revised',
};
export function requiresMarketRest(operation, tool) {
  return Object.hasOwn(restOnly, operation) || Object.values(restOnly).includes(tool);
}
export const marketRestSpecs = Object.fromEntries(Object.entries({
  ...sessionTools,
  ...referenceDataTools,
  ...searchDiscoveryTools,
  ...rtDataTools,
  ...marketSnapshotTools,
  'read.ticker': 'quote_stock_quote', 'read.depth': 'quote_order_book',
  'read.tape': 'quote_rt_ticker', 'read.candles': 'quote_cur_kline', 'read.candle-history': 'quote_history_kline', ...ipoMcpTools, ...restOnly,
  'read.capital-distribution': 'quote_capital_distribution',
  'read.capital-flow-history': 'quote_capital_flow_history',
  'read.plate-stocks': 'quote_valuation_plate_stock_list',
  'read.economic-calendar-hot': 'quote_economic_calendar_hot',
  'read.economic-calendar-search': 'quote_economic_calendar_search',
  'read.analyst-consensus': 'quote_research_analyst_consensus',
  'read.owner-plate': 'quote_owner_plate',
  'read.stock-splits': 'quote_corporate_actions_stock_splits',
  'read.stock-buybacks': 'quote_corporate_actions_buybacks',
  'read.revenue-breakdown': 'quote_financials_revenue_breakdown',
  'read.earnings-price-history': 'quote_financials_earnings_price_history',
  'read.earnings-price-move': 'quote_financials_earnings_price_move',
  ...Object.fromEntries(Object.entries(researchTools).filter(([operation]) => operation.startsWith('read.company-'))),
}).map(([operation, tool]) => {
  const route = Object.hasOwn(referenceDataRoutes, tool) ? referenceDataRoutes[tool]
    : Object.hasOwn(searchDiscoveryRoutes, tool) ? searchDiscoveryRoutes[tool] : marketRestRoutes[tool];
  if (!route) throw Error('Missing market REST route for ' + tool);
  const [method, path] = route.split(' ');
  const spec = { profile, tool, method, path, rows_path: [], pin_inputs: true };
  return [operation, { ...spec, schema_digest: sha(spec) }];
}));

const sessionProfile = 'moomoo-session-mcp/v1';
const directory = new Map(fieldRegister.tools.map(entry => [entry.name, entry]));
export const sessionMcpSpecs = Object.fromEntries(Object.entries(sessionTools).map(([op, tool]) => [op,
  { profile: sessionProfile, tool, rows_path: [], pin_inputs: true, projection_digest: sha(directory.get(tool)) }]));
export function isSessionMcp(operation, spec) {
  return Object.hasOwn(sessionTools, operation) || Object.values(sessionTools).includes(spec.tool) || spec.profile === sessionProfile;
}
export function verifySessionMcp(operation, spec) {
  requireThat(Object.hasOwn(sessionMcpSpecs, operation) && sha(sessionMcpSpecs[operation]) === sha(spec), 'INVALID_MAPPING');
}
export function sessionMcpArguments(spec, inputs, allowed) {
  const { grant, ...parameters } = inputs;
  requireThat(allowed.name === spec.tool && allowed.inputs_digest === sha(parameters), 'SCOPE_DENIED');
  const args = buildMoomooSessionArguments(spec.tool, parameters);
  for (const field of directory.get(spec.tool).params) {
    if (field.enum) requireThat(field.enum.includes(args[field.name]), 'INVALID_PARAMETER');
  }
  return args;
}

const capitalProfile = 'moomoo-capital-mcp/v1';
const capitalTools = Object.freeze({
  'read.capital-distribution': 'quote_capital_distribution',
  'read.capital-flow-history': 'quote_capital_flow_history',
});
export const capitalMcpSpecs = Object.fromEntries(Object.entries(capitalTools).map(([op, tool]) => [op,
  { profile: capitalProfile, tool, rows_path: [], pin_inputs: true, projection_digest: sha(describeMoomooCapitalFlow(tool)) }]));
export function isCapitalMcp(operation, spec) {
  return Object.hasOwn(capitalTools, operation) || Object.values(capitalTools).includes(spec.tool) || spec.profile === capitalProfile;
}
export function verifyCapitalMcp(operation, spec) {
  requireThat(Object.hasOwn(capitalMcpSpecs, operation) && sha(capitalMcpSpecs[operation]) === sha(spec), 'INVALID_MAPPING');
}
export function capitalMcpArguments(spec, inputs, allowed) {
  const { grant, ...parameters } = inputs;
  requireThat(allowed.name === spec.tool && allowed.inputs_digest === sha(parameters), 'SCOPE_DENIED');
  return buildMoomooCapitalFlowArguments(spec.tool, parameters);
}

const consensusProfile = 'moomoo-analyst-consensus-mcp/v1';
const consensusTools = Object.freeze({ 'read.analyst-consensus': 'quote_research_analyst_consensus' });
export const consensusMcpSpecs = Object.fromEntries(Object.entries(consensusTools).map(([op, tool]) => [op,
  { profile: consensusProfile, tool, rows_path: [], pin_inputs: true, projection_digest: sha(describeMoomooAnalystConsensus(tool)) }]));
export function isConsensusMcp(operation, spec) {
  return Object.hasOwn(consensusTools, operation) || Object.values(consensusTools).includes(spec.tool) || spec.profile === consensusProfile;
}
export function verifyConsensusMcp(operation, spec) {
  requireThat(Object.hasOwn(consensusMcpSpecs, operation) && sha(consensusMcpSpecs[operation]) === sha(spec), 'INVALID_MAPPING');
}
export function consensusMcpArguments(spec, inputs, allowed) {
  const { grant, ...parameters } = inputs;
  requireThat(allowed.name === spec.tool && allowed.inputs_digest === sha(parameters), 'SCOPE_DENIED');
  return buildMoomooAnalystConsensusArguments(spec.tool, parameters);
}

const ownerPlateMcpProfile = 'moomoo-owner-plate-mcp/v1';
const ownerPlateMcpTools = Object.freeze({ 'read.owner-plate': 'quote_owner_plate' });
export const ownerPlateMcpSpecs = Object.fromEntries(Object.entries(ownerPlateMcpTools).map(([op, tool]) => [op,
  { profile: ownerPlateMcpProfile, tool, rows_path: [], pin_inputs: true, projection_digest: sha(describeMoomooOwnerPlate()) }]));
export const ownerPlateMcpMapping = { protocol: '2025-11-25', operations: ownerPlateMcpSpecs };
export function isOwnerPlateMcp(operation, spec) {
  return Object.hasOwn(ownerPlateMcpTools, operation) || Object.values(ownerPlateMcpTools).includes(spec.tool) || spec.profile === ownerPlateMcpProfile;
}
export function verifyOwnerPlateMcp(operation, spec) {
  requireThat(Object.hasOwn(ownerPlateMcpSpecs, operation) && sha(ownerPlateMcpSpecs[operation]) === sha(spec), 'INVALID_MAPPING');
}
export function ownerPlateMcpArguments(spec, inputs, allowed) {
  const { grant, ...parameters } = inputs;
  requireThat(allowed.name === spec.tool && allowed.inputs_digest === sha(parameters), 'SCOPE_DENIED');
  return buildMoomooOwnerPlateArguments(spec.tool, parameters);
}

const rtDataMcpProfile = 'moomoo-rt-data-mcp/v1';
const rtDataMcpTools = Object.freeze({ 'read.rt-data': 'quote_rt_data' });
export const rtDataMcpSpecs = Object.fromEntries(Object.entries(rtDataMcpTools).map(([op, tool]) => [op,
  { profile: rtDataMcpProfile, tool, rows_path: [], pin_inputs: true, projection_digest: sha(describeMoomooRtData()) }]));
export const rtDataMcpMapping = { protocol: '2025-11-25', operations: rtDataMcpSpecs };
export function isRtDataMcp(operation, spec) {
  return Object.hasOwn(rtDataMcpTools, operation) || Object.values(rtDataMcpTools).includes(spec.tool) || spec.profile === rtDataMcpProfile;
}
export function verifyRtDataMcp(operation, spec) {
  requireThat(Object.hasOwn(rtDataMcpSpecs, operation) && sha(rtDataMcpSpecs[operation]) === sha(spec), 'INVALID_MAPPING');
}
export function rtDataMcpArguments(spec, inputs, allowed) {
  const { grant, ...parameters } = inputs;
  requireThat(allowed.name === spec.tool && allowed.inputs_digest === sha(parameters), 'SCOPE_DENIED');
  return buildMoomooRtDataArguments(spec.tool, parameters);
}
export function validateRtDataMcpSource(source) {
  const shape = describeMoomooRtData();
  const names = new Set([...shape.decimal_text ?? [], ...Object.values(shape.nested ?? {}).flatMap(child => child.decimal_text ?? [])]);
  const visit = value => {
    if (value === null || typeof value !== 'object') return;
    if (Array.isArray(value)) { value.forEach(visit); return; }
    for (const [key, item] of Object.entries(value)) {
      if (names.has(key) && typeof item === 'number')
        requireThat(Number.isFinite(item) && (!Number.isInteger(item) || Number.isSafeInteger(item)), 'INVALID_PAGE');
      visit(item);
    }
  };
  visit(source);
}

const historyMcpProfile = 'moomoo-history-kline-mcp/v1';
const historyMcpTools = Object.freeze({ 'read.candle-history': 'quote_history_kline' });
export const historyMcpSpecs = Object.fromEntries(Object.entries(historyMcpTools).map(([op, tool]) => [op,
  { profile: historyMcpProfile, tool, rows_path: [], pin_inputs: true, projection_digest: sha(describeMoomooHistory()) }]));
export const historyMcpMapping = { protocol: '2025-11-25', operations: historyMcpSpecs };
export function isHistoryMcp(operation, spec) {
  return Object.hasOwn(historyMcpTools, operation) || Object.values(historyMcpTools).includes(spec.tool) || spec.profile === historyMcpProfile;
}
export function verifyHistoryMcp(operation, spec) {
  requireThat(Object.hasOwn(historyMcpSpecs, operation) && sha(historyMcpSpecs[operation]) === sha(spec), 'INVALID_MAPPING');
}
export function historyMcpArguments(spec, inputs, allowed) {
  const { grant, ...parameters } = inputs;
  requireThat(allowed.name === spec.tool && allowed.inputs_digest === sha(parameters), 'SCOPE_DENIED');
  return buildMoomooHistoryArguments(spec.tool, parameters);
}
export function validateHistoryMcpSource(source) {
  const { decimalFields, integerFields } = describeMoomooHistory();
  const names = new Set([...decimalFields, ...integerFields]);
  const visit = value => {
    if (value === null || typeof value !== 'object') return;
    if (Array.isArray(value)) { value.forEach(visit); return; }
    for (const [key, item] of Object.entries(value)) {
      if (names.has(key) && typeof item === 'number')
        requireThat(Number.isFinite(item) && (!Number.isInteger(item) || Number.isSafeInteger(item)), 'INVALID_PAGE');
      visit(item);
    }
  };
  visit(source);
}

const ipoMcpProfile = 'moomoo-regional-ipo-mcp/v1';
export const ipoMcpSpecs = Object.fromEntries(Object.entries(ipoMcpTools).map(([op, tool]) => [op,
  { profile: ipoMcpProfile, tool, rows_path: [], pin_inputs: true, projection_digest: sha(describeMoomooIpo(tool)) }]));
export const ipoMcpMapping = { protocol: '2025-11-25', operations: ipoMcpSpecs };
export function isIpoMcp(operation, spec) {
  return Object.hasOwn(ipoMcpTools, operation) || Object.values(ipoMcpTools).includes(spec.tool) || spec.profile === ipoMcpProfile;
}
export function verifyIpoMcp(operation, spec) {
  requireThat(Object.hasOwn(ipoMcpSpecs, operation) && sha(ipoMcpSpecs[operation]) === sha(spec), 'INVALID_MAPPING');
}
export function ipoMcpArguments(spec, inputs, allowed) {
  const { grant, ...parameters } = inputs;
  requireThat(allowed.name === spec.tool && allowed.inputs_digest === sha(parameters), 'SCOPE_DENIED');
  return buildMoomooIpoArguments(spec.tool, parameters);
}
export function validateIpoMcpSource(spec, source) {
  const { decimalFields, integerFields } = describeMoomooIpo(spec.tool);
  const names = new Set([...decimalFields, ...integerFields]);
  const visit = value => {
    if (value === null || typeof value !== 'object') return;
    if (Array.isArray(value)) { value.forEach(visit); return; }
    for (const [key, item] of Object.entries(value)) {
      if (names.has(key) && typeof item === 'number')
        requireThat(Number.isFinite(item) && (!Number.isInteger(item) || Number.isSafeInteger(item)), 'INVALID_PAGE');
      visit(item);
    }
  };
  visit(source);
}

const snapshotMcpProfile = 'moomoo-market-snapshot-mcp/v1';
const snapshotMcpTools = Object.freeze({ 'read.market-snapshot': 'quote_market_snapshot' });
export const snapshotMcpSpecs = Object.fromEntries(Object.entries(snapshotMcpTools).map(([op, tool]) => [op,
  { profile: snapshotMcpProfile, tool, rows_path: [], pin_inputs: true, projection_digest: sha(describeMoomooMarketSnapshot()) }]));
export const snapshotMcpMapping = { protocol: '2025-11-25', operations: snapshotMcpSpecs };
export function isSnapshotMcp(operation, spec) {
  return Object.hasOwn(snapshotMcpTools, operation) || Object.values(snapshotMcpTools).includes(spec.tool) || spec.profile === snapshotMcpProfile;
}
export function verifySnapshotMcp(operation, spec) {
  requireThat(Object.hasOwn(snapshotMcpSpecs, operation) && sha(snapshotMcpSpecs[operation]) === sha(spec), 'INVALID_MAPPING');
}
export function snapshotMcpArguments(spec, inputs, allowed) {
  const { grant, ...parameters } = inputs;
  requireThat(allowed.name === spec.tool && allowed.inputs_digest === sha(parameters), 'SCOPE_DENIED');
  return buildMoomooMarketSnapshotArguments(spec.tool, parameters);
}
export function validateSnapshotMcpSource(source) {
  const shape = describeMoomooMarketSnapshot();
  const names = new Set([...shape.decimal_text ?? [], ...shape.integer_text ?? [],
    ...Object.values(shape.nested ?? {}).flatMap(child => [...child.decimal_text ?? [], ...child.integer_text ?? []])]);
  const visit = value => {
    if (value === null || typeof value !== 'object') return;
    if (Array.isArray(value)) { value.forEach(visit); return; }
    for (const [key, item] of Object.entries(value)) {
      if (names.has(key) && typeof item === 'number')
        requireThat(Number.isFinite(item) && (!Number.isInteger(item) || Number.isSafeInteger(item)), 'INVALID_PAGE');
      visit(item);
    }
  };
  visit(source);
}

const corporateProfile = 'moomoo-corporate-actions-mcp/v1';
const corporateTools = Object.freeze({
  'read.stock-splits': 'quote_corporate_actions_stock_splits',
  'read.stock-buybacks': 'quote_corporate_actions_buybacks',
});
export const corporateMcpSpecs = Object.fromEntries(Object.entries(corporateTools).map(([op, tool]) => [op,
  { profile: corporateProfile, tool, rows_path: [], pin_inputs: true, projection_digest: sha(describeMoomooCorporateActions(tool)) }]));
export function isCorporateMcp(operation, spec) {
  return Object.hasOwn(corporateTools, operation) || Object.values(corporateTools).includes(spec.tool) || spec.profile === corporateProfile;
}
export function verifyCorporateMcp(operation, spec) {
  requireThat(Object.hasOwn(corporateMcpSpecs, operation) && sha(corporateMcpSpecs[operation]) === sha(spec), 'INVALID_MAPPING');
}
export function corporateMcpArguments(spec, inputs, allowed) {
  const { grant, ...parameters } = inputs;
  requireThat(allowed.name === spec.tool && allowed.inputs_digest === sha(parameters), 'SCOPE_DENIED');
  return buildMoomooCorporateActionsArguments(spec.tool, parameters);
}

const financialProfile = 'moomoo-financials-mcp/v1';
const financialTools = Object.freeze({
  'read.revenue-breakdown': 'quote_financials_revenue_breakdown',
  'read.earnings-price-history': 'quote_financials_earnings_price_history',
  'read.earnings-price-move': 'quote_financials_earnings_price_move'
});
export const financialMcpSpecs = Object.fromEntries(Object.entries(financialTools).map(([op, tool]) => [op,
  { profile: financialProfile, tool, rows_path: [], pin_inputs: true, projection_digest: sha(describeMoomooFinancials(tool)) }]));
export function isFinancialMcp(operation, spec) {
  return Object.hasOwn(financialTools, operation) || Object.values(financialTools).includes(spec.tool) || spec.profile === financialProfile;
}
export function verifyFinancialMcp(operation, spec) {
  requireThat(Object.hasOwn(financialMcpSpecs, operation) && sha(financialMcpSpecs[operation]) === sha(spec), 'INVALID_MAPPING');
}
export function financialMcpArguments(spec, inputs, allowed) {
  const { grant, ...parameters } = inputs;
  requireThat(allowed.name === spec.tool && allowed.inputs_digest === sha(parameters), 'SCOPE_DENIED');
  return buildMoomooFinancialsArguments(spec.tool, parameters);
}
function financialDecimalNames(shape, names = new Set()) {
  for (const name of shape.decimal_text ?? []) names.add(name);
  for (const child of Object.values(shape.nested ?? {})) financialDecimalNames(child, names);
  return names;
}
export function validateFinancialMcpSource(spec, source) {
  const names = financialDecimalNames(describeMoomooFinancials(spec.tool));
  const visit = value => {
    if (value === null || typeof value !== 'object') return;
    if (Array.isArray(value)) { value.forEach(visit); return; }
    for (const [key, item] of Object.entries(value)) {
      if (names.has(key) && typeof item === 'number')
        requireThat(!Number.isInteger(item) || Number.isSafeInteger(item), 'INVALID_PAGE');
      visit(item);
    }
  };
  visit(source);
}

const valuationProfile = 'moomoo-valuation-mcp/v1';
const valuationTools = Object.freeze({ 'read.plate-stocks': 'quote_valuation_plate_stock_list' });
export const valuationMcpSpecs = Object.fromEntries(Object.entries(valuationTools).map(([op, tool]) => [op,
  { profile: valuationProfile, tool, rows_path: [], pin_inputs: true, projection_digest: sha(describeMoomooValuation(tool)) }]));
export function isValuationMcp(operation, spec) {
  return Object.hasOwn(valuationTools, operation) || Object.values(valuationTools).includes(spec.tool) || spec.profile === valuationProfile;
}
export function verifyValuationMcp(operation, spec) {
  requireThat(Object.hasOwn(valuationMcpSpecs, operation) && sha(valuationMcpSpecs[operation]) === sha(spec), 'INVALID_MAPPING');
}
export function valuationMcpArguments(spec, inputs, allowed) {
  const { grant, ...parameters } = inputs;
  requireThat(allowed.name === spec.tool && allowed.inputs_digest === sha(parameters), 'SCOPE_DENIED');
  return buildMoomooValuationArguments(spec.tool, parameters);
}

const calendarProfile = 'moomoo-calendar-mcp/v1';
const calendarTools = Object.freeze({
  'read.economic-calendar-hot': 'quote_economic_calendar_hot',
  'read.economic-calendar-search': 'quote_economic_calendar_search',
});
export const calendarMcpSpecs = Object.fromEntries(Object.entries(calendarTools).map(([op, tool]) => [op,
  { profile: calendarProfile, tool, rows_path: [], pin_inputs: true, projection_digest: sha(describeMoomooCalendar(tool)) }]));
export function isCalendarMcp(operation, spec) {
  return Object.hasOwn(calendarTools, operation) || Object.values(calendarTools).includes(spec.tool) || spec.profile === calendarProfile;
}
export function verifyCalendarMcp(operation, spec) {
  requireThat(Object.hasOwn(calendarMcpSpecs, operation) && sha(calendarMcpSpecs[operation]) === sha(spec), 'INVALID_MAPPING');
}
export function calendarMcpArguments(spec, inputs, allowed) {
  const { grant, ...parameters } = inputs;
  requireThat(allowed.name === spec.tool && allowed.inputs_digest === sha(parameters), 'SCOPE_DENIED');
  return buildMoomooCalendarArguments(spec.tool, parameters);
}

const referenceMcpProfile = 'moomoo-reference-data-mcp/v1';
const referenceMcpTools = Object.freeze({ 'read.stock-basicinfo': referenceDataTools['read.stock-basicinfo'] });
export const referenceDataMcpSpecs = Object.fromEntries(Object.entries(referenceMcpTools).map(([op, tool]) => [op,
  { profile: referenceMcpProfile, tool, rows_path: [], pin_inputs: true, projection_digest: sha(describeMoomooReferenceData(tool)) }]));
export const referenceDataMcpMapping = { protocol: '2025-11-25', operations: referenceDataMcpSpecs };
export function isReferenceDataMcp(operation, spec) {
  return Object.hasOwn(referenceMcpTools, operation) || Object.values(referenceMcpTools).includes(spec.tool) || spec.profile === referenceMcpProfile;
}
export function verifyReferenceDataMcp(operation, spec) {
  requireThat(Object.hasOwn(referenceDataMcpSpecs, operation) && sha(referenceDataMcpSpecs[operation]) === sha(spec), 'INVALID_MAPPING');
}
export function referenceDataMcpArguments(spec, inputs, allowed) {
  const { grant, ...parameters } = inputs;
  requireThat(allowed.name === spec.tool && allowed.inputs_digest === sha(parameters), 'SCOPE_DENIED');
  return buildMoomooReferenceDataArguments(spec.tool, parameters);
}
export function validateReferenceMcpSource(spec, source) {
  const exact = new Set(describeMoomooReferenceData(spec.tool).decimal_text ?? []);
  const visit = value => {
    if (value === null || typeof value !== 'object') return;
    if (Array.isArray(value)) { value.forEach(visit); return; }
    for (const [key, item] of Object.entries(value)) {
      if (exact.has(key) && typeof item === 'number')
        requireThat(!Number.isInteger(item) || Number.isSafeInteger(item), 'INVALID_PAGE');
      visit(item);
    }
  };
  visit(source);
}

const searchDiscoveryMcpProfile = 'moomoo-search-discovery-mcp/v1';
const searchDiscoveryMcpTools = Object.freeze({
  'read.community-search': searchDiscoveryTools['read.community-search'],
});
export const searchDiscoveryMcpSpecs = Object.fromEntries(Object.entries(searchDiscoveryMcpTools).map(([op, tool]) => [op,
  { profile: searchDiscoveryMcpProfile, tool, rows_path: [], pin_inputs: true, projection_digest: sha(describeMoomooSearchDiscovery(tool)) }]));
export const searchDiscoveryMcpMapping = { protocol: '2025-11-25', operations: searchDiscoveryMcpSpecs };
export function isSearchDiscoveryMcp(operation, spec) {
  return Object.hasOwn(searchDiscoveryMcpTools, operation) || Object.values(searchDiscoveryMcpTools).includes(spec.tool) || spec.profile === searchDiscoveryMcpProfile;
}
export function verifySearchDiscoveryMcp(operation, spec) {
  requireThat(Object.hasOwn(searchDiscoveryMcpSpecs, operation) && sha(searchDiscoveryMcpSpecs[operation]) === sha(spec), 'INVALID_MAPPING');
}
export function searchDiscoveryMcpArguments(spec, inputs, allowed) {
  const { grant, ...parameters } = inputs;
  requireThat(allowed.name === spec.tool && allowed.inputs_digest === sha(parameters), 'SCOPE_DENIED');
  return buildMoomooSearchDiscoveryArguments(spec.tool, parameters);
}

export const marketRestMapping = { protocol: '1.0', operations: { ...researchMapping.operations, ...marketRestSpecs } };
export function isMarketRest(spec) {
  return spec?.profile === profile || spec?.tool && (Object.hasOwn(marketRestRoutes, spec.tool) || Object.hasOwn(referenceDataRoutes, spec.tool) || Object.hasOwn(searchDiscoveryRoutes, spec.tool));
}
export function verifyMarketRest(operation, spec, origin) {
  requireThat(Object.hasOwn(marketRestSpecs, operation) && sha(spec) === sha(marketRestSpecs[operation]) &&
    origin === 'https://webapi.moomoo.com/', 'INVALID_MAPPING');
}
export function marketRequest(spec, inputs, allowed) {
  const { grant, ...parameters } = inputs;
  requireThat(allowed.name === spec.tool && allowed.schema_digest === spec.schema_digest, 'SCHEMA_DRIFT');
  requireThat(allowed.inputs_digest === sha(parameters), 'SCOPE_DENIED');
  return Object.hasOwn(referenceDataRoutes, spec.tool)
    ? buildMoomooReferenceDataRequest(spec.tool, parameters)
    : Object.hasOwn(searchDiscoveryRoutes, spec.tool)
      ? buildMoomooSearchDiscoveryRequest(spec.tool, parameters)
      : buildMoomooMarketRequest(spec.tool, parameters);
}
export function marketPage(spec, parameters, wire) {
  if (Object.hasOwn(searchDiscoveryRoutes, spec.tool)) {
    const projected = projectMoomooSearchDiscoveryResponse(spec.tool, parameters, wire);
    return { rows: projected.rows, decimals: projected.rows.map(() => ({})) };
  }
  if (Object.hasOwn(referenceDataRoutes, spec.tool)) {
    const projected = projectMoomooReferenceDataResponse(spec.tool, parameters, wire);
    const rows = spec.tool === 'quote_historical_info'
      ? projected.rows.map(row => ({ ...row, symbol: parameters.symbol, date: parameters.date }))
      : projected.rows;
    return { rows, decimals: rows.map(() => ({})) };
  }
  const { rows, requested, pagination, metadata, summary } = projectMoomooMarketResponse(spec.tool, parameters, wire);
  // Bind the signed candle selectors to each visible bar also when opening the saved page offline.
  const page = { rows: requested ? rows.map(row => ({ ...row, ...requested })) : rows, decimals: rows.map(() => ({})) };
  if (metadata) page.metadata = metadata;
  if (summary) page.summary = summary;
  if (pagination && Object.hasOwn(pagination, 'completed')) page.pagination = [...Object.values(researchRestTools), ...Object.values(arkTools)].includes(spec.tool)
    ? { completed: pagination.completed, next_cursor: pagination.next_page_token ?? null,
      ...(Object.hasOwn(pagination, 'total') && { total: pagination.total }) }
    : pagination;
  else if (pagination) {
    page.pagination = { completed: !pagination.has_more, next_cursor: pagination.next_page_token ?? pagination.next_time?.toString() ?? null,
      ...(Object.hasOwn(pagination, 'next_page_token') && { next_page_token: pagination.next_page_token }), next_time: pagination.next_time,
      ...(Object.hasOwn(pagination, 'total') && { total: pagination.total }) };
  }
  return page;
}
