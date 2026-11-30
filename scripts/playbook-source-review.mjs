import { resolve, dirname } from 'node:path';
import { marketTime } from '../src/competition-rules.mjs';
import { playbookReadPlan } from '../src/playbook-checks.mjs';
import { sessionDate } from '../src/playbook-history.mjs';
import { exactFields } from '../src/position-ledger.mjs';
import { readResearchPage } from '../src/research-page.mjs';
import { utcMillis } from '../src/rules.mjs';
import { boundedText } from './local-file.mjs';

const sessionsRequired = playbookReadPlan[0].sessions;
const symbols = playbookReadPlan.flatMap(batch => batch.symbols.map(symbol => 'US.' + symbol));
const historyOperation = 'read.candle-history';
const readJson = async file => JSON.parse(await boundedText(file, 480_000));
const fileName = value => typeof value === 'string' && value.length > 0 && value.length <= 1024 && !value.includes('\0');
const usSymbol = value => typeof value === 'string' && /^US\.[A-Z0-9][A-Z0-9_.-]{0,27}$/.test(value);
const record = value => value && typeof value === 'object' && !Array.isArray(value);
const issue = (reason, state = 'UNKNOWN') => ({ state, reason });
const amount = value => typeof value === 'string' && /^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(value) &&
  Number.isFinite(Number(value));

function validateManifest(manifest) {
  if (!exactFields(manifest, ['schema', 'evaluatedAt', 'closedAt', 'sessions', 'history', 'volume', 'sales']) ||
      manifest.schema !== 'playbook-source-review/v1' || utcMillis(manifest.evaluatedAt) === null ||
      utcMillis(manifest.closedAt) === null || manifest.closedAt > manifest.evaluatedAt ||
      !Array.isArray(manifest.sessions) || manifest.sessions.length !== sessionsRequired ||
      !manifest.sessions.every((day, i, days) => sessionDate(day) && (!i || days[i - 1] < day)) ||
      marketTime(manifest.closedAt).day !== manifest.sessions.at(-1) ||
      !record(manifest.history) ||
      !Object.entries(manifest.history).every(([symbol, file]) => symbols.includes(symbol) && fileName(file)))
    throw Error('Invalid PB11 manifest or session window.');
  const { volume, sales } = manifest;
  if (volume !== null && (!exactFields(volume, ['symbol', 'sessions', 'file']) || !usSymbol(volume.symbol) ||
      !fileName(volume.file) || !(Number.isSafeInteger(volume.sessions) && volume.sessions >= 1 && volume.sessions <= sessionsRequired)))
    throw Error('Volume review requires a US symbol, page file and explicit session count.');
  if (sales !== null && (!exactFields(sales, ['symbol', 'file']) || !usSymbol(sales.symbol) || !fileName(sales.file)))
    throw Error('Sales review requires a US symbol and earnings-card file.');
}

async function loadPage(read, file, operation, symbol, evaluatedAt) {
  const page = await readResearchPage(await read(file));
  if (page.operation !== operation || (page.symbol && page.symbol !== symbol) || page.rows.some(row => row.symbol !== symbol))
    return { finding: issue('OPERATION_OR_SYMBOL_MISMATCH') };
  if (Date.parse(page.observed) > utcMillis(evaluatedAt)) return { finding: issue('OBSERVATION_AFTER_EVALUATION') };
  return { page };
}

function dailyWindow(page, manifest, expected, autype, exactCount = false) {
  if (Date.parse(page.observed) < utcMillis(manifest.closedAt)) return { finding: issue('OBSERVATION_BEFORE_WINDOW_CLOSE') };
  const { rows } = page;
  if (rows.some(row => row.ktype !== 2 || row.autype !== autype || row.extended_time !== 0 || row.pred_side !== 0))
    return { finding: issue('DAILY_REQUEST_SELECTORS_MISMATCH') };
  if (rows.some(row => !sessionDate(row.market_date) || row.market_date > expected.at(-1) ||
      row.time_ms > utcMillis(manifest.closedAt)) ||
      new Set(rows.map(row => row.market_date)).size !== rows.length || new Set(rows.map(row => row.time_ms)).size !== rows.length)
    return { finding: issue('SESSION_DATES_INVALID_OR_AMBIGUOUS') };
  if (rows.length < expected.length || (exactCount && rows.length !== expected.length))
    return { finding: { ...issue('PAGE_DEPTH_MISMATCH'), rows: rows.length } };
  const ordered = [...rows].sort((a, b) => a.market_date.localeCompare(b.market_date)).slice(-expected.length);
  if (ordered.some((row, i) => row.market_date !== expected[i] || i > 0 && row.time_ms <= ordered[i - 1].time_ms))
    return { finding: issue('SESSION_WINDOW_MISMATCH') };
  return { ordered };
}

