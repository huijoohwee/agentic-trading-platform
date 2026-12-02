import { securitiesTradeTopics, cryptoReportTopics } from 'agentic-gateway/connectors/moomoo-trade-event';
import { simulatorSpecs } from '../runtime/moomoo-simulator-read.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import catalog from 'agentic-gateway/connectors/moomoo-catalog.json' with { type: 'json' };
import { marketRestSpecs, ipoMcpSpecs, requiresMarketRest } from '../runtime/moomoo-market-rest.mjs';
import { researchMapping } from '../runtime/moomoo-research.mjs';
import { arkTools, indicatorTools, ipoMcpTools, ipoRestOnlyTools, marketSnapshotTools, referenceDataTools, researchRestTools, researchTools, rtDataTools, searchDiscoveryTools } from '../src/moomoo-research-tools.mjs';
import { providerCoverage, providerCoverageForCatalog, coverageSummary, mappedReads, routeInventory, COVERAGE_INDEX } from '../src/provider-coverage.mjs';

const statuses = ['mapped', 'candidate', 'paper-candidate', 'excluded'];
const transports = ['MCP', 'REST', 'MCP+REST', 'PUSH'];
const hex = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const operationId = value => typeof value === 'string' && /^[a-z][a-z0-9.-]{0,63}$/.test(value);

test('the coverage inventory is evidence-led: pinned source hashes, honest statuses and no live dispatch', () => {
  assert.ok(providerCoverage.length >= 20);
  assert.ok(hex(COVERAGE_INDEX.index_sha256));
  assert.equal(COVERAGE_INDEX.known_sources, COVERAGE_INDEX.imported_sources + COVERAGE_INDEX.incomplete_sources);
  const ids = new Set();
  for (const entry of providerCoverage) {
    assert.ok(!ids.has(entry.id), 'duplicate family ' + entry.id); ids.add(entry.id);
    assert.ok(statuses.includes(entry.status), entry.status);
    assert.ok(transports.includes(entry.transport), entry.transport);
    assert.ok(entry.operations.every(operationId));
    assert.ok(entry.mcp.every(name => /^[a-z][a-z0-9_]{0,63}$/.test(name)));
    for (const item of entry.sources) {
      assert.ok(hex(item.sha256), item.path);
      assert.ok(item.url.startsWith('https://open.moomoo.com/'));
      assert.ok(item.path.endsWith('.md'));
    }
    if (entry.status === 'excluded') {
      assert.deepEqual(entry.operations, [], 'excluded families map no read');
      assert.deepEqual(entry.mcp, [], 'excluded families bind no tool');
    }
  }
});

test('mapped reads cover the MCP market family and reviewed REST projections', () => {
  const summary = coverageSummary();
  assert.ok(summary.mapped_operations.includes('read.calendar'));
  assert.ok(summary.mapped_operations.includes('read.ticker'));
  assert.ok(summary.mapped_operations.includes('read.quote-stream'));
  assert.ok(summary.mapped_operations.includes('read.dividend-statistics'));
  assert.ok(summary.mapped_operations.includes('read.revenue-breakdown'));
  assert.ok(summary.mapped_operations.includes('read.financial-estimates'));
  assert.ok(summary.mapped_operations.includes('read.owner-plate'));
  assert.ok(summary.mapped_operations.includes('read.rt-data'));
  assert.ok(summary.mapped_operations.includes('read.market-snapshot'));
  assert.ok(summary.mapped_operations.includes('read.indicator-backtest'));
  assert.ok(summary.mapped_operations.includes('read.indicator-polarity'));
  assert.ok(summary.mapped_operations.includes('read.earnings-card'));
  assert.ok(summary.mapped_operations.includes('read.jp-performance-progress'));
  assert.ok(summary.mapped_operations.includes('read.jp-performance-revised'));
  assert.ok(summary.mapped_operations.includes('read.earnings-price-history'));
  assert.ok(summary.mapped_operations.includes('read.earnings-price-move'));
  assert.ok(summary.mapped_operations.includes('read.plate-stocks'));
  assert.ok(summary.mapped_operations.includes('read.economic-calendar-hot'));
  assert.ok(summary.mapped_operations.includes('read.economic-calendar-search'));
  assert.ok(summary.mapped_operations.includes('read.community-search'));
  assert.ok(summary.mapped_operations.includes('read.search-hot-stocks'));
  assert.ok(summary.mapped_operations.includes('read.search-hot-topics'));
  assert.deepEqual(summary.rest_only_mapped, ['calendar', 'indicators', 'financial-estimates', 'earnings-card', 'jp-performance',
    'dividend-statistics', 'influencer', 'etf', 'event-contract', 'crypto-market', 'stock-connect', 'chip-cbbc']);
  assert.equal(mappedReads(providerCoverage).length, 104);
  assert.ok(summary.excluded.includes('trading') && summary.excluded.includes('crypto-trading'));
  const calendar = providerCoverage.find(entry => entry.id === 'calendar');
  assert.equal(calendar.transport, 'REST');
  assert.deepEqual(calendar.mcp, [], 'the earnings calendar has no MCP tool');
  assert.equal(calendar.sources[0].sha256, '36da3343d16f677f29c49f8194f6c645b5ce273bda0ccc2a1c442c8f29bf4bc2');
  assert.equal(summary.families, providerCoverage.length);
  assert.equal(Object.values(summary.by_status).reduce((a, b) => a + b, 0), providerCoverage.length);
  const analyst = providerCoverage.find(entry => entry.id === 'news-research');
  assert.deepEqual(Object.keys(researchRestTools).filter(operation => !analyst.operations.includes(operation)), []);
  assert.equal(Object.keys(researchRestTools).length, 13);
  for (const operation of Object.keys(researchRestTools)) assert(summary.mapped_operations.includes(operation));
});

