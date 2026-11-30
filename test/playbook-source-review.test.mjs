import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { marketPage, marketRestSpecs } from '../runtime/moomoo-market-rest.mjs';
import { reviewPlaybookSources } from '../scripts/playbook-source-review.mjs';
import { auditSnapshot } from '../src/local-audit.mjs';
import { playbookFixture, playbookFixtureHistory } from '../src/playbook-fixture.mjs';

const { sessions, closedAt, series } = playbookFixtureHistory();
const evaluatedAt = '2026-11-19T15:00:00Z';
const observed = Date.parse('2026-11-19T14:59:00Z');
const historyOperation = 'read.candle-history';
const salesOperation = 'read.earnings-card';
const target = 'US.FIXTURE';

function savedPage(operation, symbol, inputs, data, pagination) {
  const native = marketPage(marketRestSpecs[operation], { symbol, ...inputs },
    JSON.stringify({ ret_code: 0, data, ...(pagination && { pagination }) }));
  return { status: 'OK', ledger_revision: 1, provenance: { provider: 'local-moomoo-fixture', operation, source: 'PROVIDER' },
    data: { source: 'AUTHENTICATED_ADAPTER', at: observed, market: { symbol }, ...native } };
}

function candlePage(symbol, days = sessions, autype = 1, volumes = []) {
  return savedPage(historyOperation, symbol, { ktype: 2, autype, end: sessions.at(-1), count: days.length },
    { volume_precision: 0, kline_list: days.map((day, i) => ({
      code: symbol, time_key: Date.parse(day + 'T05:00:00Z'), date: Number(day.replaceAll('-', '')),
      open: '24', high: '26', low: '23', close: '25.0000', volume: volumes[i] ?? '1000000', turnover: '25000000',
    })) }, { has_more: false });
}

function earningsPage(indicator = {}, overrides = {}) {
  return savedPage(salesOperation, target, {}, { fiscal_year: 2026, period: 'Q3', currency_code: 'USD',
    publish_time: Date.parse('2026-11-10T21:00:00Z'), publish_type: 'AFTER_HOURS',
    scheme: 'https://example.com/fixture', highlights_content: '', performance_insights: [], indicators: [
      { indicator_type: 'OPERATING_REVENUE', actual_value: '125', actual_yoy: '25.0000', predict_value: '126',
        predict_yoy: '26.0000', last_year_actual_value: '100', surprise_diff: '-1', surprise_pct: '-0.79365',
        surprise_label: 'MISS', is_only_predict: false, ...indicator },
    ], ...overrides });
}

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'trading-pb11-'));
  t.after(() => rm(directory, { force: true, recursive: true }));
  const write = (file, data) => writeFile(join(directory, file), JSON.stringify(data));
  const file = join(directory, 'manifest.json');
  const manifest = { schema: 'playbook-source-review/v1', evaluatedAt, closedAt, sessions, history: {}, volume: null, sales: null };
  const run = async () => {
    await write('manifest.json', manifest);
    return reviewPlaybookSources(file);
  };
  return { manifest, write, file, run };
}

test('PB11 examines one 260-row Gateway projection per required symbol and keeps adjustment application unresolved', async t => {
  const { manifest, write, file, run } = await fixture(t);
  for (const symbol of Object.keys(series).map(symbol => 'US.' + symbol)) {
    const name = symbol + '.json';
    manifest.history[symbol] = name;
    await write(name, candlePage(symbol, sessions.slice().reverse()));
  }
  const fetch = t.mock.method(globalThis, 'fetch', () => { throw Error('Unexpected network access'); });
  const report = await run();
  assert.equal(fetch.mock.callCount(), 0);
  assert.equal(report.history.requiredSymbols, 13);
  assert.equal(report.history.requiredSessions, 260);
  assert.equal(report.history.matchingWindows, 13);
  assert.ok(report.history.symbols.every(symbol => symbol.rows === 260 && symbol.requestedAdjustment === 'FORWARD' &&
    symbol.state === 'REVIEW' && symbol.reason === 'REQUESTED_FORWARD_ADJUSTMENT_APPLICATION_UNCONFIRMED'));
  assert.equal(report.qualification, 'REVIEW_REQUIRED');
  assert.equal(report.averageVolume.reason, 'AVERAGE_VOLUME_WINDOW_AND_PAGE_REQUIRED');
  assert.equal(report.salesGrowth.reason, 'REPORTED_SALES_GROWTH_PAGE_REQUIRED');

  const cli = spawnSync(process.execPath, ['scripts/audit.mjs', '--playbook-pb11', file], {
    cwd: new URL('..', import.meta.url), encoding: 'utf8', timeout: 10000,
  });
  assert.equal(cli.status, 0, cli.stderr);
  assert.deepEqual(JSON.parse(cli.stdout), report);
});

