import test from 'node:test';
import assert from 'node:assert/strict';
import { marketRestRoutes, describeMoomooRtData } from 'agentic-gateway/connectors/moomoo-market-rest';
import { marketPage, marketRestSpecs, requiresMarketRest } from '../runtime/moomoo-market-rest.mjs';
import { researchMapping } from '../runtime/moomoo-research.mjs';
import { researchDisplaySchema } from '../src/research-display-schema.mjs';
import { readResearchPage } from '../src/research-page.mjs';

const symbol = 'HK.00700', at = Date.UTC(2026, 10, 24);
const operation = 'read.rt-data', spec = marketRestSpecs[operation], descriptor = describeMoomooRtData();
const point = (time = 1780450200000, rawVolume = 1355500, volume = '1355.500') => ({ time,
  open: '484.000000000000000001', high: '484.500000000000000001', low: '483.750000000000000001',
  cur_price: '484.125000000000000001', raw_volume: rawVolume, volume, turnover: '656062000.000000000000000001' });
const section = (tradeSection = 'MORNING', pointList = [point()], precision = 3) => ({ symbol,
  request_section: 'NORMAL', code: symbol, name: 'TENCENT', sc_name: '腾讯控股', tc_name: '騰訊控股',
  trade_section: tradeSection, last_close: '481.600000000000000001', point_list: pointList, volume_precision: precision });
function gateway(rows, binding = symbol) {
  return { status: 'OK', request_id: 'fixture-rt-data', ledger_revision: 2,
    provenance: { provider: 'local-test', source: 'PROVIDER', operation },
    data: { source: 'AUTHENTICATED_ADAPTER', at, rows, decimals: rows.map(() => ({})),
      ...(binding === undefined ? {} : { market: { symbol: binding } }) } };
}
const open = (rows, binding = symbol) => readResearchPage(gateway(rows, binding));

test('rt-data REST and display schemas follow the pinned Gateway route and descriptor', () => {
  assert.equal(spec.method + ' ' + spec.path, marketRestRoutes[spec.tool]);
  assert.equal(requiresMarketRest(operation, spec.tool), false);
  assert.equal(Object.hasOwn(researchMapping.operations, operation), false);
  const schema = researchDisplaySchema[operation];
  assert.deepEqual(schema.columns, Object.keys(descriptor.fields));
  assert.deepEqual(schema.optional, descriptor.optional);
  assert.deepEqual(schema.text, descriptor.text);
  assert.deepEqual(schema.integers, descriptor.integers);
  assert.deepEqual(schema.decimalText, descriptor.decimal_text);
  assert.equal(schema.rowLimit, 24);
  assert.equal(schema.nested.point_list.rowLimit, 5000);
  assert.deepEqual(schema.nested.point_list.integers, ['time', 'raw_volume']);
  assert.deepEqual(schema.nested.point_list.decimalText, ['open', 'high', 'low', 'cur_price', 'volume', 'turnover']);
  const wire = JSON.stringify({ ret_code: 0, data: { volume_precision: 3, section_list: [{
    code: symbol, name: 'TENCENT', trade_section: 'MORNING', last_close: 481.6,
    point_list: [{ time: 1780450200000, open: 484, high: 484, low: 484, cur_price: 484,
      volume: 1355500, turnover: 656062000 }] }] } });
  const projected = marketPage(spec, { symbol }, wire).rows;
  assert.equal(projected.length, 1);
  assert.equal(projected[0].last_close, '481.6');
  assert.equal(projected[0].point_list[0].cur_price, '484');
  assert.equal(projected[0].point_list[0].raw_volume, 1355500);
  assert.equal(projected[0].point_list[0].volume, '1355.500');
});