test('the outstanding-query register maps owner plate, rt-data and market snapshot over REST and MCP and reconciles candidate totals', () => {
  const csv = readFileSync(new URL('../qualification/moomoo/outstanding-market-queries.csv', import.meta.url), 'utf8').trim();
  const rows = csv.split(/\r?\n/).slice(1).map(line => Array.from(line.matchAll(/"((?:[^"]|"")*)"/g), match => match[1].replaceAll('""', '"')));
  assert.equal(rows.length, 238);
  assert.ok(rows.every(row => row.length === 17));
  assert.equal(rows.filter(row => row[2] === 'mapped').length, 93);
  assert.equal(rows.filter(row => row[2] === 'mapped' && row[0] === 'REST').length, 67);
  const candidates = rows.filter(row => row[2] === 'candidate');
  assert.equal(candidates.length, 145);
  assert.equal(candidates.filter(row => row[0] === 'REST').length, 119);
  assert.equal(candidates.filter(row => row[0] === 'MCP').length, 26);
  const ownerRest = rows.find(row => row[0] === 'REST' && row[1] === 'GET /api/v1.0/quote/{symbol}/owner-plate');
  assert.deepEqual([ownerRest[2], ownerRest[6], ownerRest[7], ownerRest[8]],
    ['mapped', 'quote_owner_plate', 'Signed local market REST fixture', 'quote:read']);
  assert.match(ownerRest[11], /optional simplified and traditional Chinese translations/);
  const ownerMcp = rows.find(row => row[0] === 'MCP' && row[1] === 'quote_owner_plate');
  assert.deepEqual([ownerMcp[2], ownerMcp[5], ownerMcp[6], ownerMcp[7], ownerMcp[8], ownerMcp[16]],
    ['mapped', 'mapped', 'quote_owner_plate', 'Signed local owner-plate MCP fixture', 'quote:read',
      '6c301b2baa82e5d0e971e1b15e8389de33ea1c3e']);
  assert.match(ownerMcp[11], /optional simplified and traditional Chinese translations/);
  const rtRest = rows.find(row => row[0] === 'REST' && row[1] === 'GET /api/v1.0/quote/{symbol}/rt-data');
  assert.deepEqual([rtRest[2], rtRest[5], rtRest[6], rtRest[7], rtRest[8]],
    ['mapped', 'mapped', 'quote_rt_data', 'Signed local market REST fixture', 'quote:read']);
  const rtMcp = rows.find(row => row[0] === 'MCP' && row[1] === 'quote_rt_data');
  assert.deepEqual([rtMcp[2], rtMcp[5], rtMcp[6], rtMcp[7], rtMcp[8]],
    ['mapped', 'mapped', 'quote_rt_data', 'Signed local rt-data MCP fixture', 'quote:read']);
  assert.equal(rtMcp[11], rtRest[11]);
  assert.match(rtRest[11], /exact OHLC and turnover decimal text/);
  assert.match(rtRest[11], /raw integer volume, volume precision and exact scaled volume/);
  assert.match(rtRest[11], /24 unique sections, 5000 points per section and 12000 total points/);
  assert.match(rtRest[11], /empty sections and results preserved/);
  const snapshotRest = rows.find(row => row[0] === 'REST' && row[1] === 'POST /api/v1.0/quote/snapshot');
  assert.deepEqual([snapshotRest[2], snapshotRest[5], snapshotRest[6], snapshotRest[7], snapshotRest[8]],
    ['mapped', 'mapped', 'quote_market_snapshot', 'Signed local market REST fixture', 'quote:read']);
  const snapshotMcp = rows.find(row => row[0] === 'MCP' && row[1] === 'quote_market_snapshot');
  assert.deepEqual([snapshotMcp[2], snapshotMcp[5], snapshotMcp[6], snapshotMcp[7], snapshotMcp[8]],
    ['mapped', 'mapped', 'quote_market_snapshot', 'Signed local market-snapshot MCP fixture', 'quote:read']);
  assert.equal(snapshotMcp[11], snapshotRest[11]);
  assert.match(snapshotRest[11], /1–400 unique requested symbols/);
  assert.match(snapshotRest[11], /exact decimal and integer text/);
  assert.match(snapshotRest[11], /nested futures and event-contract objects/);
  assert.match(snapshotRest[11], /empty and partial valid results preserved/);
  assert.match(snapshotMcp[9], /public MCP directory advertises the exact tool/);
  assert.match(snapshotMcp[9], /connected hosted descriptor, rights and quota qualification remain out of scope/);
  for (const tool of Object.values(ipoMcpTools)) {
    const rest = rows.find(row => row[0] === 'REST' && row[6] === tool && row[1].startsWith('GET /api/v1.0/quote/ipo-list/'));
    const mcp = rows.find(row => row[0] === 'MCP' && row[1] === tool);
    assert.deepEqual([mcp[2], mcp[5], mcp[6], mcp[7], mcp[8]],
      ['mapped', 'mapped', tool, 'Signed local regional IPO MCP fixture', 'quote:read']);
    assert.equal(mcp[11], rest[11]);
    assert.equal(mcp[16], '068a6083cb92f4ad94fb192020028be54df352fc');
  }
  for (const [slug, units] of [
    ['indicator-backtest', /effective polarity and period; nonnegative occurrence counts/],
    ['indicator-polarity', /at most 15 unique indicator items and at most 600 exact decimal values/],
  ]) {
    const mapped = rows.find(row => row[0] === 'REST' && row[1] === 'GET /api/v1.0/quote/{symbol}/' + slug);
    assert.deepEqual([mapped[2], mapped[6], mapped[7], mapped[8], mapped[16]],
      ['mapped', '', 'Signed local market REST fixture', 'quote:read', '6c301b2baa82e5d0e971e1b15e8389de33ea1c3e']);
    assert.match(mapped[11], units);
  }
  for (const [transport, label, tool, evidence, units] of [
    ['REST', 'GET /api/v1.0/quote/search-quote', '', 'Signed local market REST fixture', /prefixed code.*exact stock ID/],
    ['REST', 'POST /api/v1.0/quote/stock-basicinfo', 'quote_stock_basicinfo', 'Signed local market REST fixture', /partial valid results/],
    ['REST', 'GET /api/v1.0/quote/{symbol}/historical-info', '', 'Signed local market REST fixture', /empty result valid/],
    ['MCP', 'quote_stock_basicinfo', 'quote_stock_basicinfo', 'Signed local stock-basicinfo MCP fixture', /partial valid results/],
  ]) {
    const mapped = rows.find(row => row[0] === transport && row[1] === label);
    assert.deepEqual([mapped[2], mapped[6], mapped[7], mapped[8]], ['mapped', tool, evidence, 'quote:read']);
    assert.match(mapped[11], units);
  }
  assert.equal(rows.find(row => row[0] === 'REST' && row[1] === 'POST /api/v1.0/quote/stock-basicinfo')[5], 'mapped');
  assert.equal(rows.find(row => row[0] === 'MCP' && row[1] === 'quote_stock_basicinfo')[5], 'mapped');
  for (const [transport, label, tool, evidence, units] of [
    ['REST', 'GET /api/v1.0/quote/community-search', 'quote_community_search', 'Signed local market REST fixture', /Unix-millisecond publication clock/],
    ['MCP', 'quote_community_search', 'quote_community_search', 'Signed local community-search MCP fixture', /Unix-millisecond publication clock/],
    ['REST', 'GET /api/v1.0/quote/search-hot-stocks', '', 'Signed local market REST fixture', /no inferred selector-to-prefix mapping/],
    ['REST', 'GET /api/v1.0/quote/search-hot-topics', '', 'Signed local market REST fixture', /exact heat-value text/],
  ]) {
    const mapped = rows.find(row => row[0] === transport && row[1] === label);
    assert.deepEqual([mapped[2], mapped[6], mapped[7], mapped[8]], ['mapped', tool, evidence, 'quote:read']);
    assert.match(mapped[11], units);
  }
  for (const [transport, label, tool, evidence] of [
    ['REST', 'GET /api/v1.0/quote/valuation/plate-stocks', 'quote_valuation_plate_stock_list', 'Signed local market REST fixture'],
    ['MCP', 'quote_valuation_plate_stock_list', 'quote_valuation_plate_stock_list', 'Signed local plate-stocks MCP fixture'],
    ['REST', 'GET /api/v1.0/quote/economic-calendar/hot', 'quote_economic_calendar_hot', 'Signed local market REST fixture'],
    ['MCP', 'quote_economic_calendar_hot', 'quote_economic_calendar_hot', 'Signed local economic-calendar-hot MCP fixture'],
    ['REST', 'GET /api/v1.0/quote/economic-calendar/search', 'quote_economic_calendar_search', 'Signed local market REST fixture'],
    ['MCP', 'quote_economic_calendar_search', 'quote_economic_calendar_search', 'Signed local economic-calendar-search MCP fixture'],
  ]) {
    const mapped = rows.find(row => row[0] === transport && row[1] === label);
    assert.deepEqual([mapped[2], mapped[5], mapped[6], mapped[7], mapped[8]], ['mapped', 'mapped', tool, evidence, 'quote:read']);
  }
  const estimate = rows.find(row => row[1] === 'GET /api/v1.0/quote/{symbol}/financials/estimate');
  assert.deepEqual([estimate[2], estimate[6], estimate[7], estimate[8], estimate[16]],
    ['mapped', 'quote_financials_estimate', 'Signed local market REST fixture', 'quote:read', '90886725aa58265d4f9f34d285670d6b642e0c2b']);
  for (const [slug, tool] of [
    ['earnings-card', 'quote_financials_earnings_card'],
    ['jp-performance-progress', 'quote_financials_jp_performance_progress'],
    ['jp-performance-revised', 'quote_financials_jp_performance_revised'],
  ]) {
    const mapped = rows.find(row => row[1] === 'GET /api/v1.0/quote/{symbol}/financials/' + slug);
    assert.deepEqual([mapped[2], mapped[6], mapped[7], mapped[8], mapped[16]],
      ['mapped', tool, 'Signed local market REST fixture', 'quote:read', 'c500b967a49a346f85efce93d8a669194215a0c7']);
  }
});