test('history rejects wrong symbols, selector drift, short or misaligned sessions and future evidence', async t => {
  const { manifest, write, run } = await fixture(t);
  manifest.history['US.SPY'] = 'history.json';
  const candidate = () => candlePage('US.SPY');
  const cases = [
    ['OPERATION_OR_SYMBOL_MISMATCH', candlePage('US.OTHER')],
    ['DAILY_REQUEST_SELECTORS_MISMATCH', candlePage('US.SPY', sessions, 0)],
    ['DAILY_REQUEST_SELECTORS_MISMATCH', candlePage('US.SPY', sessions, 2)],
    ['PAGE_DEPTH_MISMATCH', candlePage('US.SPY', sessions.slice(1))],
    ['SESSION_WINDOW_MISMATCH', candlePage('US.SPY', ['2025-11-01', ...sessions.slice(1)])],
  ];
  const future = candidate();
  future.data.at = Date.parse(evaluatedAt) + 1;
  cases.push(['OBSERVATION_AFTER_EVALUATION', future]);
  const beforeClose = candidate();
  beforeClose.data.at = Date.parse(closedAt) - 1;
  cases.push(['OBSERVATION_BEFORE_WINDOW_CLOSE', beforeClose]);
  const ambiguous = candidate();
  ambiguous.data.rows[0].market_date = ambiguous.data.rows[1].market_date;
  cases.push(['SESSION_DATES_INVALID_OR_AMBIGUOUS', ambiguous]);
  for (const [reason, page] of cases) {
    await write('history.json', page);
    const report = await run();
    assert.equal(report.history.matchingWindows, 0);
    assert.equal(report.history.symbols[0].reason, reason);
    assert.equal(report.history.symbols[1].reason, 'HISTORY_PAGE_MISSING');
  }
});

test('volume candidate uses the explicit latest window, raw whole shares and exact arithmetic', async t => {
  const { manifest, write, run } = await fixture(t);
  manifest.volume = { symbol: target, sessions: 2, file: 'volume.json' };
  await write('volume.json', candlePage(target, sessions.slice(-3), 0, ['9', '9007199254740993', '1000000']));
  const report = await run();
  assert.equal(report.averageVolume.state, 'REVIEW');
  assert.equal(report.averageVolume.firstSession, sessions.at(-2));
  assert.deepEqual(report.averageVolume.averageDailyShares, { numerator: '9007199255740993', denominator: 2 });
  const scaled = candlePage(target, sessions.slice(-2), 0);
  scaled.data.rows[0].volume_precision = 2;
  scaled.data.rows[0].volume = '10000';
  await write('volume.json', scaled);
  assert.equal((await run()).averageVolume.reason, 'WHOLE_SHARE_VOLUME_UNPROVEN');
  await write('volume.json', candlePage(target, sessions.slice(-2), 1));
  assert.equal((await run()).averageVolume.reason, 'DAILY_REQUEST_SELECTORS_MISMATCH');
  manifest.volume.sessions = 0;
  await assert.rejects(run(), /explicit session count/);
});

test('sales candidate preserves published quarterly operating revenue YoY and rejects forecasts and future publication', async t => {
  const { manifest, write, run } = await fixture(t);
  manifest.sales = { symbol: target, file: 'sales.json' };
  await write('sales.json', earningsPage());
  const report = await run();
  assert.equal(report.salesGrowth.state, 'REVIEW');
  assert.equal(report.salesGrowth.operatingRevenueYoYPct, '25.0000');
  assert.equal(report.salesGrowth.publishedAt, '2026-11-10T21:00:00.000Z');
  for (const [reason, page] of [
    ['ACTUAL_OPERATING_REVENUE_YOY_UNAVAILABLE', earningsPage({ is_only_predict: true, surprise_label: 'NONE' })],
    ['ACTUAL_OPERATING_REVENUE_YOY_UNAVAILABLE', earningsPage({ last_year_actual_value: '0' })],
    ['ACTUAL_OPERATING_REVENUE_YOY_UNAVAILABLE', earningsPage({ actual_value: '--' })],
    ['ACTUAL_OPERATING_REVENUE_YOY_UNAVAILABLE', earningsPage({ indicator_type: 'BASIC_EPS' })],
    ['EARNINGS_CARD_NOT_PUBLISHED_AT_OBSERVATION', earningsPage({}, { publish_time: observed + 1 })],
    ['QUARTERLY_EARNINGS_CARD_REQUIRED', earningsPage({}, { period: 'FY' })],
  ]) {
    await write('sales.json', page);
    assert.equal((await run()).salesGrowth.reason, reason);
  }
});

test('missing factor evidence remains UNKNOWN for PB-C03 without a new stock-screen mapping', async () => {
  const base = JSON.parse(await readFile(new URL('../src/audit-fixture.json', import.meta.url)));
  const input = await playbookFixture(base, 'cloud');
  const facts = input.playbook.facts[input.tickets[0].ticket_id];
  delete facts.averageVolume;
  let [decision] = (await auditSnapshot(input)).decisions;
  assert.deepEqual(decision.preOrder.checks['PB-C03'], { state: 'UNKNOWN', reason: 'UNIVERSE_FACTORS_MISSING' });
  facts.averageVolume = 1_200_000;
  delete facts.salesGrowthPct;
  [decision] = (await auditSnapshot(input)).decisions;
  assert.deepEqual(decision.preOrder.checks['PB-C03'], { state: 'UNKNOWN', reason: 'UNIVERSE_GROWTH_OR_ALTERNATIVE_MISSING' });
});
