import { publicRoutes } from 'agentic-gateway/connectors/moomoo-coverage';
import { marketRestRoutes, describeMoomooArk, describeMoomooResearch } from 'agentic-gateway/connectors/moomoo-market-rest';
import { arkTools, indicatorTools, ipoMcpTools, ipoRegions, marketSnapshotTools, regionalIpoTools, rankingNames, rankingTools, referenceDataTools, researchRestTools, researchTools, rtDataTools, searchDiscoveryTools, sessionTools } from './moomoo-research-tools.mjs';
import { captureMapping } from './provider-capture.mjs';
// Evidence-led moomoo OpenAPI feature-family coverage. Each entry pins the imported documentation
// source (path + on-disk SHA-256), the listed MCP tool names (see each route for evidence), the proposed semantic read operations, the outbound transport and an honest status.
// This is brand-specific discovery metadata for the dashboard and Graph Integrations; it is NOT part
// of the brand-neutral gateway contract and grants no admission, dispatch or write authority.
// Statuses: mapped = semantic read implemented; candidate = doc imported, read proposed, not mapped;
// paper-candidate = simulated trading needing separate admission; excluded = live order dispatch.
export const COVERAGE_INDEX = Object.freeze({
  url: 'https://open.moomoo.com/',
  index_sha256: 'dda1b306fc514df55ff9cc168e417dd26da716d91b2193ce27cb0b645d29b164',
  known_sources: 305, imported_sources: 196, incomplete_sources: 109,
  retrieved_utc: '2026-11-23T00:51:00Z'
});
const source = (path, sha256) => Object.freeze({ path, sha256, url: 'https://open.moomoo.com/' + path.replace(/\.md$/, '') });
const family = (id, label, status, transport, operations, mcp, sources, note) =>
  Object.freeze({ id, label, status, transport, operations: Object.freeze(operations), mcp: Object.freeze([...new Set([...mcp, ...operations.map(op => researchTools[op]).filter(Boolean)])]), sources: Object.freeze(sources), note });

const securitiesEvents = new Set(['EVENT_NEW', 'EVENT_REPLACED', 'EVENT_CANCELED', 'EVENT_EXPIRED', 'EVENT_FILL', 'EVENT_NEW_REJECTED',
  'EVENT_REPLACE_REJECTED', 'EVENT_CANCEL_REJECTED', 'EVENT_FILL_CORRECT', 'EVENT_FILL_CANCEL', 'EVENT_WAIT_OPEN',
  'EVENT_PRICE_PROTECT', 'EVENT_TRIGGER_WAITING', 'EVENT_TRIGGER']);
const cryptoReports = new Set(['1', '3', '4', '5']);
const replayTopics = new Set(['QUOTE', 'ORDER_BOOK', 'TICKER', 'KLINE', 'BROKER_QUEUE', 'MARKET_STATE']);
const companyResearchOperations = Object.keys(researchTools).filter(operation => operation.startsWith('read.company-'));