test('ARK coverage is derived from the pinned Gateway catalog and descriptors', () => {
  const entries = providerCoverageForCatalog(catalog), summary = coverageSummary(entries);
  const family = entries.find(entry => entry.id === 'ark-market-research');
  assert.equal(Object.keys(arkTools).length, 9);
  assert.deepEqual(family.operations, Object.keys(arkTools));
  assert.equal(family.sources.length, 9);
  assert.equal(family.transport, 'REST');
  assert.equal(family.status, 'mapped');
  for (const source of family.sources) {
    const doc = catalog.sources.find(item => item.file === source.path);
    assert.equal(doc?.sha256, source.sha256, source.path);
  }
  for (const [operation, tool] of Object.entries(arkTools)) {
    const spec = marketRestSpecs[operation], route = routeInventory(catalog).find(row => row.label === spec.method + ' ' + spec.path);
    assert.equal(route.status, 'mapped', operation);
    assert.equal(route.scope, 'quote:read');
    assert.equal(route.evidence, 'Signed local market REST fixture');
    assert.match(route.units, /Documented fields:/);
    assert(summary.mapped_operations.includes(operation));
  }
  assert.equal(summary.families, providerCoverage.length + 1);
  assert(summary.rest_only_mapped.includes('ark-market-research'));
});

