import { playbookFixture } from './playbook-fixture.mjs';

const openedAt = '2026-11-18T15:00:00Z';
const observedAt = '2026-11-18T21:00:00Z';
const positionSpecs = [
  { symbol: 'PB5.STOP', entry: 25, stop: 23, price: 22 },
  { symbol: 'PB5.TRIM', entry: 25, stop: 23, price: 27, signal: 'SECOND_EXTENSION' },
  { symbol: 'PB5.WEDGE', entry: 25, stop: 23, price: 24, signal: 'WEDGE_DROP' },
  { symbol: 'PB5.R', entry: 20, stop: 19, price: 25 },
];

export async function playbookManagementFixture(base, profile) {
  const input = await playbookFixture(base, profile);
  input.run_id = 'playbook-pb5-' + profile;
  const quote = input.IN_Quotes[0];
  quote.run_id = input.run_id;
  input.policy.maxPositions = 10;
  const journal = { schema: 'playbook-position-ledger/v1', events: [] };
  const observations = [];
  let invested = 0;
  for (const [index, spec] of positionSpecs.entries()) {
    const positionId = 'position-' + (index + 1);
    const quantity = 10;
    journal.events.push({ id: 'open-' + positionId, type: 'POSITION_OPENED', at: openedAt,
      data: { positionId, symbol: spec.symbol, asset: 'STOCK', sector: 'XLB', currency: 'USD',
        multiplier: 1, quantity, entryPrice: spec.entry, stop: spec.stop, origin: 'PLAYBOOK', realizedPnl: 0 } });
    input.IN_Positions.push({ account_alias: input.account_alias, run_id: input.run_id, symbol_key: spec.symbol,
      qty: quantity, avg_cost: spec.entry, ccy: 'USD', as_of_utc: quote.quote_ts_utc });
    input.IN_Quotes.push({ ...quote, symbol_key: spec.symbol, prev_close: spec.price, last: spec.price });
    observations.push({ positionId, price: spec.price, basis: 'close', observedAt, freshness: null,
      signals: spec.signal ? [{ kind: spec.signal, reference: 'fixture-reviewed-' + positionId }] : [] });
    invested += quantity * spec.price;
  }
  const equity = 9800;
  input.IN_Balance = input.IN_Balance.map(row => ({ ...row, run_id: input.run_id, cash: equity - invested, total_assets: equity }));
  journal.events.push({ id: 'capital-snapshot', type: 'CAPITAL_OBSERVED', at: input.evaluated_utc,
    data: { day: '2026-11-19', equity, dayStartEquity: 10000, peakEquity: 10000 } });
  input.playbook.management = { schema: 'playbook-management/v1', journal, observations };
  return input;
}