export const providerCoverage = Object.freeze([
  family('market-reads', 'Realtime quotes, history, book and tape', 'mapped', 'MCP+REST',
    ['read.catalog', 'read.candles', 'read.ticker', 'read.depth', 'read.tape', 'read.candle-history'],
    ['quote_stock_quote', 'quote_rt_ticker', 'quote_cur_kline', 'quote_order_book', 'quote_history_kline'],
    [source('api/quote/kline/list.md', '2d0a1de5628c5165adbbfad1ca0ac649874408f106723e7ca16f0baad08271a7'),
     source('api/quote/basic-data/history-kline.md', 'd3437cdb21c9392ba50e2a9944aa6e69f10fac354ba13ee82b758960da098f59')],
    'Desktop MCP captures cover four live reads. Signed local REST and MCP fixtures preserve quote price tokens, venue books, trade IDs, current candles and dated historical pages with exact OHLC text and separate quota accounting.'),
  family('sessions', 'Market sessions and trading days', 'mapped', 'MCP+REST', Object.keys(sessionTools), Object.values(sessionTools),
    [source('api/quote/basic-data/market-state.md', '06663b21294864bab85b0592de52bb2fcbfc8380c29eed27c53532c1af30b645'),
     source('api/quote/basic-data/trading-days.md', 'ef0ab0b3d990498bc26880fe089833b590cc57cad7f4475c869cacb49b5dcce2')],
    'Signed local fixtures cover symbol sessions, crypto broker rows and market-local trading dates.'),
  family('rt-data', 'Realtime intraday rt-data', 'mapped', 'MCP+REST',
    Object.keys(rtDataTools), Object.values(rtDataTools),
    [source('api/quote/realtime/rt-data.md', '95670d102013cb72b562ec663159273b43c125a8abaaadb242031a3af0df4450')],
    'Signed local REST and MCP fixtures preserve current-day session sections, minute points, millisecond clocks, exact decimal text, raw integer volume, volume precision and exact scaled volume, including empty sections and empty results.'),
  family('market-snapshot', 'Market snapshot batch', 'mapped', 'MCP+REST',
    Object.keys(marketSnapshotTools), Object.values(marketSnapshotTools),
    [source('api/quote/realtime/market-snapshot.md',
      '902797f95ecd248bcf37db1d29e08bf6672dfb86aa1ee4274c6af1a9fd66a19a')],
    'The public directory advertises quote_market_snapshot; signed local REST and MCP fixtures cover 1–400 requested symbols, exact decimal and int64-style text, nested futures and event-contract data, legacy futures fields, and valid empty or partial results. Connected hosted MCP qualification is not claimed.'),
  family('reference-data', 'Instrument search and reference data', 'mapped', 'MCP+REST',
    Object.keys(referenceDataTools), ['quote_stock_basicinfo'],
    [source('api/quote/basic-data/search-quote.md', '3b3e37a3ba00f1dee041628b8c21ce454e4a4942891596c38d72a3bc325e0efe'),
     source('api/quote/basic-data/stock-basicinfo.md', 'ec6ccf323a4e60d87d7dbb210426bc33e63f57b2fc7174bec8b2e4986d3ee52e'),
     source('api/quote/basic-data/quote-historical-info.md', '07376f3239b75d969cb7c37aea9f5bcd83a09616c59cf48f909eb4890d7ca2b3')],
    'Signed local fixtures cover keyword search, bounded multi-symbol basic info and symbol/date historical lookup. Search and historical lookup are REST-only; stock basic info also has a reviewed MCP argument and projection binding.'),
  family('search-discovery', 'Community and trending search', 'mapped', 'MCP+REST',
    Object.keys(searchDiscoveryTools), ['quote_community_search'],
    [source('api/quote/basic-data/community-search.md', 'f433ca7ef88065c50eddba311a32e3247285fb7c25bf72c9d593d6e377c84ac0'),
     source('api/quote/basic-data/search-hot-stocks.md', '1dc8f3facf610ce8beee7374f2259aa6e1f932ccb3916cfe2498a9d3d9ff5c2d'),
     source('api/quote/basic-data/search-hot-topics.md', 'de5f87fb8c55b947bdfedca97e1cf33aac4e05f88bff735a80a312a49b335e31')],
    'Signed local fixtures cover community search over REST and MCP plus REST-only trending stocks and topics. Provider URLs remain display text, hot-topic heat remains exact text, mixed security types are preserved, and no selector-to-market-prefix mapping is inferred.'),
  family('calendar', 'Earnings calendar', 'mapped', 'REST',
    ['read.calendar'], [],
    [source('api/quote/calendar/earnings-calendar.md', '36da3343d16f677f29c49f8194f6c645b5ce273bda0ccc2a1c442c8f29bf4bc2')],
    'REST-only (no MCP tool). Market-local dates, Unix-microsecond publication time, session and null estimates preserved; ≤7-day inclusive window.'),
  family('capital-flow', 'Capital flow', 'mapped', 'MCP+REST',
    ['read.capital-flow', 'read.capital-distribution', 'read.capital-flow-history'],
    ['quote_capital_flow', 'quote_capital_distribution', 'quote_capital_flow_history'],
    [source('api/quote/capital-flow/capital-flow.md', 'a8c76263322142d6e38eb2e9618af70aec950ce6ebb66aa4bff62565405b0458'),
     source('api/quote/capital-flow/capital-distribution.md', '404d289619b6addf82daee3e770927a4a92e1c02e37f2b7caf34709a670e39ab'),
     source('api/quote/capital-flow/capital-flow-history.md', '86f133f76acee218bfce251c403f0dbbe9a27544d6f48df8d56fa69b208ad9d4')],
    'MCP and REST fixtures cover capital flow, inflow and outflow by trade size, and historical flow pages with millisecond cursors. The MCP history read advertises the registered period, window and count selectors and refuses the REST-only cursor.'),
  family('analyst-consensus', 'Analyst consensus', 'mapped', 'MCP+REST',
    ['read.analyst-consensus'], ['quote_research_analyst_consensus'],
    [source('api/quote/research/analyst-consensus.md', '2319c6d8b9fbf5c5cc51b5f0077767316cd1035b3b23eedb1af1a5f83ee43b35')],
    'MCP and REST fixtures cover the per-symbol analyst consensus: reported integer rating scale, rating ratios and target-price text, optional analyst count and a seconds-level update clock.'),
  family('rank', 'Stock screening and rankings', 'mapped', 'MCP+REST',
    ['read.rank', 'read.stock-screen', ...Object.keys(rankingTools)], ['quote_stock_screen'],
    [source('api/quote/screening/stock-screen.md', 'e19263aeea9615a0262950b57df146deffd945ec1fd5ba329057d316008b6f88'),
     source('api/quote/rank/rank-hot-list.md', 'c863d51e04fdd576a24be433ddaff86e931a7ebadcfaa734473c16784561baa7'),
     source('api/quote/rank/rank-earnings-beat.md', '4689cb06a31b34f6a020aaa32b977b8a9ed8f0ba6d2a2d4521703f1680f7f934')],
    'Signed local fixtures cover stock screening, the hot list and nine REST rankings. Ranking results retain provider order, exact values and continuation cursors.'),
  family('plate-industry', 'Sector directory', 'mapped', 'MCP+REST',
    ['read.plate'], ['quote_plate_list', 'quote_plate_stock'],
    [source('api/quote/industry/heatmap.md', 'a636ade5e00f7018f4cb7461b1bd82e607119f3714483eff68476bb8665a0297'),
     source('api/quote/industry/industrial-chain-list.md', 'b446c6175a9198f884c20864327a1f300307ea460c516767dc68449befea20c5')],
    'MCP and REST sector-list fixtures preserve sector codes, IDs and names. The imported heatmap and industrial-chain documents cover related routes.'),
  family('owner-plate', 'Owner plate', 'mapped', 'MCP+REST',
    ['read.owner-plate'], ['quote_owner_plate'],
    [source('api/quote/basic-data/owner-plate.md',
      '2267d66f352c5d4d709e38079e26bafda91d7ed930b038a329ae3250e5554493')],
    'MCP and REST fixtures cover single-symbol sector membership, plate identity and type, optional localized names and empty sector lists.'),
  family('indicators', 'Indicator backtest and polarity', 'mapped', 'REST',
    Object.keys(indicatorTools), [],
    [source('api/quote/basic-data/quote-indicator-backtest.md',
      '25bbaab6dd614705bcd30c00738c4849b1f6ef01463754b8e700810dd1118cbf'),
     source('api/quote/basic-data/quote-indicator-polarity.md',
      '4fd3a689bbbb4d86b9a45804b4c8c8dca65bd99b2f26446d93ab84c67fb25187')],
    'REST-only signed synthetic fixtures cover input-bound backtest aggregates and nested polarity items with exact decimal text and local bounds; no provider calls or spend.'),
  family('news-research', 'News search and analyst ratings', 'mapped', 'MCP+REST',
    ['read.news', 'read.research', ...Object.keys(researchRestTools)], ['news_search'],
    [source('api/quote/research/research-analyst-ratings.md', '31cf7fb1d42fa1da41dcda3c8bb3b036ac4ec648fd79c7b7a3baf4b31a22ea28'),
     source('api/quote/research/research-analyst-stock-ratings.md', '10f97bcd37d001f5ee62d63ed44821c8e1718e584b3c19bc67745dcb4f552e19'),
     source('api/quote/research/research-institution-rating-summary.md', '5d491f8c980caa8166c436bb6dbbd2787eb21731921a0e7e11019bcc843f31fe'),
     source('api/quote/research/research-institution-ratings.md', 'b6524693db7819d068f6be33b2e3c068bb364ba8a9fb820b20c888eadad2e672'),
     source('api/quote/research/research-institution-stock-ratings.md', '56f849101ec2a7c535d32ceacac763b22e8e7e48feb9de646b7e33fdb93f6ca9'),
     source('api/quote/research/research-latest-ratings.md', 'c47dee8fa15e506e002244ec0cd268000ed6e27fd608bd8bc1f7b21c17978643'),
     source('api/quote/research/research-rating-plot.md', '05082a7c63e8d573b4d9cda0b9ae9d16d51dfb1181dcaaea842f99f2e4f9a72f'),
     source('api/quote/research/research-stock-ratings.md', 'bdda552f256cd23c81c587e84216cb203f99d9cd0d1d701825068bc991c1e0c1'),
     source('api/quote/research/research-target-plot.md', 'fe9394f706a117e3ca79ee9043863edb467d0c5aa3bee0f03d4e8a8324b736b1'),
     source('api/quote/research/research-target-price.md', '9e62f9b6413a0135ef043832c4c78f3ba172c7fc414ab14e6536d5f08f98ade0'),
     source('api/quote/research/research-top-analysts.md', '85020a9cfc784d0945697827a147aed0b931c5e77b2897872dbbffd12fa9f6e8')],
    'MCP headline and analyst-result reads use separate Gateway transports. Ten descriptor-backed REST research reads preserve listed fields, exact decimal text and bounded pagination; other documented research routes remain candidates.'),
  family('ipo', 'Regional IPO listings', 'mapped', 'MCP+REST',
    ['read.ipo', ...Object.keys(regionalIpoTools)], Object.values(regionalIpoTools).filter(tool => tool.startsWith('quote_')),
    [source('api/quote/ipo/ipo-list-hk.md', '41f89c3b7de8000cfd72892975c9835ae781824f87b2cbd513bc0278375528d7')],
    'Hong Kong is mapped through MCP and REST. Mainland China, the US, Singapore and Malaysia use REST+MCP; Japan stays REST-only. Signed local fixtures cover every region, and offering prices, share counts and reported timestamps retain their source precision.'),
  family('financials', 'Company profile and financial statements', 'mapped', 'MCP+REST',
    ['read.financials', ...companyResearchOperations, 'read.financial-statements', 'read.revenue-breakdown',
      'read.earnings-price-history', 'read.earnings-price-move'],
    ['quote_financial_statements', ...companyResearchOperations.map(operation => researchTools[operation]),
      'quote_financials_revenue_breakdown', 'quote_financials_earnings_price_history', 'quote_financials_earnings_price_move'],
    [source('api/quote/company/profile.md', 'de67cc6e2ac7fd84acb650086fc38830e50d41fb2ae6a09569edfcc8b7c370d4'),
     source('api/quote/company/executive-background.md', 'e58bb81745f7a2d489d96fbbb03a4c093295efdad6aedd349715cef2c366ce00'),
     source('api/quote/company/executives.md', 'f1db4fff26435f981236df586ede89a68f8e8011dd3cdfc94da556b71cd1e82c'),
     source('api/quote/company/operational-efficiency.md', '564c656653d699d35691c0502cc0ecbbc68809da75c5a3abe0ab9887ea77e39c'),
     source('api/quote/financials/statements.md', 'f879dec57ec725c119c0e7d31e595198cbc8c890ba94d5c788b54a5e42085f8a'),
     source('api/quote/financials/revenue-breakdown.md', '70b85163e82b61881cbdecc66ba54dd089982a744448cd22073286932634fd3e'),
     source('api/quote/financials/earnings-price-history.md', 'e640dccd33641ea62cf28a446d5a0f28d2fba11ba5551238871ccf4cea001f83'),
     source('api/quote/financials/earnings-price-move.md', 'df1d84e69871794da3717b4f8b8cb38d7313fdb04ad49f28b49160590a78a99d')],
    'Local fixtures cover profile labels, executive disclosures and operational efficiency by fiscal period. Signed REST/MCP revenue-breakdown fixtures preserve nested dimensions, exact amount and ratio text, fiscal selectors and the screening date list. Signed earnings fixtures preserve thirty-row price schedules, disclosure clocks, move day offsets and the overview summary.'),
  family('financial-estimates', 'Analyst financial estimates', 'mapped', 'REST',
    ['read.financial-estimates'], [],
    [source('api/quote/financials/quote-financials-estimate.md',
      '7bec9dd5ab9bf0d3b81ff0b59e822c1ca087d406424cdde6f5b9db6d4cfd7dac')],
    'REST-only (no MCP tool). Signed local fixture preserves reported-currency historical and future analyst estimates, exact actual and consensus decimal text, fiscal year/quarter and period identity, nonnegative analyst counts and period type.'),
  family('earnings-card', 'Earnings card', 'mapped', 'REST',
    ['read.earnings-card'], [],
    [source('api/quote/financials/quote-financials-earnings-card.md',
      '93c226b3f46a9f97ac69add65948822494fa800d2cc732734549a4ca104e6289')],
    'REST-only (no MCP tool). Signed local fixture preserves bounded insights and unique indicators, source amount strings, exact percentage tokens, fiscal and publication selectors, reported currency and provider links.'),
  family('jp-performance', 'Japan fiscal performance progress and revisions', 'mapped', 'REST',
    ['read.jp-performance-progress', 'read.jp-performance-revised'], [],
    [source('api/quote/financials/quote-financials-jp-performance-progress.md',
      '4bfb8519c701bc32cc785b5ffd18c6e5a80ecb08743ae83305b60a12d46676a2'),
     source('api/quote/financials/quote-financials-jp-performance-revised.md',
      'b1d2c311b56655f5e232aa32e5be2935cf7ab696f64165ec3811001826f3d3cd')],
    'REST-only (no MCP tools). Signed local fixtures bind JP symbols, preserve source amount strings and exact progress rates, validate fiscal periods and revision identities, and refuse partial pages.'),
  family('corporate-actions', 'Dividend announcements', 'mapped', 'MCP+REST',
    ['read.corporate-actions', 'read.dividend-calendar'], [],
    [source('api/quote/corporate-actions/dividends.md', '8d1688ba5a6003fe96da5c6a002fbd1c32f403b84a8076d7f7bc2db95b1b54ed'),
     source('api/quote/calendar/dividend-calendar.md', '9f3934f9f54e21417f2627b15c424733b90a085d7ab3a81716d3a25610fc0c0d')],
    'MCP and REST fixtures cover per-symbol statements. The REST dividend calendar lists securities for a market and ex-date.'),
  family('dividend-statistics', 'Dividend statistics', 'mapped', 'REST',
    ['read.dividend-statistics'], [],
    [source('api/quote/corporate-actions/quote-corporate-actions-dividend-statistics.md',
      '78162ac884ef9ca1f0323205e1a79c66546eec641fc753652803534b257320e9')],
    'REST-only (no MCP tool). Signed local fixture preserves dividend count, percent yield and payout ratio, distribution frequency, recent and optional next dividend dates, seconds-level ex-date timestamp, and newest-first annual per-share amounts, yields and currencies.'),
  family('stock-splits', 'Stock splits and consolidations', 'mapped', 'MCP+REST',
    ['read.stock-splits'], ['quote_corporate_actions_stock_splits'],
    [source('api/quote/corporate-actions/splits.md', '7d12c2a21d54880452b1c0f802c4216e89c1306cd650f3709fe47fc364cc036b')],
    'MCP and REST fixtures cover the per-symbol Hong Kong split and consolidation events: reform type, free-text rate, decision and ex-date clocks, par value and post-effect share decimals, and optional temporary and simultaneous trading windows.'),
  family('stock-buybacks', 'Stock buybacks', 'mapped', 'MCP+REST',
    ['read.stock-buybacks'], ['quote_corporate_actions_buybacks'],
    [source('api/quote/corporate-actions/buybacks.md', 'f4a5c4b8ecd3348db526b3a9048e37bd65fcbf8409750bd6cb24ccba779a4564')],
    'MCP and REST fixtures cover paginated Hong Kong and A-share buyback rows with integer quantities, exact amount and price text, millisecond clocks paired with market-date strings, and opaque continuation cursors.'),
  family('holders', 'Main shareholders', 'mapped', 'MCP+REST',
    ['read.holders'], [],
    [source('api/quote/shareholders/overview.md', '522a012101fe093cf4faca3bf79de297c8a6e3e54e0e8195ce078a343e978ed4'),
     source('api/quote/institution/institution-holding-list.md', '00983e8f58dcbfae1262c6ce85d9b40ae881f4bd4308eddf191e760a67cd411c'),
     source('api/quote/ark/ark-fund-holding.md', '589fd7c7ff9f5c0bcbbb9fa1c1b56fa0a0080eb28f0d4fff489c41955df7d7db')],
    'MCP and REST fixtures preserve portfolio percentages and dated holder identifiers. The published MCP period selector accepts zero.'),
  family('influencer', 'Reported influencer holdings', 'mapped', 'REST',
    ['read.influencer'], [],
    [source('api/quote/influencer/holdings.md', 'c1c9a069b296fb0e96bf1c594184936f6f355532f68115d91d09549dac1abc4e'),
     source('api/quote/influencer/holding-change.md', '506c3dad2f36a508e1e5a79a52d93beefdcb5c103d242d41ad519f70d73b572e')],
    'USD estimates, portfolio percentages and US Eastern dates. Signed local REST fixture.'),
  family('macro', 'Macro indicator directory', 'mapped', 'MCP+REST',
    ['read.macro', 'read.economic-calendar', 'read.economic-calendar-hot', 'read.economic-calendar-search'],
    ['quote_economic_calendar_hot', 'quote_economic_calendar_search'],
    [source('api/quote/macro/macro-indicators.md', '05793610fec13ef1dc4daebfc70ccba885945cd7bf225bd8b5f75d110ee17299'),
     source('api/quote/calendar/list.md', '519fba16fffc7591919451088b8ddca13849befd4cb5422f5201b41c7e46289e'),
     source('api/quote/basic-data/economic-calendar-hot.md', '4dcd59082039ebfeee3b6ff13a9819a128ef0cd13ed2f6aed31c7b37abd7c31f'),
     source('api/quote/basic-data/economic-calendar-search.md', '50f788c305c839df6d13d6ecd986ddeabb8e8bf4d3b3068c06b91a5708d4c9c0')],
    'REST fixtures cover indicators and legacy calendar events. Native economic-calendar hot and search reads use REST and MCP, preserving source event fields, UTC seconds and bounded continuation cursors.'),
  family('derivatives', 'Options and futures research', 'mapped', 'MCP+REST',
    ['read.derivatives', 'read.option-chain', 'read.option-expiries', 'read.option-events',
     'read.futures-positions', 'read.futures-seasonality', 'read.futures-correlation'],
    ['quote_future_info', 'quote_option_chain', 'quote_option_expiration_date'],
    [source('api/quote/unusual/derivatives.md', 'ca21b50ff8bef45e3b33cf5f86698c3a69d46fec85cc40343d8b0c575ac4425e'),
     source('api/quote/derivatives/option-chain.md', 'fb7f9d61e0bbcf732ee05119b02377ed08d15f0768fed839b526901212f5031a'),
     source('api/quote/derivatives/option-expiration.md', '9f96aea83279fa7a4ccc4f31ed2cb6610b8610c7135afddb6b4cfe51d4641ec1'),
     source('api/quote/derivatives/option-event.md', 'b21cf9f36810dd3d653cf3179efc652e438d80872162d9c37a6f79a271ea2a44'),
     source('api/quote/derivatives/quote-future-position-analysis.md', '293b0cba0cca7cb6346d19ddf1e81e7e7be7b3bd20b9775bd42c251136bd51d9'),
     source('api/quote/derivatives/quote-future-seasonal.md', '1b1e2917fada8cb035a27b0da9bc650ac61fe26bb2e223a20b31379a8d41aded'),
     source('api/quote/derivatives/quote-future-correlation.md', '0f6e7004b2d91c3c1f037ce70928a48646fbd05b4d9077f29a9e0d0c14cca416')],
    'MCP and REST fixtures cover unusual derivatives, option chains and expiries. Option trades and the three futures reads use REST.'),
  family('etf', 'ETF top holdings', 'mapped', 'REST',
    ['read.etf'], [],
    [source('api/quote/etf/quote-etf-top-holdings.md', 'f64d56a974cb6c7d8ea6993f68e883f27a4740b2f8a98098807ccd764681b9c4')],
    'Portfolio weights in percent and disclosure time in milliseconds. Signed local REST fixture.'),
  family('event-contract', 'Event contract directory', 'mapped', 'REST',
    ['read.event-contract'], [],
    [source('api/quote/event-contract/event-contract-event-list.md', 'da1fca568e3da2a63191b1df2917e769031a4b954ba9687eb96b8e9080c86c70')],
    'Event identifiers and cursor within one series. Signed local REST fixture.'),
  family('crypto-market', 'Crypto market overview', 'mapped', 'REST',
    ['read.crypto-market'], [],
    [source('api/quote/crypto-market/crypto-market-overview.md', 'f4b0eb0e96c62513cca891e6a880367335e410dfb6f47b6207338c9119bddb1b')],
    'Aggregate USD market cap and turnover, 24-hour percentage changes. Signed local REST fixture.'),
  family('valuation', 'Historical valuation ratios', 'mapped', 'MCP+REST',
    ['read.valuation', 'read.plate-stocks'], ['quote_valuation_plate_stock_list'],
    [source('api/quote/valuation/detail.md', 'f51a510e4a27bfc15c8711bd33bebd54a8f94711be0e1f6d605e029a2e6d2f30'),
     source('api/quote/valuation/plate-stocks.md', '7d23506e89d78dee158c78f5dc5a3c4063f8acab08abdbffa8c6610dbac2301a')],
    'MCP and REST fixtures preserve PE, PB or PS ratios, Unix seconds and paginated plate-stock valuation rows with exact decimal text.'),
  family('short', 'Hong Kong short interest', 'mapped', 'MCP+REST',
    ['read.short'], [],
    [source('api/quote/short/interest.md', '5fb77899253871812da937ddf4f0b26a2d4e4eb1c506114eb7f06062999e5469')],
    'MCP and REST fixtures preserve exact share counts, float percentages and market dates.'),
  family('stock-connect', 'Daily Stock Connect flows', 'mapped', 'REST',
    ['read.stock-connect'], [],
    [source('api/quote/stock-connect/quote-stock-connect-flow.md', '12d1b508fe619fc3f7de81c3e02552b5c77f7da1bc3b60b1d4aee6ef6221059d')],
    'Signed daily shares and yuan amounts. Signed local REST fixture.'),
  family('top-brokers', 'Hong Kong broker rankings', 'mapped', 'MCP+REST',
    ['read.top-brokers'], [],
    [source('api/quote/top-brokers/top-brokers.md', '4829004be19ed773465303f76f7342ac79e4badb46bbc1d53d955f1090471dc8')],
    'MCP and REST fixtures preserve net-buy and net-sell share counts and Unix milliseconds.'),
  family('chip-cbbc', 'Chip distribution and CBBC outstanding volumes', 'mapped', 'REST',
    ['read.chip', 'read.cbbc'], [],
    [source('api/quote/chip/quote-chip-distribution.md', 'e135c006a96cedabb95df63efb0b1e2b9018a8b17ee667248e6c41012fb045f7'),
     source('api/quote/cbbc/quote-cbbc-basic-info.md', '07ecfcb503fed3311277495af5910c4c449c7c4bd25714238bdb156609aa4b68')],
    'Source price strings, profit percentage and Unix seconds. Quoted currency and exact bull and bear outstanding quantities. Signed local REST fixture.'),
  family('push', 'Realtime push subscription', 'mapped', 'PUSH',
    ['read.quote-stream'], [],
    [source('api/quote/push/overview.md', '485db83bdf0dd46e4e63f042ce21c9bd473bd68745eb64c1328ebfe59c789670')],
    `Saved quote frames supported by the desk: ${[...replayTopics].join(', ')}. Signed local WebSocket captures cover QUOTE, ORDER_BOOK, TICKER and KLINE. Private file replay covers fourteen securities events and four binary crypto reports. A connected stream needs entitlement and recovery evidence.`),
  family('simulator-reads', 'Simulator account, positions, orders and buying power', 'mapped', 'MCP+REST',
    ['read.simulator-account', 'read.simulator-balances', 'read.simulator-positions', 'read.simulator-orders', 'read.simulator-order-history', 'read.simulator-buying-power'],
    ['sim_trade_account_list', 'sim_trade_cash_info', 'sim_trade_position_list', 'sim_trade_history_order_list', 'sim_trade_max_buy_sell'],
    [source('api/sim-trade/cash-info.md', '68a9a178c1b0c1d06b4dd6ecf066c907d808a03e1ecce5a1f565cd83bca62960'),
     source('api/sim-trade/order-list.md', '1ab1b6881d212636ebb843517cb56e64199f5c06776dde8074071bd19ff49cad'),
     source('api/sim-trade/history-order-list.md', '8666d2d1a50e746925808d22291dc50d327b6ac881de1ba54f2cde3e416807b1'),
     source('api/sim-trade/max-buy-sell.md', '9b1a02fc551f0aa8eeb9ef2fb9a70f2e8531fcde694679fdd3e4450f5823cb06')],
    'Signed local fixtures verify the selected practice or competition account. Six REST reads and five native MCP tools preserve decimal values and account-bound results. Current-order lookup uses REST.'),
  family('sim-trade', 'Simulated paper trading', 'paper-candidate', 'REST',
    ['practice.sim'], [],
    [source('api/sim-trade/cash-info.md', '68a9a178c1b0c1d06b4dd6ecf066c907d808a03e1ecce5a1f565cd83bca62960')],
    'Nine simulator routes cover six reads and three ticket effects. The running local broker signs MOCK fills. Connected rehearsal requires a separately admitted simulator alias.'),
  family('trading', 'Live order dispatch', 'excluded', 'REST',
    [], [],
    [source('api/trading/overview.md', '5cc47dc21f38edb6e01c5d7cf1425d5248ba2d94583f9326e645581557e6bd2c'),
     source('api/trading/trade/place-order.md', '91b0a90a9294b138906d02628f19f1e6704e5d91a0fb0a7306ac890d15c1c0e6')],
    'Live place/cancel/modify order endpoints are out of the read-only $0 scope and never mapped.'),
  family('crypto-trading', 'Live crypto order dispatch', 'excluded', 'REST',
    [], [],
    [source('api/crypto_trading/overview.md', '5456c16b51a443854d46b46703b9521ac92a80d1d8e0858efffb0e2c6a51a0dc')],
    'Live crypto account/order/trade endpoints are out of the read-only $0 scope and never mapped.')
]);