test('pinned route inventory reconciles aliases, transport-specific evidence and known gaps', () => {
  const rows = routeInventory(catalog);
  const on = transport => rows.filter(row => row.transport === transport);
  assert.deepEqual(['REST', 'MCP', 'Push'].map(key => on(key).length), [258, 107, 24]);
  assert.equal(catalog.sources.length, 305);
  assert.equal(catalog.sources.filter(source => hex(source.sha256)).length, 196);
  assert.equal(catalog.sources.filter(source => hex(source.reference?.sha256)).length, 109);
  const options = on('REST').find(row => row.label.endsWith('/option-event'));
  assert.equal(options.status, 'mapped');
  assert.ok(options.sources.some(source => source.url.endsWith('/derivatives/option-event.md')));
  const statement = on('REST').find(row => row.label.endsWith('/financials/statements'));
  assert.equal(statement.status, 'mapped');
  assert.ok(statement.sources.some(source => source.tool === 'quote_financials_statements'));
  assert.ok(statement.sources.some(source => source.url.endsWith('/financials/statements.md')));
  const futures = on('REST').filter(row => row.label.includes('/future/'));
  assert.equal(futures.filter(row => row.status === 'mapped').length, 3);
  assert.ok(futures.filter(row => row.status === 'mapped').every(row => row.sources.some(source => source.url.endsWith('.md'))));
  assert.deepEqual(on('MCP').map(row => row.label).sort(), catalog.tools.map(tool => tool.name).sort());
  assert.deepEqual(on('Push').filter(row => row.status === 'offline replay').map(row => row.label.split('/').at(-1)).sort(),
    ['BROKER_QUEUE', 'KLINE', 'MARKET_STATE', 'ORDER_BOOK', 'QUOTE', 'TICKER', ...securitiesTradeTopics, ...cryptoReportTopics.map(String)].sort());
  assert.equal(on('Push').filter(row => row.status === 'candidate').length, 0);
  assert.deepEqual(on('Push').filter(row => row.evidence.includes('WebSocket')).map(row => row.label.split('/').at(-1)).sort(),
    ['KLINE', 'ORDER_BOOK', 'QUOTE', 'TICKER']);
  for (const [transport, label] of [['REST', 'POST /api/v1.0/quote/stock-screen'], ['MCP', 'quote_stock_screen']]) {
    const screen = on(transport).find(row => row.label === label);
    assert.deepEqual([screen.status, screen.scope, screen.evidence], ['mapped', 'quote:read', 'Signed local stock-screen fixture']);
    assert.match(screen.units, /Exact raw integer/);
  }
  const mappedPaths = on('REST').filter(row => row.status === 'mapped').map(row => row.label).sort();
  const researchPaths = Object.values({ ...researchMapping.operations, ...marketRestSpecs, ...simulatorSpecs }).map(spec => spec.method + ' ' + spec.path);
  assert.deepEqual(mappedPaths, ['GET /api/v1.0/quote/earnings-calendar', ...researchPaths].sort());
  for (const [operation, spec] of Object.entries(marketRestSpecs)) {
    if (!Object.hasOwn(researchRestTools, operation)) continue;
    const route = on('REST').find(row => row.label === spec.method + ' ' + spec.path);
    assert.equal(route.status, 'mapped', operation);
    assert.match(route.units, /Documented fields:/, operation);
    assert.equal(route.evidence, 'Signed local market REST fixture', operation);
  }
  assert.equal(on('MCP').filter(row => row.status === 'mapped').length, 50);
  assert.equal(on('REST').filter(row => row.status === 'mapped').length, 111);
  for (const [transport, label] of [['REST', 'GET /api/v1.0/quote/{symbol}/research/analyst-consensus'], ['MCP', 'quote_research_analyst_consensus']]) {
    const consensus = on(transport).find(row => row.label === label);
    assert.equal(consensus.status, 'mapped', transport);
    assert.equal(consensus.scope, 'quote:read', transport);
    assert.match(consensus.units, /seconds-level update clock/, transport);
  }
  assert.equal(on('MCP').find(row => row.label === 'quote_research_analyst_consensus').evidence, 'Signed local analyst-consensus MCP fixture');
  assert.equal(on('REST').find(row => row.label === 'GET /api/v1.0/quote/{symbol}/research/analyst-consensus').evidence, 'Signed local market REST fixture');
  for (const [transport, label] of [['REST', 'GET /api/v1.0/quote/{symbol}/corporate-actions/splits'], ['MCP', 'quote_corporate_actions_stock_splits']]) {
    const splits = on(transport).find(row => row.label === label);
    assert.equal(splits.status, 'mapped', transport);
    assert.equal(splits.scope, 'quote:read', transport);
    assert.match(splits.units, /post-effect share decimals/, transport);
  }
  assert.equal(on('MCP').find(row => row.label === 'quote_corporate_actions_stock_splits').evidence, 'Signed local stock-splits MCP fixture');
  assert.equal(on('REST').find(row => row.label === 'GET /api/v1.0/quote/{symbol}/corporate-actions/splits').evidence, 'Signed local market REST fixture');
  const buybackFamily = providerCoverage.find(entry => entry.id === 'stock-buybacks');
  assert.deepEqual([buybackFamily.status, buybackFamily.transport, [...buybackFamily.operations], [...buybackFamily.mcp]],
    ['mapped', 'MCP+REST', ['read.stock-buybacks'], ['quote_corporate_actions_buybacks']]);
  assert.equal(buybackFamily.sources[0].path, 'api/quote/corporate-actions/buybacks.md');
  const dividendFamily = providerCoverage.find(entry => entry.id === 'dividend-statistics');
  assert.deepEqual([dividendFamily.status, dividendFamily.transport, [...dividendFamily.operations], [...dividendFamily.mcp]],
    ['mapped', 'REST', ['read.dividend-statistics'], []]);
  assert.equal(dividendFamily.sources[0].path, 'api/quote/corporate-actions/quote-corporate-actions-dividend-statistics.md');
  assert.equal(dividendFamily.sources[0].sha256, '78162ac884ef9ca1f0323205e1a79c66546eec641fc753652803534b257320e9');
  const estimateFamily = providerCoverage.find(entry => entry.id === 'financial-estimates');
  assert.deepEqual([estimateFamily.status, estimateFamily.transport, [...estimateFamily.operations], [...estimateFamily.mcp]],
    ['mapped', 'REST', ['read.financial-estimates'], []]);
  assert.equal(estimateFamily.sources[0].path, 'api/quote/financials/quote-financials-estimate.md');
  assert.equal(estimateFamily.sources[0].sha256, '7bec9dd5ab9bf0d3b81ff0b59e822c1ca087d406424cdde6f5b9db6d4cfd7dac');
  const estimateRoute = on('REST').find(row => row.label === 'GET /api/v1.0/quote/{symbol}/financials/estimate');
  assert.deepEqual([estimateRoute.status, estimateRoute.scope, estimateRoute.evidence],
    ['mapped', 'quote:read', 'Signed local market REST fixture']);
  assert.match(estimateRoute.units, /historical and future analyst estimates/);
  assert.match(estimateRoute.units, /exact actual and consensus decimal text/);
  assert.equal(on('MCP').find(row => row.label === 'quote_financials_estimate'), undefined);
  const ownerPlateFamily = providerCoverage.find(entry => entry.id === 'owner-plate');
  assert.deepEqual([ownerPlateFamily.status, ownerPlateFamily.transport, [...ownerPlateFamily.operations], [...ownerPlateFamily.mcp]],
    ['mapped', 'MCP+REST', ['read.owner-plate'], ['quote_owner_plate']]);
  assert.equal(ownerPlateFamily.sources[0].sha256, '2267d66f352c5d4d709e38079e26bafda91d7ed930b038a329ae3250e5554493');
  const ownerPlateRoute = on('REST').find(row => row.label === 'GET /api/v1.0/quote/{symbol}/owner-plate');
  assert.deepEqual([ownerPlateRoute.status, ownerPlateRoute.scope, ownerPlateRoute.evidence],
    ['mapped', 'quote:read', 'Signed local market REST fixture']);
  assert.match(ownerPlateRoute.units, /optional simplified and traditional Chinese translations/);
  const ownerPlateMcpRoute = on('MCP').find(row => row.label === 'quote_owner_plate');
  assert.deepEqual([ownerPlateMcpRoute.status, ownerPlateMcpRoute.scope, ownerPlateMcpRoute.evidence],
    ['mapped', 'quote:read', 'Signed local owner-plate MCP fixture']);
  assert.equal(ownerPlateMcpRoute.units, ownerPlateRoute.units);
  const rtDataFamily = providerCoverage.find(entry => entry.id === 'rt-data');
  assert.deepEqual([rtDataFamily.status, rtDataFamily.transport, [...rtDataFamily.operations], [...rtDataFamily.mcp]],
    ['mapped', 'MCP+REST', Object.keys(rtDataTools), ['quote_rt_data']]);
  assert.equal(rtDataFamily.sources[0].path, 'api/quote/realtime/rt-data.md');
  assert.equal(rtDataFamily.sources[0].sha256, '95670d102013cb72b562ec663159273b43c125a8abaaadb242031a3af0df4450');
  for (const [transport, label, evidence] of [
    ['REST', 'GET /api/v1.0/quote/{symbol}/rt-data', 'Signed local market REST fixture'],
    ['MCP', 'quote_rt_data', 'Signed local rt-data MCP fixture'],
  ]) {
    const route = on(transport).find(row => row.label === label);
    assert.deepEqual([route.status, route.scope, route.evidence], ['mapped', 'quote:read', evidence]);
    assert.match(route.units, /millisecond point clocks/);
    assert.match(route.units, /volume precision and exact scaled volume/);
    assert.match(route.units, /empty sections and results preserved/);
  }
  assert.equal(on('MCP').find(row => row.label === 'quote_rt_data').units,
    on('REST').find(row => row.label === 'GET /api/v1.0/quote/{symbol}/rt-data').units);
  const snapshotFamily = providerCoverage.find(entry => entry.id === 'market-snapshot');
  assert.deepEqual([snapshotFamily.status, snapshotFamily.transport, [...snapshotFamily.operations], [...snapshotFamily.mcp]],
    ['mapped', 'MCP+REST', Object.keys(marketSnapshotTools), ['quote_market_snapshot']]);
  assert.equal(snapshotFamily.sources[0].path, 'api/quote/realtime/market-snapshot.md');
  assert.equal(snapshotFamily.sources[0].sha256, '902797f95ecd248bcf37db1d29e08bf6672dfb86aa1ee4274c6af1a9fd66a19a');
  for (const [transport, label, evidence] of [
    ['REST', 'POST /api/v1.0/quote/snapshot', 'Signed local market REST fixture'],
    ['MCP', 'quote_market_snapshot', 'Signed local market-snapshot MCP fixture'],
  ]) {
    const route = on(transport).find(row => row.label === label);
    assert.deepEqual([route.status, route.scope, route.evidence], ['mapped', 'quote:read', evidence]);
    assert.match(route.units, /1–400 unique requested symbols/);
    assert.match(route.units, /exact decimal and integer text/);
    assert.match(route.units, /nested futures and event-contract objects/);
    assert.match(route.units, /empty and partial valid results preserved/);
  }
  assert.equal(on('MCP').find(row => row.label === 'quote_market_snapshot').units,
    on('REST').find(row => row.label === 'POST /api/v1.0/quote/snapshot').units);
  const ipoFamily = providerCoverage.find(entry => entry.id === 'ipo');
  assert.deepEqual([ipoFamily.status, ipoFamily.transport, [...ipoFamily.mcp]],
    ['mapped', 'MCP+REST', [...Object.values(ipoMcpTools), 'quote_ipo_list_hk']]);
  assert.deepEqual(Object.keys(ipoMcpSpecs), Object.keys(ipoMcpTools));
  assert.deepEqual(Object.keys(ipoRestOnlyTools), ['read.ipo-jp']);
  for (const [operation, tool] of Object.entries(ipoMcpTools)) {
    const spec = ipoMcpSpecs[operation], restSpec = marketRestSpecs[operation];
    assert.equal(spec.tool, tool);
    assert.equal(requiresMarketRest(operation, tool), false);
    assert.equal(requiresMarketRest('read.ipo-jp', 'rest_ipo_list_jp'), true);
    const rest = on('REST').find(row => row.label === restSpec.method + ' ' + restSpec.path);
    const mcp = on('MCP').find(row => row.label === tool);
    assert.deepEqual([rest.status, rest.scope, rest.evidence], ['mapped', 'quote:read', 'Signed local market REST fixture']);
    assert.deepEqual([mcp.status, mcp.scope, mcp.evidence], ['mapped', 'quote:read', 'Signed local regional IPO MCP fixture']);
    assert.equal(mcp.units, rest.units);
  }
  assert.equal(on('MCP').find(row => row.label === 'rest_ipo_list_jp'), undefined);
  const jpRest = on('REST').find(row => row.label === 'GET /api/v1.0/quote/ipo-list/jp');
  assert.deepEqual([jpRest.status, jpRest.scope, jpRest.evidence], ['mapped', 'quote:read', 'Signed local market REST fixture']);
  const indicatorFamily = providerCoverage.find(entry => entry.id === 'indicators');
  assert.deepEqual([indicatorFamily.status, indicatorFamily.transport, [...indicatorFamily.operations], [...indicatorFamily.mcp]],
    ['mapped', 'REST', Object.keys(indicatorTools), []]);
  assert.deepEqual(indicatorFamily.sources.map(source => source.sha256), [
    '25bbaab6dd614705bcd30c00738c4849b1f6ef01463754b8e700810dd1118cbf',
    '4fd3a689bbbb4d86b9a45804b4c8c8dca65bd99b2f26446d93ab84c67fb25187']);
  for (const [slug, units] of [
    ['indicator-backtest', /effective polarity and period; nonnegative occurrence counts/],
    ['indicator-polarity', /at most 15 unique indicator items and at most 600 exact decimal values/],
  ]) {
    const route = on('REST').find(row => row.label === 'GET /api/v1.0/quote/{symbol}/' + slug);
    assert.deepEqual([route.status, route.scope, route.evidence], ['mapped', 'quote:read', 'Signed local market REST fixture']);
    assert.match(route.units, units);
    assert.equal(on('MCP').find(row => row.label === 'quote_' + slug.replaceAll('-', '_')), undefined);
  }
  const referenceFamily = providerCoverage.find(entry => entry.id === 'reference-data');
  assert.deepEqual([referenceFamily.status, referenceFamily.transport, [...referenceFamily.operations], [...referenceFamily.mcp]],
    ['mapped', 'MCP+REST', Object.keys(referenceDataTools), ['quote_stock_basicinfo']]);
  assert.deepEqual(referenceFamily.sources.map(source => source.sha256), [
    '3b3e37a3ba00f1dee041628b8c21ce454e4a4942891596c38d72a3bc325e0efe',
    'ec6ccf323a4e60d87d7dbb210426bc33e63f57b2fc7174bec8b2e4986d3ee52e',
    '07376f3239b75d969cb7c37aea9f5bcd83a09616c59cf48f909eb4890d7ca2b3']);
  for (const [transport, label, evidence, units] of [
    ['REST', 'GET /api/v1.0/quote/search-quote', 'Signed local market REST fixture', /optional exact stock identifier/],
    ['REST', 'POST /api/v1.0/quote/stock-basicinfo', 'Signed local market REST fixture', /nullable contract size/],
    ['REST', 'GET /api/v1.0/quote/{symbol}/historical-info', 'Signed local market REST fixture', /optional listing and delisting clocks/],
    ['MCP', 'quote_stock_basicinfo', 'Signed local stock-basicinfo MCP fixture', /nullable contract size/],
  ]) {
    const route = on(transport).find(row => row.label === label);
    assert.deepEqual([route.status, route.scope, route.evidence], ['mapped', 'quote:read', evidence], transport + ' ' + label);
    assert.match(route.units, units, transport + ' ' + label);
  }
  assert.equal(on('MCP').find(row => row.label === 'quote_search_quote'), undefined);
  assert.equal(on('MCP').find(row => row.label === 'quote_historical_info'), undefined);
  const searchDiscoveryFamily = providerCoverage.find(entry => entry.id === 'search-discovery');
  assert.deepEqual([searchDiscoveryFamily.status, searchDiscoveryFamily.transport, [...searchDiscoveryFamily.operations], [...searchDiscoveryFamily.mcp]],
    ['mapped', 'MCP+REST', Object.keys(searchDiscoveryTools), ['quote_community_search']]);
  assert.deepEqual(searchDiscoveryFamily.sources.map(source => source.sha256), [
    'f433ca7ef88065c50eddba311a32e3247285fb7c25bf72c9d593d6e377c84ac0',
    '1dc8f3facf610ce8beee7374f2259aa6e1f932ccb3916cfe2498a9d3d9ff5c2d',
    'de5f87fb8c55b947bdfedca97e1cf33aac4e05f88bff735a80a312a49b335e31']);
  for (const [transport, label, evidence, units] of [
    ['REST', 'GET /api/v1.0/quote/community-search', 'Signed local market REST fixture', /Unix-millisecond publication clock/],
    ['REST', 'GET /api/v1.0/quote/search-hot-stocks', 'Signed local market REST fixture', /no inferred selector-to-prefix mapping/],
    ['REST', 'GET /api/v1.0/quote/search-hot-topics', 'Signed local market REST fixture', /exact heat-value text/],
    ['MCP', 'quote_community_search', 'Signed local community-search MCP fixture', /Unix-millisecond publication clock/],
  ]) {
    const route = on(transport).find(row => row.label === label);
    assert.deepEqual([route.status, route.scope, route.evidence], ['mapped', 'quote:read', evidence], transport + ' ' + label);
    assert.match(route.units, units, transport + ' ' + label);
  }
  assert.equal(on('MCP').find(row => row.label === 'quote_search_hot_stocks'), undefined);
  assert.equal(on('MCP').find(row => row.label === 'quote_search_hot_topics'), undefined);
  const earningsCardFamily = providerCoverage.find(entry => entry.id === 'earnings-card');
  assert.deepEqual([earningsCardFamily.status, earningsCardFamily.transport, [...earningsCardFamily.operations], [...earningsCardFamily.mcp]],
    ['mapped', 'REST', ['read.earnings-card'], []]);
  assert.equal(earningsCardFamily.sources[0].sha256, '93c226b3f46a9f97ac69add65948822494fa800d2cc732734549a4ca104e6289');
  const jpPerformanceFamily = providerCoverage.find(entry => entry.id === 'jp-performance');
  assert.deepEqual([jpPerformanceFamily.status, jpPerformanceFamily.transport, [...jpPerformanceFamily.operations], [...jpPerformanceFamily.mcp]],
    ['mapped', 'REST', ['read.jp-performance-progress', 'read.jp-performance-revised'], []]);
  assert.deepEqual(jpPerformanceFamily.sources.map(source => source.sha256), [
    '4bfb8519c701bc32cc785b5ffd18c6e5a80ecb08743ae83305b60a12d46676a2',
    'b1d2c311b56655f5e232aa32e5be2935cf7ab696f64165ec3811001826f3d3cd']);
  for (const [slug, units] of [
    ['earnings-card', /source amount strings, exact percentage tokens, bounded insights/],
    ['jp-performance-progress', /JP-only fiscal progress with source amount strings, exact performance and progress rates/],
    ['jp-performance-revised', /JP-only fiscal revisions with source amount strings/],
  ]) {
    const route = on('REST').find(row => row.label === 'GET /api/v1.0/quote/{symbol}/financials/' + slug);
    assert.deepEqual([route.status, route.scope, route.evidence], ['mapped', 'quote:read', 'Signed local market REST fixture']);
    assert.match(route.units, units);
    assert.equal(on('MCP').find(row => row.label === 'quote_financials_' + slug.replaceAll('-', '_')), undefined);
  }
  const dividendRoute = on('REST').find(row => row.label === 'GET /api/v1.0/quote/{symbol}/corporate-actions/dividend-statistics');
  assert.deepEqual([dividendRoute.status, dividendRoute.scope, dividendRoute.evidence],
    ['mapped', 'quote:read', 'Signed local market REST fixture']);
  assert.match(dividendRoute.units, /newest-first annual per-share amounts/);
  assert.equal(on('MCP').find(row => row.label === 'quote_corporate_actions_dividend_statistics'), undefined);
  assert.equal(coverageSummary(providerCoverageForCatalog(catalog)).families, 41);
  for (const [transport, label] of [['REST', 'GET /api/v1.0/quote/{symbol}/corporate-actions/buybacks'], ['MCP', 'quote_corporate_actions_buybacks']]) {
    const buybacks = on(transport).find(row => row.label === label);
    assert.equal(buybacks.status, 'mapped', transport);
    assert.equal(buybacks.scope, 'quote:read', transport);
    assert.match(buybacks.units, /integer quantities/, transport);
    assert.match(buybacks.units, /exact amount and price text/, transport);
    assert.match(buybacks.units, /millisecond clocks/, transport);
    assert.match(buybacks.units, /opaque next_key pagination/, transport);
  }
  assert.equal(on('MCP').find(row => row.label === 'quote_corporate_actions_buybacks').evidence, 'Signed local stock-buybacks MCP fixture');
  assert.equal(on('REST').find(row => row.label === 'GET /api/v1.0/quote/{symbol}/corporate-actions/buybacks').evidence, 'Signed local market REST fixture');
  const valuationFamily = providerCoverage.find(entry => entry.id === 'valuation');
  assert.deepEqual([valuationFamily.transport, valuationFamily.operations, valuationFamily.mcp],
    ['MCP+REST', ['read.valuation', 'read.plate-stocks'], ['quote_valuation_plate_stock_list', 'quote_valuation_detail']]);
  assert.ok(valuationFamily.sources.some(source => source.path === 'api/quote/valuation/plate-stocks.md' &&
    source.sha256 === '7d23506e89d78dee158c78f5dc5a3c4063f8acab08abdbffa8c6610dbac2301a'));
  const macroFamily = providerCoverage.find(entry => entry.id === 'macro');
  assert.deepEqual([macroFamily.transport, macroFamily.operations, macroFamily.mcp],
    ['MCP+REST', ['read.macro', 'read.economic-calendar', 'read.economic-calendar-hot', 'read.economic-calendar-search'],
      ['quote_economic_calendar_hot', 'quote_economic_calendar_search']]);
  for (const [transport, label, evidence, units] of [
    ['REST', 'GET /api/v1.0/quote/valuation/plate-stocks', 'Signed local market REST fixture', /exact valuation and market-cap decimal text/],
    ['MCP', 'quote_valuation_plate_stock_list', 'Signed local plate-stocks MCP fixture', /numeric next_key pagination/],
    ['REST', 'GET /api/v1.0/quote/economic-calendar/hot', 'Signed local market REST fixture', /UTC seconds/],
    ['MCP', 'quote_economic_calendar_hot', 'Signed local economic-calendar-hot MCP fixture', /opaque next_key pagination/],
    ['REST', 'GET /api/v1.0/quote/economic-calendar/search', 'Signed local market REST fixture', /Keyword and type-selected/],
    ['MCP', 'quote_economic_calendar_search', 'Signed local economic-calendar-search MCP fixture', /event identity/],
  ]) {
    const route = on(transport).find(row => row.label === label);
    assert.deepEqual([route.status, route.scope, route.evidence], ['mapped', 'quote:read', evidence], transport + ' ' + label);
    assert.match(route.units, units, transport + ' ' + label);
  }
  const financialsFamily = providerCoverage.find(entry => entry.id === 'financials');
  assert.ok(financialsFamily.operations.includes('read.revenue-breakdown'));
  assert.ok(financialsFamily.operations.includes('read.earnings-price-history'));
  assert.ok(financialsFamily.operations.includes('read.earnings-price-move'));
  assert.ok(financialsFamily.mcp.includes('quote_financials_revenue_breakdown'));
  assert.ok(financialsFamily.mcp.includes('quote_financials_earnings_price_history'));
  assert.ok(financialsFamily.mcp.includes('quote_financials_earnings_price_move'));
  assert.ok(financialsFamily.sources.some(source => source.path === 'api/quote/financials/revenue-breakdown.md' &&
    source.sha256 === '70b85163e82b61881cbdecc66ba54dd089982a744448cd22073286932634fd3e'));
  assert.ok(financialsFamily.sources.some(source => source.path === 'api/quote/financials/earnings-price-history.md' &&
    source.sha256 === 'e640dccd33641ea62cf28a446d5a0f28d2fba11ba5551238871ccf4cea001f83'));
  assert.ok(financialsFamily.sources.some(source => source.path === 'api/quote/financials/earnings-price-move.md' &&
    source.sha256 === 'df1d84e69871794da3717b4f8b8cb38d7313fdb04ad49f28b49160590a78a99d'));
  for (const [transport, label] of [['REST', 'GET /api/v1.0/quote/{symbol}/financials/revenue-breakdown'], ['MCP', 'quote_financials_revenue_breakdown']]) {
    const revenue = on(transport).find(row => row.label === label);
    assert.equal(revenue.status, 'mapped', transport);
    assert.equal(revenue.scope, 'quote:read', transport);
    assert.match(revenue.units, /exact decimal text/, transport);
    assert.match(revenue.units, /fiscal selectors/, transport);
  }
  assert.equal(on('MCP').find(row => row.label === 'quote_financials_revenue_breakdown').evidence, 'Signed local revenue-breakdown MCP fixture');
  assert.equal(on('REST').find(row => row.label === 'GET /api/v1.0/quote/{symbol}/financials/revenue-breakdown').evidence, 'Signed local market REST fixture');
  for (const [slug, name, units] of [
    ['earnings-price-history', 'earnings-price-history', /Thirty-row earnings price schedules.*exact decimal text/],
    ['earnings-price-move', 'earnings-price-move', /Earnings price movements grouped by disclosure.*exact prices and option metrics/],
  ]) {
    const tool = 'quote_financials_' + name.replaceAll('-', '_');
    for (const [transport, label, evidence] of [
      ['REST', 'GET /api/v1.0/quote/{symbol}/financials/' + slug, 'Signed local market REST fixture'],
      ['MCP', tool, 'Signed local ' + slug + ' MCP fixture'],
    ]) {
      const route = on(transport).find(row => row.label === label);
      assert.equal(route.status, 'mapped', transport + ' ' + label);
      assert.equal(route.scope, 'quote:read', transport + ' ' + label);
      assert.equal(route.evidence, evidence, transport + ' ' + label);
      assert.match(route.units, units, transport + ' ' + label);
    }
  }
  const dual = on('MCP').filter(row => row.evidence === 'Signed local MCP research fixture');
  assert.equal(dual.length, Object.keys(researchTools).length);
  for (const row of dual) {
    const rest = on('REST').find(entry => entry.sources.some(source => source.tool === row.label));
    assert.equal(rest.status, 'mapped');
    assert.equal(row.units, rest.units);
    assert.equal(row.scope, rest.scope);
  }
  assert.equal(on('REST').find(row => row.label.endsWith('/modify-user-security')).status, 'blocked');
  assert.equal(on('REST').find(row => row.label === 'POST /api/v1/crypto/accounts/{acc_id}/orders').status, 'excluded');
  for (const row of rows) assert.ok(row.sources.length && row.sources.every(source => hex(source.digest)));
  assert.throws(() => routeInventory({ ...catalog, index_sha256: 'changed' }), /COVERAGE_SOURCE_DRIFT/);
});