test('saved rt-data preserves exact decimals, optional names, empty sections and exact scaled volume', async () => {
  const rows = [section('MORNING', [point(), point(1780450260000, 1, '0.001'), point(1780450320000, 0, '0.000')]),
    section('AFTERNOON', [])];
  const page = await open(rows);
  assert.deepEqual(page.rows, rows);
  assert.equal(page.symbol, symbol);
  assert.equal(page.pagination, null);
  assert.match(page.units, /millisecond point clocks/);
  assert.match(page.units, /exact scaled volume/);
  const { sc_name, tc_name, ...minimal } = section();
  assert.deepEqual((await open([minimal])).rows, [minimal]);
  assert.deepEqual((await open([], null)).rows, []);
});

test('saved rt-data recomputes scaled volume without floating-point arithmetic', async () => {
  for (const [precision, raw, volume] of [[0, 42, '42'], [3, 1, '0.001'], [18, 1, '0.000000000000000001'],
    [18, Number.MAX_SAFE_INTEGER, '0.009007199254740991']]) {
    const row = section('NIGHT', [point(1780450200000, raw, volume)], precision);
    assert.deepEqual((await open([row])).rows, [row]);
  }
});

test('saved rt-data rejects identity, selector, precision, clock, decimal and volume drift', async () => {
  const row = section();
  const first = row.point_list[0];
  for (const invalid of [
    { ...row, symbol: 'US.AAPL' }, { ...row, code: 'US.AAPL' }, { ...row, request_section: 'normal' },
    { ...row, trade_section: 'CLOSED' }, { ...row, last_close: 481.6 }, { ...row, last_close: '1e999' },
    { ...row, volume_precision: -1 }, { ...row, volume_precision: 19 }, { ...row, volume_precision: 1.5 },
    { ...row, name: null }, { ...row, sc_name: 1 }, { ...row, tc_name: [] },
    { ...row, point_list: [{ ...first, time: -1 }] }, { ...row, point_list: [{ ...first, time: 8.64e15 + 1 }] },
    { ...row, point_list: [{ ...first, time: 1.5 }] }, { ...row, point_list: [{ ...first, time: Number.MAX_SAFE_INTEGER + 1 }] },
    { ...row, point_list: [{ ...first, raw_volume: -1 }] }, { ...row, point_list: [{ ...first, raw_volume: 1.5 }] },
    { ...row, point_list: [{ ...first, raw_volume: Number.MAX_SAFE_INTEGER + 1 }] },
    { ...row, point_list: [{ ...first, open: 484 }] }, { ...row, point_list: [{ ...first, cur_price: 'NaN' }] },
    { ...row, point_list: [{ ...first, turnover: '9'.repeat(97) }] },
    { ...row, point_list: [{ ...first, volume: '1355.5' }] },
    { ...row, point_list: [first, first] },
  ]) await assert.rejects(open([invalid]), /invalid research result|rt-data|precision/i);
  await assert.rejects(open([row], 'US.AAPL'), /wrong symbol/i);
  await assert.rejects(open([row], null), /wrong symbol/i);
  await assert.rejects(open([row, { ...row, trade_section: 'AFTERNOON', request_section: 'FULL' }]), /Mixed rt-data request sections/);
  await assert.rejects(open([row, { ...row, trade_section: 'AFTERNOON', volume_precision: 4 }]), /Mixed rt-data volume precision/);
  await assert.rejects(open([row, row]), /Duplicate rt-data trade section/);
});

test('saved rt-data enforces section, point and total-point bounds', async () => {
  const row = section();
  await assert.rejects(open(Array.from({ length: 25 }, () => row)), /invalid research result/i);
  await assert.rejects(open([section('MORNING', Array.from({ length: 5001 }, (_, index) =>
    point(1780450200000 + index, 0, '0.000')))]), /Invalid rt-data point list/);
  const many = index => section(['MORNING', 'AFTERNOON', 'NIGHT'][index],
    Array.from({ length: index === 2 ? 2001 : 5000 }, (_, offset) => point(1780450200000 + offset, 0, '0.000')));
  await assert.rejects(open([many(0), many(1), many(2)]), /Too many saved rt-data points/);
});
