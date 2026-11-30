import test from 'node:test';
import assert from 'node:assert/strict';
import { describeMoomooSearchDiscovery } from 'agentic-gateway/connectors/moomoo-search-discovery';
import { marketPage, marketRestSpecs } from '../runtime/moomoo-market-rest.mjs';
import { searchDiscoveryTools } from '../src/moomoo-research-tools.mjs';
import { researchDisplaySchema } from '../src/research-display-schema.mjs';
import { readResearchPage } from '../src/research-page.mjs';

const at = Date.UTC(2026, 10, 24);
function gateway(operation, rows, decimals = rows.map(() => ({}))) {
  return { status: 'OK', request_id: 'search-discovery-page', ledger_revision: 3,
    provenance: { provider: 'local-search-discovery', source: 'PROVIDER', operation },
    data: { source: 'AUTHENTICATED_ADAPTER', at, rows, decimals } };
}
const communityRow = { id: 'community-1', community_type: 'FEED', title: 'Fixture AI discussion', publish_time: 1799999999000,
  url: 'https://example.com/community/1', cover_image: 'https://example.com/cover/1.png' };
const hotStockRows = [
  { code: 'US.TSLA', market: 'HK', name: 'Tesla', sc_name: '特斯拉', tc_name: '特斯拉', sec_type: 0 },
  { code: 'HK.00700', market: 'US', name: 'Tencent', sc_name: '腾讯控股', tc_name: '騰訊控股', sec_type: 'EQUITY' },
];
const hotTopicRow = { item_id: 'topic-1', text: 'Fixture trending topic', hot_value: '9007199254740993.1000', url_scheme: 'moomoo://topic/1' };

test('search-discovery display schemas follow Gateway descriptors, exact fields and row limits', () => {
  for (const [operation, tool] of Object.entries(searchDiscoveryTools)) {
    const descriptor = describeMoomooSearchDiscovery(tool), schema = researchDisplaySchema[operation];
    assert.deepEqual(schema.columns, Object.keys(descriptor.fields));
    assert.deepEqual(schema.decimalText ?? [], descriptor.decimal_text ?? []);
    assert.deepEqual(schema.text ?? [], descriptor.text ?? []);
    assert.deepEqual(schema.integers ?? [], descriptor.integers ?? []);
    assert.equal(schema.rowLimit, descriptor.row_limit ? descriptor.params[descriptor.row_limit.input].integer[1] : descriptor.series_limit);
    assert.ok(schema.units);
  }
  assert.equal(researchDisplaySchema['read.community-search'].rowLimit, 50);
  assert.equal(researchDisplaySchema['read.search-hot-stocks'].rowLimit, 50);
  assert.equal(researchDisplaySchema['read.search-hot-topics'].rowLimit, 100);
});

test('saved community search preserves exact text, URLs and Unix-millisecond clocks', async () => {
  const operation = 'read.community-search';
  const page = await readResearchPage(gateway(operation, [communityRow]));
  assert.deepEqual(page.rows, [communityRow]);
  assert.equal(page.rows[0].publish_time, 1799999999000);
  assert.equal(page.rows[0].url, 'https://example.com/community/1');
  assert.deepEqual((await readResearchPage(gateway(operation, []))).rows, []);
  for (const invalid of [
    { ...communityRow, community_type: 'USER' }, { ...communityRow, publish_time: -1 },
    { ...communityRow, publish_time: 1.5 }, { ...communityRow, publish_time: 8640000000000001 },
    { ...communityRow, publish_time: '1799999999000' }, { ...communityRow, url: 42 },
  ]) await assert.rejects(readResearchPage(gateway(operation, [invalid])), /invalid research result|community type|publication clock|precision/i);
  await assert.rejects(readResearchPage(gateway(operation, Array(51).fill(communityRow))), /invalid research result/i);
});

test('saved hot stocks preserve mixed security types and independent provider markets', async () => {
  const operation = 'read.search-hot-stocks';
  const page = await readResearchPage(gateway(operation, hotStockRows));
  assert.deepEqual(page.rows, hotStockRows);
  assert.equal(page.rows[0].market, 'HK');
  assert.equal(page.rows[0].code, 'US.TSLA');
  assert.equal(page.rows[0].sec_type, 0);
  assert.equal(page.rows[1].sec_type, 'EQUITY');
  assert.deepEqual((await readResearchPage(gateway(operation, []))).rows, []);
  for (const invalid of [
    { ...hotStockRows[0], code: 'bad symbol' }, { ...hotStockRows[0], sec_type: -1 },
    { ...hotStockRows[0], sec_type: 1.5 }, { ...hotStockRows[0], sec_type: 2147483648 },
    { ...hotStockRows[0], sec_type: 9007199254740993 }, { ...hotStockRows[0], sec_type: null },
  ]) await assert.rejects(readResearchPage(gateway(operation, [invalid])), /invalid research result|hot-stock symbol|security type|precision/i);
  await assert.rejects(readResearchPage(gateway(operation, Array(51).fill(hotStockRows[0]))), /invalid research result/i);
});

test('saved hot topics preserve exact heat text and URL-scheme text', async () => {
  const operation = 'read.search-hot-topics';
  const page = await readResearchPage(gateway(operation, [hotTopicRow]));
  assert.deepEqual(page.rows, [hotTopicRow]);
  assert.equal(page.rows[0].hot_value, '9007199254740993.1000');
  assert.deepEqual((await readResearchPage(gateway(operation, []))).rows, []);
  for (const invalid of [
    { ...hotTopicRow, item_id: 42 }, { ...hotTopicRow, text: null },
    { ...hotTopicRow, hot_value: 9007199254740993 }, { ...hotTopicRow, url_scheme: false },
  ]) await assert.rejects(readResearchPage(gateway(operation, [invalid])), /invalid research result|precision/i);
  await assert.rejects(readResearchPage(gateway(operation, Array(101).fill(hotTopicRow))), /invalid research result/i);
});

test('Gateway-projected search-discovery rows round-trip through the saved-result viewer without loss', async () => {
  const cases = [
    ['read.community-search', { keyword: 'AI chips', community_type: 'FEED', page_size: 1 },
      { ret_code: 0, data: { items: [communityRow] } }, [communityRow]],
    ['read.search-hot-stocks', { market: '1', count: 2 }, { ret_code: 0, data: { items: hotStockRows } }, hotStockRows],
    ['read.search-hot-topics', {}, { ret_code: 0, data: { items: [hotTopicRow] } }, [hotTopicRow]],
  ];
  for (const [operation, inputs, response, expected] of cases) {
    const projected = marketPage(marketRestSpecs[operation], inputs, JSON.stringify(response));
    const page = await readResearchPage(gateway(operation, projected.rows, projected.decimals));
    assert.deepEqual(page.rows, expected);
    assert.ok(page.rows.every(row => Object.values(row).every(value => value === null || ['string', 'number', 'boolean'].includes(typeof value))));
    assert.deepEqual(JSON.parse(JSON.stringify(page.rows)), page.rows);
  }
});