test('all nine simulator bindings distinguish six research reads from three independently approved paper effects', () => {
  const routes = routeInventory(catalog).filter(row => row.transport === 'REST' && row.label.includes('/sim-trade/'));
  const tools = routeInventory(catalog).filter(row => row.transport === 'MCP' && row.label.startsWith('sim_trade_'));
  assert.equal(tools.length, 8);
  const mapped = tools.filter(row => row.status === 'mapped');
  assert.deepEqual(mapped.map(row => row.label).sort(), Object.values(simulatorSpecs).map(spec => spec.tool).filter(tool => tool.startsWith('sim_trade_')).sort());
  assert(mapped.every(row => row.evidence === 'Signed local simulator MCP fixture' && row.scope === 'Simulator account read'));
  assert(tools.filter(row => row.status === 'paper candidate').every(row => row.scope === 'Independent paper approval and simulator grant'));
  assert.equal(routes.length, 9);
  const reads = routes.filter(row => row.label.startsWith('GET '));
  const effects = routes.filter(row => row.label.startsWith('POST '));
  assert.equal(reads.length, 6);
  assert.equal(effects.length, 3);
  assert.equal(new Set(routes.map(row => row.evidence)).size, 9);
  for (const row of routes) {
    assert.equal(row.status, Object.values(simulatorSpecs).some(spec => row.label === spec.method + ' ' + spec.path) ? 'mapped' : 'paper candidate');
    assert.notEqual(row.units, 'See source field definitions');
    assert(row.sources.some(source => new URL(source.url).pathname.startsWith('/api/sim-trade/')));
  }
  assert(reads.every(row => row.scope === 'Simulator account read'));
  assert(effects.every(row => row.scope === 'Independent paper approval and simulator grant'));
});

