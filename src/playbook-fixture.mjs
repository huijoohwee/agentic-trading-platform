import { playbookProfile } from './playbook-policy.mjs';
import { recordDirective, regimeReading } from './regime.mjs';
import { playbookSectors, sectorStrength } from './sector-strength.mjs';

export function playbookFixtureHistory() {
  const sessions = [];
  // Synthetic weekdays are a fixture calendar and carry no exchange-calendar claim.
  for (const day = new Date('2026-11-18T00:00:00Z'); sessions.length < 260; day.setUTCDate(day.getUTCDate() - 1)) {
    if (day.getUTCDay() !== 0 && day.getUTCDay() !== 6) sessions.unshift(day.toISOString().slice(0, 10));
  }
  const curve = slope => sessions.map((_, index) => Math.round((100 + index * slope) * 1000) / 1000);
  const series = { QQQ: curve(0.21), SPY: curve(0.02) };
  playbookSectors.forEach((symbol, index) => { series[symbol] = curve((index + 1) / 30); });
  return { sessions, series, closedAt: '2026-11-18T21:00:00Z', adjusted: true };
}

export async function playbookFixture(base, id) {
  const input = structuredClone(base);
  const profile = await playbookProfile(id);
  const history = playbookFixtureHistory();
  const [reading, sectors] = await Promise.all([regimeReading(history), sectorStrength(history)]);
  const directive = await recordDirective({ posture: 'FULL', authorKey: 'fixture-risk-owner',
    issuedAt: '2026-11-19T14:30:00Z', expiresAt: '2026-11-19T21:00:00Z' }, reading, sectors, profile);
  input.evaluated_utc = '2026-11-19T15:00:00Z';
  input.run_id = 'playbook-' + id;
  input.IN_Orders = [];
  input.IN_Positions = [];
  input.executions = [];
  input.IN_Balance = input.IN_Balance.map(row => ({ ...row, run_id: input.run_id, cash: row.total_assets,
    as_of_utc: '2026-11-19T14:58:00Z' }));
  input.IN_Quotes = input.IN_Quotes.map(row => ({ ...row, run_id: input.run_id, quote_ts_utc: '2026-11-19T14:59:00Z' }));
  const { submitted_utc, broker_order_id, ...ticket } = input.tickets[0];
  input.tickets = [{ ...ticket, created_utc: '2026-11-19T14:58:00Z', expiry_utc: '2026-11-19T16:00:00Z',
    sector: 'XLB', setup: 'CAN SLIM breakout', trigger_price: 25, triggered_utc: '2026-11-19T14:59:00Z',
    exit_plan: 'Reduce at the structural stop and trail any remaining shares', directive_digest: directive.digest }];
  const calendar = Object.fromEntries(['2026-11-18', '2026-11-19', '2026-11-20', '2026-11-23', '2026-11-24']
    .map(day => [day, { open: 570, close: 960 }]));
  input.playbook = { profile: profile.id, profileRevision: profile.revision, history, calendar, directive,
    session: { entries: 0, orders: 0 }, ordersReconciled: true, positions: {},
    facts: { [ticket.ticket_id]: { kind: 'STOCK', listing: 'US', commonStock: true,
      averageVolume: 1_200_000, salesGrowthPct: 30, marketCap: 600_000_000, earningsDate: '2026-11-24',
      ...(id === 'cloud' && { riskPct: 0.5 }) } } };
  return input;
}