export function mappedReads(entries) {
  return [...new Set(entries.filter(entry => entry.status === 'mapped').flatMap(entry =>
    entry.operations.filter(operation => operation.startsWith('read.'))))];
}

export function coverageSummary(entries = providerCoverage) {
  const byStatus = {};
  for (const entry of entries) byStatus[entry.status] = (byStatus[entry.status] ?? 0) + 1;
  return Object.freeze({
    families: entries.length,
    mapped_operations: mappedReads(entries),
    by_status: Object.freeze(byStatus),
    rest_only_mapped: entries.filter(entry => entry.status === 'mapped' && entry.transport === 'REST').map(entry => entry.id),
    excluded: entries.filter(entry => entry.status === 'excluded').map(entry => entry.id)
  });
}
const deskTools = new Set(Object.values(captureMapping.operations).map(operation => operation.tool));
const researchMcpNames = new Set(Object.values(researchTools));
const screenPath = 'POST /api/v1.0/quote/stock-screen';
const stockScreenEvidence = { evidence: 'Signed local stock-screen fixture',
  units: 'Prices and market cap ×1000, valuation multiples ×100000, dividend yield percent ×1000, listing time in seconds. Exact raw integer and decimal text.' };
const sessionMcpNames = new Set(Object.values(sessionTools));
const capitalMcpNames = new Set(['quote_capital_distribution', 'quote_capital_flow_history']);
const consensusMcpNames = new Set(['quote_research_analyst_consensus']);
const corporateMcpNames = new Set(['quote_corporate_actions_stock_splits', 'quote_corporate_actions_buybacks']);
const financialMcpNames = new Set([
  'quote_financials_revenue_breakdown', 'quote_financials_earnings_price_history', 'quote_financials_earnings_price_move'
]);
const financialMcpEvidence = Object.freeze({
  quote_financials_revenue_breakdown: 'Signed local revenue-breakdown MCP fixture',
  quote_financials_earnings_price_history: 'Signed local earnings-price-history MCP fixture',
  quote_financials_earnings_price_move: 'Signed local earnings-price-move MCP fixture'
});
const valuationMcpNames = new Set(['quote_valuation_plate_stock_list']);
const calendarMcpNames = new Set(['quote_economic_calendar_hot', 'quote_economic_calendar_search']);
const referenceMcpNames = new Set(['quote_stock_basicinfo']);
const referenceMcpEvidence = Object.freeze({ quote_stock_basicinfo: 'Signed local stock-basicinfo MCP fixture' });
const searchDiscoveryMcpNames = new Set(['quote_community_search']);
const searchDiscoveryMcpEvidence = Object.freeze({ quote_community_search: 'Signed local community-search MCP fixture' });
const ownerPlateMcpNames = new Set(['quote_owner_plate']);
const ownerPlateMcpEvidence = Object.freeze({ quote_owner_plate: 'Signed local owner-plate MCP fixture' });
const rtDataMcpNames = new Set(['quote_rt_data']);
const rtDataMcpEvidence = Object.freeze({ quote_rt_data: 'Signed local rt-data MCP fixture' });
const snapshotMcpNames = new Set(['quote_market_snapshot']);
const snapshotMcpEvidence = Object.freeze({ quote_market_snapshot: 'Signed local market-snapshot MCP fixture' });
const historyMcpNames = new Set(['quote_history_kline']);
const historyMcpEvidence = Object.freeze({ quote_history_kline: 'Signed local historical-candle MCP fixture' });
const ipoMcpNames = new Set(Object.values(ipoMcpTools));
const ipoMcpEvidence = Object.freeze(Object.fromEntries(Object.values(ipoMcpTools).map(tool =>
  [tool, 'Signed local regional IPO MCP fixture'])));