async function inspectHistory(read, symbol, manifest) {
  const file = manifest.history[symbol];
  if (!file) return { symbol, ...issue('HISTORY_PAGE_MISSING') };
  const { page, finding } = await loadPage(read, file, historyOperation, symbol, manifest.evaluatedAt);
  if (finding) return { symbol, ...finding };
  const { ordered, finding: mismatch } = dailyWindow(page, manifest, manifest.sessions, 1, true);
  if (mismatch) return { symbol, ...mismatch };
  if (ordered.some(row => !Number.isFinite(Number(row.close)) || Number(row.close) <= 0))
    return { symbol, ...issue('CLOSE_PRICE_UNAVAILABLE') };
  return { symbol, ...issue('REQUESTED_FORWARD_ADJUSTMENT_APPLICATION_UNCONFIRMED', 'REVIEW'),
    rows: ordered.length, requestedAdjustment: 'FORWARD', observedAt: page.observed,
    olderPageAvailable: !page.pagination.completed };
}

async function inspectVolume(read, manifest) {
  const { volume } = manifest;
  if (volume === null) return issue('AVERAGE_VOLUME_WINDOW_AND_PAGE_REQUIRED');
  const { file, symbol, sessions } = volume;
  const { page, finding } = await loadPage(read, file, historyOperation, symbol, manifest.evaluatedAt);
  if (finding) return { symbol, ...finding };
  const { ordered, finding: mismatch } = dailyWindow(page, manifest, manifest.sessions.slice(-sessions), 0);
  if (mismatch) return { symbol, ...mismatch };
  if (ordered.some(row => row.volume_precision !== 0 || !/^\d{1,20}$/.test(row.raw_volume) ||
      !/^\d{1,20}$/.test(row.volume ?? '') || BigInt(row.volume) !== BigInt(row.raw_volume)))
    return { symbol, ...issue('WHOLE_SHARE_VOLUME_UNPROVEN') };
  const total = ordered.reduce((sum, row) => sum + BigInt(row.raw_volume), 0n);
  return { symbol, ...issue('AVERAGE_VOLUME_CANDIDATE', 'REVIEW'), observedAt: page.observed,
    firstSession: ordered[0].market_date, lastSession: ordered.at(-1).market_date,
    averageDailyShares: { numerator: total.toString(), denominator: sessions } };
}

async function inspectSales(read, manifest) {
  if (manifest.sales === null) return issue('REPORTED_SALES_GROWTH_PAGE_REQUIRED');
  const { file, symbol } = manifest.sales;
  const { page, finding } = await loadPage(read, file, 'read.earnings-card', symbol, manifest.evaluatedAt);
  if (finding) return { symbol, ...finding };
  const [card] = page.rows;
  if (!['Q1', 'Q2', 'Q3', 'Q4'].includes(card.period))
    return { symbol, ...issue('QUARTERLY_EARNINGS_CARD_REQUIRED') };
  if (card.publish_time <= 0 || card.publish_time > Date.parse(page.observed))
    return { symbol, ...issue('EARNINGS_CARD_NOT_PUBLISHED_AT_OBSERVATION') };
  const revenue = card.indicators.find(row => row.indicator_type === 'OPERATING_REVENUE');
  if (!revenue || revenue.is_only_predict || !amount(revenue.actual_value) ||
      !amount(revenue.last_year_actual_value) || Number(revenue.last_year_actual_value) <= 0)
    return { symbol, ...issue('ACTUAL_OPERATING_REVENUE_YOY_UNAVAILABLE') };
  return { symbol, ...issue('OPERATING_REVENUE_YOY_CANDIDATE', 'REVIEW'), observedAt: page.observed,
    publishedAt: new Date(card.publish_time).toISOString(), fiscalYear: card.fiscal_year, quarter: card.period,
    operatingRevenueYoYPct: revenue.actual_yoy };
}

export async function reviewPlaybookSources(file) {
  const manifest = await readJson(file);
  validateManifest(manifest);
  const read = pageFile => readJson(resolve(dirname(file), pageFile));
  const history = [];
  for (const symbol of symbols) history.push(await inspectHistory(read, symbol, manifest));
  return { schema: 'playbook-source-report/v1', evidence: 'LOCAL_SAVED_EXPORTS',
    evaluatedAt: manifest.evaluatedAt, closedAt: manifest.closedAt,
    history: { requiredSymbols: symbols.length, requiredSessions: sessionsRequired,
      matchingWindows: history.filter(item => item.state === 'REVIEW').length, symbols: history },
    averageVolume: await inspectVolume(read, manifest), salesGrowth: await inspectSales(read, manifest),
    qualification: 'REVIEW_REQUIRED' };
}
