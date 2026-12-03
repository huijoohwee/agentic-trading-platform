import { chooseDropdown } from './dropdown-browser.mjs';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import catalog from 'agentic-gateway/connectors/moomoo-catalog.json' with { type: 'json' };
import { providerCoverageForCatalog, mappedReads } from '../src/provider-coverage.mjs';

const providerCoverage = providerCoverageForCatalog(catalog);

async function downloadView(page, view, label) {
  await view.getByRole('button', { name: 'Export view' }).click();
  const download = page.waitForEvent('download');
  await view.getByRole('button', { name: label, exact: true }).click();
  const file = await download;
  assert.equal(await file.failure(), null);
  return readFile(await file.path(), 'utf8');
}

export async function verifyRouteViews(page) {
  const coverageLink = page.getByRole('navigation', { name: 'Trading tools' }).getByRole('link', { name: 'OpenAPI coverage' });
  await coverageLink.click();
  await page.waitForURL('**/coverage.html');
  assert.equal(await coverageLink.getAttribute('aria-current'), 'page');
  await page.getByRole('heading', { level: 1, name: 'Moomoo OpenAPI coverage', exact: true }).waitFor();
  assert.equal(await page.locator('main [data-agentic-base-dashboard-layout]').count(), 1);
  assert.equal(await page.locator('#journal, #ticket').count(), 0);
  const dictionaries = page.getByRole('navigation', { name: 'Naming dictionaries' });
  for (const [area, name] of [['quote', 'Quotes'], ['trading', 'Securities trading'], ['crypto_trading', 'Crypto trading']]) {
    const source = dictionaries.getByRole('link', { name, exact: true });
    assert.equal(await source.getAttribute('href'), 'https://open.moomoo.com/api/' + area + '/naming-dictionary');
  }
  const routes = page.locator('#coverage-routes');
  const layout = routes.getByRole('button', { name: 'View layout' });
  const records = JSON.parse(await downloadView(page, routes, 'JSON'));
  assert.equal(records.rows.length, 389);
  assert.equal(records.columns[0], 'Route or tool');
  const csv = await downloadView(page, page.locator('#coverage-market-queries'), 'CSV');
  const snapshot = await readFile(new URL('../qualification/moomoo/outstanding-market-queries.csv', import.meta.url), 'utf8');
  assert.equal(csv.replaceAll('\r\n', '\n'), snapshot.replaceAll('\r\n', '\n'));
  const family = page.locator('#coverage-families'), reference = page.locator('#coverage-references');
  const operations = ['read.catalog', 'read.candles', 'read.ticker', 'read.depth', 'read.tape', 'read.candle-history'];
  const firstCell = family.getByRole('row').filter({ hasText: 'Realtime quotes, history, book and tape' }).getByRole('cell').nth(3);
  await firstCell.locator('code').first().waitFor();
  assert.deepEqual(await firstCell.locator('code').allTextContents(), operations);
  assert.equal(await firstCell.textContent(), operations.join(', '));
  await firstCell.click();
  assert.deepEqual(await family.getByRole('region', { name: 'Selected family evidence' }).locator('dd code').allTextContents(), operations);
  await family.getByRole('columnheader', { name: 'Mapped reads' }).waitFor();
  await reference.getByRole('cell', { name: '/', exact: true }).click();
  await reference.getByText('This catalog reference lists no routes.').waitFor();
  const hashCell = reference.getByRole('cell', { name: /^[A-Fa-f0-9]{64}$/ }).first();
  assert(await hashCell.locator('span').first().evaluate(el =>
    el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1));

  for (const grid of [
    { id: 'references', count: 109, cell: '/', record: /Card: \/api-reference$/, evidence: 'Selected reference evidence', link: '/api-reference' },
    { id: 'families', count: providerCoverage.length, cell: 'Earnings calendar', record: /Card: Earnings calendar$/, evidence: 'Selected family evidence', link: 'api/quote/calendar/earnings-calendar.md' },
  ]) {
    const surface = page.locator('#coverage-' + grid.id);
    await surface.getByText(grid.count + ' matching ' + grid.id, { exact: true }).waitFor();
    await surface.getByRole('cell', { name: grid.cell, exact: true }).first().waitFor();
    const choose = surface.getByLabel('View layout');
    await chooseDropdown(choose, 'multiDimensional');
    await surface.getByRole('cell', { name: String(grid.count), exact: true }).first().waitFor();
    if (grid.id === 'families') {
      await chooseDropdown(surface.getByLabel('Count', { exact: true }), { label: 'Distinct mapped reads' });
      await surface.getByRole('cell', { name: String(mappedReads(providerCoverage).length), exact: true }).first().waitFor();
    }
    await surface.getByRole('button', { name: /Current table orientation/ }).click();
    await chooseDropdown(choose, 'kanban');
    const card = surface.getByRole('button', { name: grid.record });
    if (grid.id === 'families') await card.locator('code').filter({ hasText: /^read\.calendar$/ }).waitFor();
    await card.click();
    const details = surface.getByRole('region', { name: grid.evidence });
    await details.getByRole('link', { name: grid.link, exact: true }).waitFor();
    assert.match(await details.textContent(), /SHA-256 [a-f0-9]{64}/);
    await chooseDropdown(choose, 'table');
  }
  await family.getByRole('button', { name: 'Search families' }).click();
  const familySearch = family.getByRole('searchbox', { name: 'Feature family', exact: true });
  await familySearch.fill('Stock buybacks');
  await family.getByText('1 matching family', { exact: true }).waitFor();
  const buybackRow = family.getByRole('row').filter({ hasText: 'Stock buybacks' });
  await buybackRow.waitFor();
  const buybacks = buybackRow.getByRole('cell').nth(3);
  await buybacks.locator('code').first().waitFor();
  assert.deepEqual(await buybacks.locator('code').allTextContents(), ['read.stock-buybacks']);
  await buybacks.click();
  assert.deepEqual(await family.getByRole('region', { name: 'Selected family evidence' }).locator('dd code').allTextContents(), ['read.stock-buybacks']);
  await familySearch.fill('Dividend statistics');
  await family.getByText('1 matching family', { exact: true }).waitFor();
  const dividendRow = family.getByRole('row').filter({ hasText: 'Dividend statistics' });
  await dividendRow.waitFor();
  const dividends = dividendRow.getByRole('cell').nth(3);
  await dividends.locator('code').first().waitFor();
  assert.deepEqual(await dividends.locator('code').allTextContents(), ['read.dividend-statistics']);
  await dividends.click();
  assert.deepEqual(await family.getByRole('region', { name: 'Selected family evidence' }).locator('dd code').allTextContents(), ['read.dividend-statistics']);
  for (const [name, operations] of [
    ['Earnings card', ['read.earnings-card']],
    ['Japan fiscal performance progress and revisions', ['read.jp-performance-progress', 'read.jp-performance-revised']],
    ['Owner plate', ['read.owner-plate']],
    ['Realtime intraday rt-data', ['read.rt-data']],
    ['Market snapshot batch', ['read.market-snapshot']],
    ['Indicator backtest and polarity', ['read.indicator-backtest', 'read.indicator-polarity']],
    ['Macro indicator directory', ['read.macro', 'read.economic-calendar', 'read.economic-calendar-hot', 'read.economic-calendar-search']],
    ['Historical valuation ratios', ['read.valuation', 'read.plate-stocks']],
  ]) {
    await familySearch.fill(name);
    await family.getByText('1 matching family', { exact: true }).waitFor();
    const row = family.getByRole('row').filter({ hasText: name }), reads = row.getByRole('cell').nth(3);
    await reads.locator('code').first().waitFor();
    assert.deepEqual(await reads.locator('code').allTextContents(), operations);
    await reads.click();
    assert.deepEqual(await family.getByRole('region', { name: 'Selected family evidence' }).locator('dd code').allTextContents(), operations);
  }
  await familySearch.fill('ARK market research');
  await family.getByText('1 matching family', { exact: true }).waitFor();
  const arkRow = family.getByRole('row').filter({ hasText: 'ARK market research' });
  await arkRow.waitFor();
  const ark = arkRow.getByRole('cell').nth(3);
  await ark.locator('code').first().waitFor();
  assert.deepEqual(await ark.locator('code').allTextContents(), providerCoverage.find(entry => entry.id === 'ark-market-research').operations);
  await routes.getByText('389 matching routes', { exact: true }).waitFor();
  await routes.getByRole('table', { name: 'Routes table', exact: true }).locator('tbody tr').last().scrollIntoViewIfNeeded();
  await chooseDropdown(layout, 'multiDimensional');
  const matrix = routes;
  for (const total of ['258', '107', '24', '389']) await matrix.getByRole('cell', { name: total, exact: true }).first().waitFor();
  await matrix.getByRole('button', { name: /Current table orientation/ }).click();
  await matrix.getByText('389', { exact: true }).first().waitFor();
  const counts = JSON.parse(await downloadView(page, routes, 'JSON'));
  assert.equal(counts.columns[0], 'Field');
  assert.equal(counts.rows.at(-1).at(-1), 389);
  await chooseDropdown(layout, 'kanban');
  const markdown = await downloadView(page, routes, 'Markdown');
  assert.equal(markdown.trimEnd().split('\n').length, records.rows.length + 2);
  const board = routes.getByRole('region', { name: 'Routes by disposition', exact: true });
  await board.getByRole('heading', { name: /offline replay.*24/ }).waitFor();
  assert.equal(await board.locator('[data-base-card]').count(), 389);
  await routes.getByRole('button', { name: 'Filter routes' }).click();
  await chooseDropdown(routes.getByLabel('Transport', { exact: true }), 'Push');
  await routes.getByText('24 matching routes').waitFor();
  const filtered = JSON.parse(await downloadView(page, routes, 'JSON'));
  assert.equal(filtered.rows.length, 24);
  assert.ok(filtered.rows.every(cells => cells[1] === 'Push'));

  await board.getByRole('heading', { name: /offline replay.*24/ }).waitFor();
  await board.getByRole('heading', { name: /Ungrouped.*0/ }).waitFor();
  assert.equal(await board.getByRole('heading').count(), 2);
  await board.locator('[data-base-card]').first().click();
  await routes.getByRole('region', { name: 'Selected route evidence' }).getByRole('link').first().waitFor();
  await chooseDropdown(routes.getByLabel('Transport', { exact: true }), 'All');
  await chooseDropdown(layout, 'table');
  await routes.getByRole('button', { name: 'Search routes' }).click();
  await routes.getByRole('searchbox', { name: 'Route or tool', exact: true }).fill('quote_stock_quote');
  await routes.getByRole('cell', { name: 'quote_stock_quote', exact: true }).click();
  await routes.getByText('quote:read · Desktop and hosted captures').waitFor();
  await routes.getByText('POST /api/v1.0/quote/stock-quote', { exact: true }).last().waitFor();
  const fields = page.locator('#coverage-fields'), routeDetail = routes.getByRole('region', { name: 'Selected route evidence' });
  await routeDetail.getByRole('link', { name: 'View fields for quote_stock_quote', exact: true }).click();
  await fields.getByText('23 matching fields', { exact: true }).waitFor();
  await fields.getByRole('cell', { name: 'code_list', exact: true }).click();
  const fieldDetail = fields.getByRole('region', { name: 'Selected field evidence' });
  await fieldDetail.getByText('Minimum items 1 · Maximum items 400', { exact: true }).waitFor();
  await fieldDetail.getByRole('link', { name: 'MCP · quote_stock_quote', exact: true }).click();
  await routes.locator('tr[aria-selected=true]:focus').getByRole('cell', { name: 'quote_stock_quote', exact: true }).waitFor();
  await routeDetail.getByRole('heading', { name: 'quote_stock_quote', exact: true }).waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  await routes.getByRole('searchbox', { name: 'Route or tool', exact: true }).fill('/rt-ticker');
  await routes.getByRole('cell', { name: 'GET /api/v1.0/quote/{symbol}/rt-ticker', exact: true }).click();
  await routes.getByText('quote:read · Signed local market REST fixture').waitFor();
  await routes.getByRole('searchbox', { name: 'Route or tool', exact: true }).fill('financials/revenue-breakdown');
  await routes.getByRole('cell', { name: 'GET /api/v1.0/quote/{symbol}/financials/revenue-breakdown', exact: true }).click();
  await routes.getByText('quote:read · Signed local market REST fixture').waitFor();
  for (const slug of ['earnings-card', 'jp-performance-progress', 'jp-performance-revised']) {
    const rest = 'GET /api/v1.0/quote/{symbol}/financials/' + slug;
    await routes.getByRole('searchbox', { name: 'Route or tool', exact: true }).fill(slug);
    await routes.getByRole('cell', { name: rest, exact: true }).click();
    await routes.getByText('quote:read · Signed local market REST fixture').waitFor();
  }
  for (const [slug, evidence] of [
    ['earnings-price-history', 'Signed local earnings-price-history MCP fixture'],
    ['earnings-price-move', 'Signed local earnings-price-move MCP fixture'],
  ]) {
    const rest = 'GET /api/v1.0/quote/{symbol}/financials/' + slug;
    const tool = 'quote_financials_' + slug.replaceAll('-', '_');
    await routes.getByRole('searchbox', { name: 'Route or tool', exact: true }).fill(slug);
    await routes.getByRole('cell', { name: rest, exact: true }).click();
    await routes.getByText('quote:read · Signed local market REST fixture').waitFor();
    await routes.getByRole('searchbox', { name: 'Route or tool', exact: true }).fill(tool);
    await routes.getByRole('cell', { name: tool, exact: true }).click();
    await routes.getByText('quote:read · ' + evidence).waitFor();
  }
  await routes.getByRole('searchbox', { name: 'Route or tool', exact: true }).fill('owner-plate');
  await routes.getByRole('cell', { name: 'GET /api/v1.0/quote/{symbol}/owner-plate', exact: true }).click();
  await routes.getByText('quote:read · Signed local market REST fixture').waitFor();
  await routes.getByRole('searchbox', { name: 'Route or tool', exact: true }).fill('quote_owner_plate');
  await routes.getByRole('cell', { name: 'quote_owner_plate', exact: true }).click();
  await routes.getByText('quote:read · Signed local owner-plate MCP fixture').waitFor();
  for (const [label, evidence] of [
    ['GET /api/v1.0/quote/{symbol}/rt-data', 'Signed local market REST fixture'],
    ['quote_rt_data', 'Signed local rt-data MCP fixture'],
  ]) {
    await routes.getByRole('searchbox', { name: 'Route or tool', exact: true }).fill(label);
    await routes.getByRole('cell', { name: label, exact: true }).click();
    await routes.getByText('quote:read · ' + evidence).waitFor();
    await routeDetail.getByText('Current-day session sections with exact OHLC and turnover decimal text, millisecond point clocks, raw integer volume, volume precision and exact scaled volume; at most 24 unique sections, 5000 points per section and 12000 total points; empty sections and results preserved', { exact: true }).waitFor();
  }
  for (const [label, evidence] of [
    ['POST /api/v1.0/quote/snapshot', 'Signed local market REST fixture'],
    ['quote_market_snapshot', 'Signed local market-snapshot MCP fixture'],
  ]) {
    await routes.getByRole('searchbox', { name: 'Route or tool', exact: true }).fill(label);
    await routes.getByRole('cell', { name: label, exact: true }).click();
    await routes.getByText('quote:read · ' + evidence).waitFor();
    await routeDetail.getByText('1–400 unique requested symbols; exact decimal and integer text; nested futures and event-contract objects plus legacy top-level futures fields; empty and partial valid results preserved; duplicate or unrequested rows refused', { exact: true }).waitFor();
  }
  for (const slug of ['indicator-backtest', 'indicator-polarity']) {
    const rest = 'GET /api/v1.0/quote/{symbol}/' + slug;
    await routes.getByRole('searchbox', { name: 'Route or tool', exact: true }).fill(slug);
    await routes.getByRole('cell', { name: rest, exact: true }).click();
    await routes.getByText('quote:read · Signed local market REST fixture').waitFor();
    await routeDetail.getByText(slug === 'indicator-backtest'
      ? 'Input-bound symbol, indicator ID, effective polarity and period; nonnegative occurrence counts; exact decimal percentage text'
      : 'Input-bound symbol and period; exact decimal score text; millisecond update clock; at most 15 unique indicator items and at most 600 exact decimal values per item', { exact: true }).waitFor();
  }
  for (const [route, tool, evidence] of [
    ['GET /api/v1.0/quote/valuation/plate-stocks', 'quote_valuation_plate_stock_list', 'Signed local plate-stocks MCP fixture'],
    ['GET /api/v1.0/quote/economic-calendar/hot', 'quote_economic_calendar_hot', 'Signed local economic-calendar-hot MCP fixture'],
    ['GET /api/v1.0/quote/economic-calendar/search', 'quote_economic_calendar_search', 'Signed local economic-calendar-search MCP fixture'],
  ]) {
    await routes.getByRole('searchbox', { name: 'Route or tool', exact: true }).fill(route);
    await routes.getByRole('cell', { name: route, exact: true }).click();
    await routes.getByText('quote:read · Signed local market REST fixture').waitFor();
    await routes.getByRole('searchbox', { name: 'Route or tool', exact: true }).fill(tool);
    await routes.getByRole('cell', { name: tool, exact: true }).click();
    await routes.getByText('quote:read · ' + evidence).waitFor();
  }
  await routes.getByRole('searchbox', { name: 'Route or tool', exact: true }).fill('news_search');
  await routes.getByRole('cell', { name: 'news_search', exact: true }).click();
  await routes.getByText('review news access · Signed local MCP research fixture').waitFor();
  await chooseDropdown(routes.getByRole('button', { name: 'Disposition', exact: true }), 'excluded');
  await routes.getByText('No matching routes').waitFor();
  await routes.getByRole('searchbox', { name: 'Route or tool', exact: true }).fill('trading_order_place');
  await routes.getByRole('cell', { name: 'trading_order_place', exact: true }).waitFor();

  // A document link can reach a route even while the routes view excludes it.
  const doc = '/api/quote/basic-data/search-hot-stocks', get = 'GET /api/v1.0/quote/search-hot-stocks';
  await reference.getByRole('button', { name: 'Search references' }).click();
  await reference.getByRole('searchbox').fill(doc);
  await reference.getByRole('cell', { name: doc, exact: true }).click();
  const refDetail = reference.getByRole('region', { name: 'Selected reference evidence' });
  await refDetail.getByRole('link', { name: get, exact: true }).click();
  await routes.locator('tr[aria-selected=true]:focus').getByRole('cell', { name: get, exact: true }).waitFor();
  assert.equal(new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('route'), 'REST ' + get);
  await routeDetail.getByRole('link', { name: doc, exact: true }).click();
  await reference.getByRole('row', { name: 'Data row: ' + doc, selected: true }).waitFor();
  await page.goBack();
  await routes.locator('tr[aria-selected=true]:focus').getByRole('cell', { name: get, exact: true }).waitFor();
  assert.equal(new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('route'), 'REST ' + get);

  const cancel = 'DELETE /api/v1/crypto/accounts/{acc_id}/orders/{order_id}', tool = 'crypto_account_cancel_order';
  await routes.getByRole('searchbox').fill(cancel);
  await routes.getByRole('cell', { name: cancel, exact: true }).click();
  const forward = routeDetail.locator('a[href^="#provider-coverage?fields="]');
  await fields.getByRole('table', { name: 'HTTP fields table', exact: true }).waitFor();
  assert.deepEqual(await fields.locator('tbody tr td:first-child code').allTextContents(), ['acc_id', 'orderId', 'req_id']);
  await forward.click();
  await fields.getByText('3 matching fields', { exact: true }).waitFor();
  await fields.getByRole('cell', { name: 'orderId', exact: true }).click();
  await fieldDetail.getByText(tool + ' · Path · string · Required', { exact: true }).waitFor();
  const fieldUrl = page.url();
  await fieldDetail.getByRole('link', { name: 'REST · ' + cancel, exact: true }).click();
  await routes.getByRole('row', { name: 'Data row: ' + cancel, selected: true }).waitFor();
  await routeDetail.getByText('trade:write · Live effect excluded', { exact: true }).waitFor();

  const bookmark = await page.context().newPage();
  try {
    await bookmark.goto(page.url());
    const linkedFields = bookmark.locator('#coverage-fields');
    await linkedFields.scrollIntoViewIfNeeded();
    await linkedFields.getByText('3 matching fields', { exact: true }).waitFor();
    assert.deepEqual(await linkedFields.locator('tbody tr td:first-child code').allTextContents(), ['acc_id', 'orderId', 'req_id']);
    const oldFieldUrl = new URL('./', fieldUrl);
    oldFieldUrl.hash = new URL(fieldUrl).hash;
    await bookmark.goto(oldFieldUrl.href);
    await bookmark.waitForURL(fieldUrl);
    const restored = bookmark.locator('#coverage-fields');
    await restored.getByRole('row', { name: 'Data row: orderId', selected: true }).waitFor();
    await chooseDropdown(restored.getByRole('button', { name: 'View layout' }), 'multiDimensional');
    await restored.getByRole('cell', { name: '3', exact: true }).first().waitFor();
    await chooseDropdown(restored.getByLabel('Tool', { exact: true }), 'All');
    await restored.getByRole('cell', { name: '1568', exact: true }).first().waitFor();
    await chooseDropdown(restored.getByRole('button', { name: 'View layout' }), 'table');
    const fieldRows = restored.locator('tbody tr');
    await fieldRows.last().scrollIntoViewIfNeeded();
    assert.equal(await fieldRows.count(), 1568);
    await chooseDropdown(restored.getByRole('button', { name: 'View layout' }), 'kanban');
    await restored.getByText('1568 matching fields', { exact: true }).waitFor();
    const fieldCards = restored.locator('[data-base-card]');
    await fieldCards.last().scrollIntoViewIfNeeded();
    assert.equal(await fieldCards.count(), 1568);
  } finally { await bookmark.close(); }
  const report = page.locator('#coverage-market-queries');
  await report.getByText('238 matching queries', { exact: true }).waitFor();
  const reportLayout = report.getByLabel('View layout');
  await chooseDropdown(reportLayout, 'multiDimensional');
  for (const value of ['238', '186', '52']) await report.getByRole('cell', { name: value, exact: true }).first().waitFor();
  await chooseDropdown(reportLayout, 'kanban');
  await report.getByRole('button', { name: 'Search queries' }).click();
  await report.getByRole('searchbox').fill('quote_history_kline');
  await report.getByRole('button', { name: 'Card: quote_history_kline', exact: true }).click();
  const queryDetail = report.getByRole('region', { name: 'Selected query evidence' });
  assert.equal(await queryDetail.locator('dt').count(), 17);
  await queryDetail.getByText('Signed local historical-candle MCP fixture', { exact: true }).waitFor();
  await queryDetail.getByRole('link', { name: 'Open provider route' }).click();
  await routes.locator('tr[aria-selected=true]').getByRole('cell', { name: 'quote_history_kline', exact: true }).waitFor();
  await chooseDropdown(reportLayout, 'table');
  await report.getByRole('searchbox').fill('');

}