const valuationCalendarMcpEvidence = Object.freeze({
  quote_valuation_plate_stock_list: 'Signed local plate-stocks MCP fixture',
  quote_economic_calendar_hot: 'Signed local economic-calendar-hot MCP fixture',
  quote_economic_calendar_search: 'Signed local economic-calendar-search MCP fixture'
});
const marketFixture = units => ({ evidence: 'Signed local market REST fixture', units });
const researchRestEvidence = Object.entries(researchRestTools).map(([, tool]) => {
  const descriptor = describeMoomooResearch(tool);
  const fields = Object.keys(descriptor.fields);
  const decimals = descriptor.decimal_text ?? [];
  const units = 'Documented fields: ' + fields.join(', ') +
    (decimals.length ? '; exact decimal text: ' + decimals.join(', ') : '');
  return [marketRestRoutes[tool], marketFixture(units)];
});
const arkRestEvidence = Object.entries(arkTools).map(([, tool]) => {
  const descriptor = describeMoomooArk(tool);
  const fields = descriptor.field_names;
  const decimals = descriptor.decimal_text;
  const units = 'Documented fields: ' + fields.join(', ') +
    (decimals.length ? '; exact decimal text: ' + decimals.join(', ') : '');
  return [marketRestRoutes[tool], marketFixture(units)];
});
const reviewedRest = new Map([
  ...researchRestEvidence, ...arkRestEvidence,
  ...ipoRegions.map(region => ['GET /api/v1.0/quote/ipo-list/' + region, marketFixture('Native offering currency, share counts and timestamps as reported')]),
  ...rankingNames.map(name => ['GET /api/v1.0/quote/rank/' + name, marketFixture('Provider-ranked symbols, original field units and exact numeric values')]),
  ['POST /api/v1.0/quote/market-state', marketFixture('Provider state per symbol and broker, with reported session seconds and optional trade section')],
  ['GET /api/v1.0/quote/trading-days', marketFixture('Market-local date, session type and reported trading seconds')],
  ['GET /api/v1.0/quote/search-quote', marketFixture('Keyword-selected security identities, security type, optional exact stock identifier and page size 1–100')],
  ['POST /api/v1.0/quote/stock-basicinfo', marketFixture('Requested security identities, lot size, listing date, exact stock identifier, suspension and contract fields, nullable contract size and optional localized names, exchange and owner')],
  ['GET /api/v1.0/quote/{symbol}/historical-info', marketFixture('Input-bound symbol and market date, source code, exchange and names with optional listing and delisting clocks')],
  ['GET /api/v1.0/quote/community-search', marketFixture('Keyword-selected community FEED, TOPIC or LIVE items with provider identity, title, Unix-millisecond publication clock, URL and cover-image text; page size 1–50')],
  ['GET /api/v1.0/quote/search-hot-stocks', marketFixture('Provider market-prefixed security codes, reported market and localized names, and string or integer security type; market selector 1–32 characters and count 1–50, with no inferred selector-to-prefix mapping')],
  ['GET /api/v1.0/quote/search-hot-topics', marketFixture('Provider topic identity, display text, exact heat-value text and URL-scheme text; local bound of 100 rows')],
  ['POST /api/v1.0/quote/stock-quote', marketFixture('Source quote price and representation, market date, Unix milliseconds, shares and turnover')],
  ['POST /api/v1.0/quote/order-book', marketFixture('Per-exchange book, source size, scaled size, order count and exchange time in Unix milliseconds')],
  ['GET /api/v1.0/quote/{symbol}/rt-ticker', marketFixture('Exact trade sequence, source price, raw and scaled volume, session and Unix milliseconds')],
  ['GET /api/v1.0/quote/{symbol}/history-kline', marketFixture('Exact OHLC, market date and UTC offset when supplied, Unix milliseconds, raw and scaled volume, and backward pagination')],
  ['GET /api/v1.0/quote/{symbol}/cur-kline', marketFixture('Market-local date, OHLC, shares, turnover, percent changes, Unix milliseconds and requested candle settings')],
  ['GET /api/v1.0/quote/{symbol}/owner-plate', marketFixture('Bound symbol with sector names, plate code and plate type; optional simplified and traditional Chinese translations')],
  ['GET /api/v1.0/quote/{symbol}/rt-data', marketFixture('Current-day session sections with exact OHLC and turnover decimal text, millisecond point clocks, raw integer volume, volume precision and exact scaled volume; at most 24 unique sections, 5000 points per section and 12000 total points; empty sections and results preserved')],
  ['POST /api/v1.0/quote/snapshot', marketFixture('1–400 unique requested symbols; exact decimal and integer text; nested futures and event-contract objects plus legacy top-level futures fields; empty and partial valid results preserved; duplicate or unrequested rows refused')],
  ['GET /api/v1.0/quote/{symbol}/indicator-backtest', marketFixture('Input-bound symbol, indicator ID, effective polarity and period; nonnegative occurrence counts; exact decimal percentage text')],
  ['GET /api/v1.0/quote/{symbol}/indicator-polarity', marketFixture('Input-bound symbol and period; exact decimal score text; millisecond update clock; at most 15 unique indicator items and at most 600 exact decimal values per item')],
  ['GET /api/v1.0/quote/{symbol}/capital-distribution', marketFixture('Native-currency inflow and outflow by trade size, update time in Unix milliseconds')],
  ['GET /api/v1.0/quote/{symbol}/capital-flow/history', marketFixture('Native-currency net flows by period, source ratio when reported and backward cursor in Unix milliseconds')],
  ['GET /api/v1.0/quote/{symbol}/research/analyst-consensus', marketFixture('Reported integer rating scale, ratio and price fields, optional analyst count and seconds-level update clock')],
  ['GET /api/v1.0/quote/{symbol}/corporate-actions/splits', marketFixture('Reform type, free-text rate, decision and ex-date clocks, par value and post-effect share decimals, optional trading windows and integer trade unit')],
  ['GET /api/v1.0/quote/{symbol}/corporate-actions/buybacks', marketFixture('Hong Kong and A-share buyback fields, integer quantities, exact amount and price text, millisecond clocks with market-date strings and opaque next_key pagination')],
  ['GET /api/v1.0/quote/{symbol}/corporate-actions/dividend-statistics', marketFixture('Dividend count, percent yield and payout ratio, distribution frequency, recent and optional next dividend dates, seconds-level ex-date timestamp, and newest-first annual per-share amounts, yields and currencies')],
  ['GET /api/v1.0/quote/dividend-calendar', marketFixture('Security-market ex-date, record date, payment date and original dividend statement')],
  ['GET /api/v1.0/quote/economic-calendar/list', marketFixture('UTC+8 calendar date, publication time in Unix seconds, source values and importance rating')],
  ['GET /api/v1.0/quote/economic-calendar/hot', marketFixture('Native economic event text, source values, importance, UTC seconds, country and unique event identity with opaque next_key pagination')],
  ['GET /api/v1.0/quote/economic-calendar/search', marketFixture('Keyword and type-selected economic events with source values, UTC seconds, event identity and opaque next_key pagination')],
  ['GET /api/v1.0/quote/valuation/plate-stocks', marketFixture('Plate-bound valuation rows, exact valuation and market-cap decimal text, percentile range, optional localized names and numeric next_key pagination')],
  [screenPath, stockScreenEvidence],
  ['GET /api/v1.0/quote/{symbol}/future/position-analysis', { evidence: 'Local CFTC positions fixture', units: 'Reported contract counts, weekly changes, open interest and report time in Unix seconds' }],
  ['GET /api/v1.0/quote/{symbol}/future/seasonal', { evidence: 'Local seasonality fixture', units: 'Unscaled source prices for each year or the historical mean, with UTC+8-aligned Unix seconds' }],
  ['GET /api/v1.0/quote/{symbol}/future/correlation', { evidence: 'Local futures correlation fixture', units: 'Unscaled coefficients from −1 to 1, per related contract and UTC+8-aligned Unix timestamp' }],
  ['GET /api/v1.0/quote/{symbol}/financials/statements', { evidence: 'Local financial statements fixture',
    units: 'Amounts in the reported currency, percentages as supplied, and report dates in Unix milliseconds' }],
  ['GET /api/v1.0/quote/{symbol}/financials/estimate', marketFixture('Reported-currency historical and future analyst estimates, exact actual and consensus decimal text, fiscal year/quarter and period identity, nonnegative analyst counts and period type')],
  ['GET /api/v1.0/quote/{symbol}/financials/earnings-card', marketFixture('Reported-currency earnings card with source amount strings, exact percentage tokens, bounded insights and unique indicator rows, publication clock and provider link')],
  ['GET /api/v1.0/quote/{symbol}/financials/jp-performance-progress', marketFixture('JP-only fiscal progress with source amount strings, exact performance and progress rates, fiscal months, announcement dates and bounded metric histories')],
  ['GET /api/v1.0/quote/{symbol}/financials/jp-performance-revised', marketFixture('JP-only fiscal revisions with source amount strings, announcement dates, fiscal months, company forecast/actual type and bounded unique revision identities')],
  ['GET /api/v1.0/quote/{symbol}/financials/revenue-breakdown', marketFixture('Reported-currency revenue amounts and percent ratios as exact decimal text, nested product/industry/region/business dimensions, fiscal selectors and screening date integers')],
  ['GET /api/v1.0/quote/{symbol}/financials/earnings-price-history', marketFixture('Thirty-row earnings price schedules with disclosure clocks, publication metadata, source prices, volumes and exact decimal text')],
  ['GET /api/v1.0/quote/{symbol}/financials/earnings-price-move', marketFixture('Earnings price movements grouped by disclosure, source day offsets and index, exact prices and option metrics, volumes, precision and overview summary')],
  ['GET /api/v1.0/quote/{symbol}/option-chain', { evidence: 'Local option-chain fixture', units: 'Contract, underlying, strike price, lot size and market-local expiry date' }],
  ['GET /api/v1.0/quote/{symbol}/option-expiration', { evidence: 'Local expiry fixture', units: 'Market-local strike date, signed days to expiry and expiration cycle' }],
  ['GET /api/v1.0/quote/option-event', { evidence: 'Local option trade fixture', units: 'Execution and expiry in Unix microseconds, trade price, Greeks and IV in percent' }],
  ['GET /api/v1.0/quote/earnings-calendar', { evidence: 'Local earnings calendar fixture', units: 'Market-local dates and Unix microseconds' }],
  ['GET /api/v1.0/quote/{symbol}/capital-flow', { evidence: 'Local capital-flow fixture', units: 'Native currency and Unix milliseconds' }],
  ['GET /api/v1.0/quote/rank/hot-list', { evidence: 'Local hot-list fixture', units: 'Provider heat scores and rank changes' }],
  ['GET /api/v1.0/quote/plate-list', { evidence: 'Local sector-list fixture', units: 'Market and plate identifiers' }],
  ['GET /api/v1.0/quote/ipo-list/hk', { evidence: 'Local HK IPO fixture', units: 'HKD offer prices, market dates and shares per lot' }],
  ['GET /api/v1.0/news/search', { evidence: 'Local headline fixture', units: 'Unix milliseconds and opaque news IDs' }],
  ['GET /api/v1.0/quote/research/analyst-ratings', { evidence: 'Local analyst-rating fixture', units: 'Market-local dates and native target-price text' }],
  ['GET /api/v1.0/quote/{symbol}/company/profile', { evidence: 'Local profile fixture', units: 'Localized labels and source field types' }],
  ['GET /api/v1.0/quote/{symbol}/company/executive-background', { evidence: 'Local company research fixture',
    units: 'Executive identity and source biography text' }],
  ['GET /api/v1.0/quote/{symbol}/company/executives', { evidence: 'Local company research fixture',
    units: 'Executive roles, source dates and exact share and salary strings' }],
  ['GET /api/v1.0/quote/{symbol}/company/operational-efficiency', { evidence: 'Local company research fixture',
    units: 'Fiscal periods, market dates, exact per-capita values and continuation cursor' }],
  ['GET /api/v1.0/quote/{symbol}/corporate-actions/dividends', { evidence: 'Local dividends fixture', units: 'Provider statements and market-local dividend dates' }],
  ['GET /api/v1.0/quote/{symbol}/shareholders/overview', { evidence: 'Local overview fixture', units: 'Portfolio percentages and dated holder identifiers' }],
  ['GET /api/v1.0/quote/influencer/holdings', { evidence: 'Local holdings fixture', units: 'USD estimates, portfolio percentages and US Eastern dates' }],
  ['GET /api/v1.0/quote/macro/indicators', { evidence: 'Local indicators fixture', units: 'Regional category names and indicator identifiers' }],
  ['GET /api/v1.0/quote/{symbol}/unusual/derivatives', { evidence: 'Local derivatives fixture', units: 'Provider summary, lookback and movement status' }],
  ['GET /api/v1.0/quote/{symbol}/etf/top-holdings', { evidence: 'Local top-holdings fixture', units: 'Portfolio weights in percent and disclosure time in milliseconds' }],
  ['GET /api/v1.0/quote/event-contract/events', { evidence: 'Local events fixture', units: 'Event identifiers and cursor within one series' }],
  ['GET /api/v1.0/quote/crypto/market-overview', { evidence: 'Local market-overview fixture', units: 'Aggregate USD market cap and turnover, 24-hour percentage changes' }],
  ['GET /api/v1.0/quote/{symbol}/valuation/detail', { evidence: 'Local detail fixture', units: 'PE, PB or PS ratios and Unix seconds' }],
  ['GET /api/v1.0/quote/{symbol}/short/interest', { evidence: 'Local interest fixture', units: 'Exact share counts, float percentages and market dates' }],
  ['GET /api/v1.0/quote/{symbol}/stock-connect/flow', { evidence: 'Local flow fixture', units: 'Signed daily shares and yuan amounts' }],
  ['GET /api/v1.0/quote/{symbol}/top-brokers', { evidence: 'Local top-brokers fixture', units: 'Separate net-buy and net-sell share counts and Unix milliseconds' }],
  ['GET /api/v1.0/quote/{symbol}/chip-distribution', { evidence: 'Local chip-distribution fixture', units: 'Source price strings, profit percentage and Unix seconds' }],
  ['GET /api/v1.0/quote/{symbol}/cbbc/basic-info', { evidence: 'Local basic-info fixture', units: 'Quoted currency and exact bull and bear outstanding quantities' }]
]);
// These are documentation bindings for the simulator rehearsal. Admission
// and order dispatch remain owned by the paper guard and its selected broker.
export function researchRouteUnits(method, path) {
  const entry = reviewedRest.get(method + ' ' + path);
  if (!entry) throw Error('Missing research units for ' + method + ' ' + path);
  return entry.units;
}