test('coverage separates operation IDs from distinct mapped reads and retains each published HTTP binding', () => {
  const market = providerCoverage.find(row => row.id === 'market-reads'), paper = providerCoverage.find(row => row.id === 'sim-trade');
  assert.equal(mappedReads([market, market]).length, 6);
  assert.deepEqual(paper.operations, ['practice.sim']); assert.deepEqual(mappedReads([paper]), []);
  assert(providerCoverage.every(row => row.sources.length));
  const rows = routeInventory(catalog);
  for (const tool of catalog.tools) assert(rows.find(r => r.transport === 'MCP' && r.label === tool.name).sources.some(s => s.http === tool.http));
  for (const doc of catalog.sources) {
    const source = doc.reference ?? doc;
    for (const path of source.routes ?? []) if (!path.startsWith('PUSH ')) {
      assert(rows.some(row => row.transport === 'REST' && row.sources.some(s => s.http === path && s.digest === source.sha256)), path);
    }
  }
  for (const entry of providerCoverage) for (const evidence of entry.sources) {
    const doc = catalog.sources.find(x => (x.reference ?? x).file === evidence.path);
    assert.equal((doc?.reference ?? doc)?.sha256, evidence.sha256, evidence.path);
  }
});

test('every declared reference route and public field has a reversible catalog identity', async () => {
  const { build } = await import('../scripts/build.mjs');
  const { pathToFileURL } = await import('node:url');
  const { destination } = await build();
  const { coverageRelations, httpFieldInventory, routeId } = await import(pathToFileURL(destination + '/owners/gateway/connectors/moomoo-coverage.mjs'));
  const { default: register } = await import('agentic-gateway/connectors/moomoo-fields.json', { with: { type: 'json' } });
  const routes = routeInventory(catalog), links = coverageRelations(catalog, routes);
  const owner = await import('agentic-gateway/connectors/moomoo-coverage');
  const native = owner.coverageRelations(catalog);
  for (const row of routes) {
    const key = routeId(row);
    assert.deepEqual(links.references.to(key), native.references.to(key));
    assert.deepEqual(links.tools.to(key), native.tools.to(key));
  }
  for (const doc of catalog.sources.filter(doc => doc.reference)) {
    for (const spelling of doc.reference.routes) {
      const edge = links.references.from(doc.path).find(item => item.label === spelling);
      const route = links.routesById.get(edge.target);
      assert(links.references.to(routeId(route)).includes(edge));
      assert(route.sources.some(s => s.digest === doc.reference.sha256 && s.url.endsWith('/' + doc.reference.file)));
    }
  }
  const fields = httpFieldInventory(register, catalog);
  assert.equal(fields.length, 1568);
  assert.equal(new Set(fields.map(row => row.key)).size, fields.length);
  for (const tool of register.tools) {
    const records = fields.filter(r => r.tool === tool.name);
    assert.deepEqual(new Set(links.tools.from(tool.name).map(edge => links.routesById.get(edge.target).transport)), new Set(['REST', 'MCP']));
    assert.deepEqual(records.filter(r => r.section === 'Path').map(r => r.label), tool.path);
    assert.deepEqual(records.filter(r => r.section === 'Response').map(r => r.label), tool.response);
    assert.deepEqual(records.filter(r => r.section === 'Pagination').map(r => r.label), tool.pagination ?? []);
  }
  const nested = fields.find(r => r.label.endsWith('leg_infos.leg_ratio_qty'));
  assert.equal(nested.type, 'string'); assert.equal(nested.requirement, 'Required');
  assert.equal(fields.find(r => r.tool === 'account_orders_detail' && r.section === 'Path' && r.label === 'acc_id').type, 'Unspecified');
  assert.throws(() => httpFieldInventory({ ...register, directory_sha256: 'other' }, catalog), /FIELD_REGISTER_DRIFT/);
});