const simRoot = '/api/v1.0/sim-trade/';
const simAccount = simRoot + '{acc_id}/';
const simOrder = simAccount + 'orders/{order_id}/';
const simRead = (label, fields) => ({ scope: 'Simulator account read', evidence: label, units: fields });
const mappedSimRead = (label, fields) => ({ ...simRead(label, fields), mapped: true });
const simEffect = (label, fields) => ({ scope: 'Independent paper approval and simulator grant', evidence: label, units: fields });
const simulationRoutes = new Map([
  ['GET ' + simRoot + 'accounts', mappedSimRead('Verify the selected simulator alias and profile', 'Opaque account ID, account market ID and practice or competition account type')],
  ['GET ' + simAccount + 'cash-info', mappedSimRead('Read cash after verifying the simulator account', 'Provider decimal strings for balance, held cash and buying power')],
  ['GET ' + simAccount + 'positions', mappedSimRead('Read positions after verifying the simulator account', 'Per-instrument market, symbol, quantities and cost price')],
  ['GET ' + simAccount + 'max-buy-sell', mappedSimRead('Check the ticket’s buying power', 'Round-lot quantities and nullable margin capacity')],
  ['GET ' + simAccount + 'orders', mappedSimRead('Read current simulator orders', 'Opaque order ID, status, decimal quantity and fill quantity')],
  ['GET ' + simAccount + 'history-orders', mappedSimRead('Reconcile prior simulator orders', 'Microsecond query window and opaque page cursor')],
  ['POST ' + simAccount + 'orders', simEffect('Place an independently approved paper ticket', 'Account market ID, symbol, side, quantity and conditional limit price')],
  ['POST ' + simOrder + 'modify', simEffect('Amend an independently approved paper ticket', 'Original order ID, new quantity and price')],
  ['POST ' + simOrder + 'cancel', simEffect('Cancel an independently approved paper ticket', 'Account market ID and original order ID')]
]);

// Labels describe the evidence needed at Trading admission. This inventory has
// no transport handler and supplies neither permission nor spendable headroom.
function disposition(methodPath, topic, name) {
  if (topic) {
    const name = topic.split('/').at(-1);
    if (topic === '/api/trading/trade_event_push/' + name && securitiesEvents.has(name))
      return ['offline replay', 'trade:read', 'Securities JSON · exact account match'];
    if (topic === '/api/crypto_trading/trade_event_push/' + name && cryptoReports.has(name))
      return ['offline replay', 'trade:read', 'Crypto Protobuf · account absent from frame'];
    const market = topic.startsWith('/api/quote/push/');
    if (market && ['QUOTE', 'ORDER_BOOK', 'TICKER', 'KLINE'].includes(name))
      return ['offline replay', 'quote:read', 'Signed local WebSocket capture and Gateway replay'];
    return market && replayTopics.has(topic.split('/').at(-1))
      ? ['offline replay', 'quote:read', 'Gateway replay']
      : ['candidate', market ? 'quote:read' : 'trade:read', 'Review stream rights and recovery'];
  }
  const [method, path] = methodPath.split(' ');
  if (path.startsWith('/api/v1.0/sim-trade/')) {
    const binding = simulationRoutes.get(methodPath);
    if (binding?.mapped) {
      if (!name) return ['mapped', binding.scope, binding.evidence];
      const family = providerCoverage.find(entry => entry.id === 'simulator-reads');
      if (family.mcp.includes(name)) return ['mapped', binding.scope, 'Signed local simulator MCP fixture'];
    }
    return ['paper candidate', binding?.scope ?? 'simulator grant', (name && binding?.mapped ? 'Review the simulator MCP binding' : binding?.evidence) ?? 'Verify simulator alias and operation'];
  }
  if (path.includes('/modify-user-security')) return ['blocked', 'quote:write', 'Separate watchlist grant'];
  if (path.includes('/accounts/') && (['PUT', 'DELETE', 'PATCH'].includes(method) ||
      method === 'POST' && /\/(orders|order_confirm|transfers?)$/.test(path))) {
    return ['excluded', 'trade:write', 'Live effect excluded'];
  }
  if (name === 'quote_stock_screen' && methodPath === screenPath) return ['mapped', 'quote:read', stockScreenEvidence.evidence];
  if (referenceMcpNames.has(name) && reviewedRest.has(methodPath)) return ['mapped', 'quote:read', referenceMcpEvidence[name]];
  if (searchDiscoveryMcpNames.has(name) && reviewedRest.has(methodPath)) return ['mapped', 'quote:read', searchDiscoveryMcpEvidence[name]];
  if (ownerPlateMcpNames.has(name) && reviewedRest.has(methodPath)) return ['mapped', 'quote:read', ownerPlateMcpEvidence[name]];
  if (rtDataMcpNames.has(name) && reviewedRest.has(methodPath)) return ['mapped', 'quote:read', rtDataMcpEvidence[name]];
  if (snapshotMcpNames.has(name) && reviewedRest.has(methodPath)) return ['mapped', 'quote:read', snapshotMcpEvidence[name]];
  if (historyMcpNames.has(name) && reviewedRest.has(methodPath)) return ['mapped', 'quote:read', historyMcpEvidence[name]];
  if (ipoMcpNames.has(name) && reviewedRest.has(methodPath)) return ['mapped', 'quote:read', ipoMcpEvidence[name]];
  if (sessionMcpNames.has(name) && reviewedRest.has(methodPath)) return ['mapped', 'quote:read', 'Signed local session MCP fixture'];
  if (capitalMcpNames.has(name) && reviewedRest.has(methodPath)) return ['mapped', 'quote:read', 'Signed local capital MCP fixture'];
  if (consensusMcpNames.has(name) && reviewedRest.has(methodPath)) return ['mapped', 'quote:read', 'Signed local analyst-consensus MCP fixture'];
  if (corporateMcpNames.has(name) && reviewedRest.has(methodPath))
    return ['mapped', 'quote:read', name === 'quote_corporate_actions_buybacks' ? 'Signed local stock-buybacks MCP fixture' : 'Signed local stock-splits MCP fixture'];
  if (financialMcpNames.has(name) && reviewedRest.has(methodPath))
    return ['mapped', 'quote:read', financialMcpEvidence[name]];
  if ((valuationMcpNames.has(name) || calendarMcpNames.has(name)) && reviewedRest.has(methodPath))
    return ['mapped', 'quote:read', valuationCalendarMcpEvidence[name]];
  if (name && researchMcpNames.has(name) && reviewedRest.has(methodPath)) {
    return ['mapped', path.startsWith('/api/v1.0/news/') ? 'review news access' : 'quote:read', 'Signed local MCP research fixture'];
  }
  if (name && deskTools.has(name)) {
    return ['mapped', 'quote:read', name === 'quote_stock_quote' ? 'Desktop and hosted captures' : 'Desktop capture'];
  }
  if (!name && reviewedRest.has(methodPath)) {
    return ['mapped', path.startsWith('/api/v1.0/news/') ? 'review news access' : 'quote:read', reviewedRest.get(methodPath).evidence];
  }
  const scope = path.startsWith('/api/v1.0/news/') ? 'review news access' : path.includes('/quote/') ? 'quote:read'
    : path.includes('/accounts/') ? 'trade:read' : 'scope review';
  return ['candidate', scope, 'Review fields, rights and quota'];
}

export function routeInventory(catalog) {
  if (catalog.index_sha256 !== COVERAGE_INDEX.index_sha256) throw Error('COVERAGE_SOURCE_DRIFT');
  return publicRoutes(catalog).map(route => {
    const { transport, label, sources } = route;
    const name = transport === 'MCP' ? label : null;
    const methodPath = name ? sources[0].http : label;
    const [status, scope, evidence] = disposition(methodPath, transport === 'Push' ? label : null, name);
    const units = transport === 'REST' ? (reviewedRest.get(methodPath) ?? simulationRoutes.get(methodPath))?.units
      : name === 'quote_stock_screen' ? stockScreenEvidence.units : (researchMcpNames.has(name) || sessionMcpNames.has(name) || referenceMcpNames.has(name) || searchDiscoveryMcpNames.has(name) || ownerPlateMcpNames.has(name) || rtDataMcpNames.has(name) || snapshotMcpNames.has(name) || historyMcpNames.has(name) || ipoMcpNames.has(name) || capitalMcpNames.has(name) || consensusMcpNames.has(name) || corporateMcpNames.has(name) || financialMcpNames.has(name) || valuationMcpNames.has(name) || calendarMcpNames.has(name)) ? reviewedRest.get(methodPath)?.units : undefined;
    return { ...route, status, scope, evidence, units: units ?? 'See source field definitions' };
  });
}

export function providerCoverageForCatalog(catalog) {
  const routes = routeInventory(catalog);
  const byLabel = new Map(routes.filter(route => route.transport === 'REST').map(route => [route.label, route]));
  const sources = [...new Map(Object.values(arkTools).flatMap(tool => {
    const route = byLabel.get(marketRestRoutes[tool]);
    if (!route) throw Error('MISSING_ARK_ROUTE_BINDING');
    return route.sources.map(item => {
      const doc = catalog.sources.find(entry => entry.path === new URL(item.url).pathname);
      if (!doc) throw Error('MISSING_ARK_SOURCE_BINDING');
      return [doc.file, source(doc.file, doc.sha256)];
    });
  })).values()];
  const operations = Object.keys(arkTools);
  const arkFamily = family('ark-market-research', 'ARK market research', 'mapped', 'REST', operations, [], sources,
    'Nine Gateway descriptor-backed REST reads. Signed local fixtures preserve exact decimals, dates, bounded cursors, metadata and summary fields.');
  return Object.freeze([...providerCoverage, arkFamily]);
}
