import { decimalSign, decimalValue } from './landing.mjs';
import { policyValue } from './playbook-policy.mjs';
import { evaluateFreshness, positive } from './rules.mjs';
import { playbookSectors } from './sector-strength.mjs';

const units = value => Number.isSafeInteger(value) && value >= 0;
const pct = value => Number.isFinite(value) && value >= 0 && value <= 100;
const active = new Set(['WORKING', 'PARTIAL']);
const own = (record, key) => Object.hasOwn(record ?? {}, key) ? record[key] : undefined;
const risk = (entry, stop) => positive(entry) && positive(stop)
  ? entry <= stop ? 0 : decimalValue([[entry], [-stop]]) : null;

export function playbookPortfolio(input, rows, totals, context) {
  const positions = new Map(totals.positions.map(row => [row.symbol, row]));
  const quotes = new Map(rows.IN_Quotes.map(row => [row.symbol_key, row]));
  const held = rows.IN_Positions.filter(row => row.qty > 0).map(row => {
    const evidence = own(context.positions, row.symbol_key);
    const quote = quotes.get(row.symbol_key);
    const freshness = evaluateFreshness({ observedAt: quote?.quote_ts_utc, freshness: quote?.delay_class },
      input.policy, input.evaluated_utc);
    return { symbol: row.symbol_key, sector: evidence?.sector, stop: evidence?.stop, entry: row.avg_cost,
      risk: risk(row.avg_cost, evidence?.stop), fx: input.fx[row.ccy], asset: evidence?.asset,
      qty: row.qty, value: freshness.state === 'PASS' ? positions.get(row.symbol_key)?.value : null };
  });
  const ticketsByOrder = new Map(input.tickets.filter(ticket => ticket.broker_order_id).map(ticket => [ticket.broker_order_id, ticket]));
  const working = rows.IN_Orders.filter(row => active.has(row.status_src) && row.filled_qty < row.qty);
  const reserved = working.filter(row => row.side === 'BUY').map(row => {
    const ticket = ticketsByOrder.get(row.broker_order_id);
    const linked = ticket && ticket.side === row.side && ticket.symbol_key === row.symbol_key &&
      ticket.qty === row.qty && ticket.limit_price === row.limit_price;
    const qty = decimalValue([[row.qty], [-row.filled_qty]]);
    const fx = linked ? input.fx[ticket.ccy] : null;
    const amount = linked ? risk(row.limit_price, ticket.stop_price) : null;
    return { symbol: row.symbol_key, sector: ticket?.sector, qty, fx, asset: own(context.facts, ticket?.ticket_id)?.kind,
      risk: amount > 0 ? amount : null, value: decimalValue([[qty, row.limit_price, fx]]) };
  });
  const invalid = rows.invalid.some(row => ['IN_Positions', 'IN_Orders', 'IN_Balance'].includes(row.sheet));
  const sumRisk = positions => positions.every(row => row.qty > 0 && positive(row.fx) && Number.isFinite(row.risk))
    ? decimalValue(positions.map(row => [row.qty, row.risk, row.fx])) : null;
  const filled = invalid ? null : sumRisk(held);
  const pending = invalid ? null : sumRisk(reserved);
  const investments = [...held, ...reserved];
  const sumValue = records => decimalValue(records.map(row => [row.value]));
  const grouped = field => {
    const entries = new Map();
    for (const row of investments) {
      if (!entries.has(row[field])) entries.set(row[field], []);
      entries.get(row[field]).push(row);
    }
    return new Map([...entries].map(([key, records]) => [key, sumValue(records)]));
  };
  return { held, working, heat: { filled, pending }, invalid,
    stockOnly: investments.every(row => row.asset === 'STOCK'),
    sectorsKnown: investments.every(row => playbookSectors.includes(row.sector)),
    total: sumValue(investments), pending: sumValue(reserved), bySymbol: grouped('symbol'), bySector: grouped('sector') };
}

const status = (state, reason, size = null) => ({ state, reason, size });

export function entryRiskSelection(profile, selected) {
  const cloud = profile.id === 'cloud';
  const riskRule = policyValue(profile, 'entryRiskPct');
  const riskPct = selected ?? (cloud ? null : riskRule);
  if (!Number.isFinite(riskPct)) return { state: 'UNKNOWN', reason: 'ENTRY_RISK_SELECTION_REQUIRED' };
  if (cloud ? riskPct < riskRule[0] || riskPct > riskRule[1] : riskPct <= 0 || riskPct > riskRule)
    return { state: 'FAIL', reason: 'ENTRY_RISK_OUT_OF_RANGE' };
  return { state: 'PASS', riskPct };
}


// Find the last whole unit that fits the supplied exact decimal caps.
export function maxWholeUnits(fits) {
  let low = 0;
  let high = Number.MAX_SAFE_INTEGER;
  while (low < high) {
    const mid = low + Math.ceil((high - low) / 2);
    if (fits(mid))
      low = mid;
    else high = mid - 1;
  }
  return low;
}

export function playbookSize({ ticket, profile, context, facts, sector, portfolio, totals, fx, legacy, posture, exception,
  newPositionMultiplier = 1 }) {
  if (ticket.side !== 'BUY' || facts.kind !== 'STOCK') return status('FAIL', 'LONG_STOCK_ONLY');
  if (!positive(ticket.limit_price) || !positive(ticket.stop_price) || ticket.stop_price >= ticket.limit_price ||
      !units(ticket.qty) || ticket.qty === 0) return status('FAIL', 'INVALID_STOP_OR_QUANTITY');
  if (!positive(totals.equity) || !positive(fx) || !Number.isFinite(totals.cash) || portfolio.invalid ||
      ![portfolio.total, portfolio.pending, portfolio.heat.filled, portfolio.heat.pending].every(Number.isFinite))
    return status('UNKNOWN', 'PORTFOLIO_STOPS_OR_MARKS_MISSING');
  if (!portfolio.stockOnly) return status('UNKNOWN', 'MULTI_ASSET_EXPOSURE_UNDEFINED');
  const cloud = profile.id === 'cloud';
  const { state: riskState, reason: riskReason, riskPct } = entryRiskSelection(profile, facts.riskPct);
  if (riskState !== 'PASS') return status(riskState, riskReason);
  const multiplier = posture === 'CAUTIOUS' ? policyValue(profile, 'cautiousRiskMultiplier') : 1;
  if (multiplier === null) return status('UNKNOWN', 'CAUTIOUS_SIZE_UNDEFINED');
  const exceptionMultiplier = exception ? policyValue(profile, 'weakSectorException').riskMultiplier : 1;
  const unitRisk = decimalValue([[risk(ticket.limit_price, ticket.stop_price), fx]]);
  const unitValue = decimalValue([[ticket.limit_price, fx]]);
  if (!positive(unitRisk) || !positive(unitValue)) return status('UNKNOWN', 'UNREPRESENTABLE_SIZING_INPUT');
  const riskBudget = decimalValue([[totals.equity, riskPct, multiplier, exceptionMultiplier, 0.01]]);
  if (!pct(legacy.maxRiskPct) || !pct(legacy.maxPositionPct) || !pct(legacy.minCashPct) ||
      !Number.isFinite(legacy.feePerOrder) || legacy.feePerOrder < 0 || riskBudget === null)
    return status('UNKNOWN', 'SIZING_LIMIT_MISSING');

  const matching = portfolio.bySymbol.has(ticket.symbol_key) ? portfolio.bySymbol.get(ticket.symbol_key) : 0;
  if (!Number.isFinite(matching)) return status('UNKNOWN', 'UNREPRESENTABLE_SYMBOL_EXPOSURE');
  const exposureCap = limit => [totals.equity, limit, 0.01];
  const invested = policyValue(profile, 'exposurePct');
  const overall = typeof invested === 'number' ? invested : invested[posture];
  if (overall === undefined) return status('UNKNOWN', 'POSTURE_EXPOSURE_MISSING');
  const caps = [
    { room: [[riskBudget]], cost: unitRisk },
    { room: [exposureCap(legacy.maxRiskPct)], cost: unitRisk },
    { room: [exposureCap(overall), [-portfolio.total]] },
    { room: [exposureCap(legacy.maxPositionPct), [-matching]] },
    { room: [[totals.cash], [-legacy.feePerOrder], [-totals.equity, legacy.minCashPct, 0.01], [-portfolio.pending]] },
  ];
  if (cloud) {
    const sectorValue = portfolio.bySector.has(sector?.symbol) ? portfolio.bySector.get(sector.symbol) : 0;
    if (!sector || !portfolio.sectorsKnown || !Number.isFinite(sectorValue)) return status('UNKNOWN', 'SECTOR_EXPOSURE_MISSING');
    const sectorPct = policyValue(profile, 'sectorPct')[sector.tier];
    if (!exception) caps.push({ room: [exposureCap(sectorPct), [-sectorValue]] });
    caps.push({ room: [exposureCap(policyValue(profile, 'heatPct')), [-portfolio.heat.filled], [-portfolio.heat.pending]], cost: unitRisk });
    if (facts.topIdea === true) {
      const [min, max] = policyValue(profile, 'topIdeaPct');
      if (!Number.isFinite(facts.topIdeaPct)) return status('UNKNOWN', 'TOP_IDEA_CAP_REQUIRED');
      if (facts.topIdeaPct < min || facts.topIdeaPct > max) return status('FAIL', 'TOP_IDEA_CAP_OUT_OF_RANGE');
      caps.push({ room: [exposureCap(facts.topIdeaPct), [-matching]] });
    }
  } else {
    caps.push({ room: [exposureCap(policyValue(profile, 'maxPositionPct')), [-matching]] },
      { room: [exposureCap(policyValue(profile, 'symbolPct')), [-matching]] });
  }
  if (exception) caps.push({ room: [exposureCap(policyValue(profile, 'weakSectorException').allocationPct), [-matching]] });

  const position = portfolio.held.find(row => row.symbol === ticket.symbol_key);
  if (position) {
    if (facts.newBuyArea !== true || ticket.stop_price <= position.stop) return status('FAIL', 'ADD_REQUIRES_NEW_AREA_AND_RAISED_STOP');
    if (!cloud && (ticket.limit_price < position.entry ||
        decimalSign([[position.value], [-position.entry, position.qty, position.fx]]) <= 0))
      return status('FAIL', 'AVERAGING_DOWN');
    const residualRisk = risk(position.entry, ticket.stop_price);
    if (residualRisk === null) return status('UNKNOWN', 'UNREPRESENTABLE_ADD_RISK');
    const addRoom = [[position.qty, position.risk, position.fx], [-position.qty, residualRisk, position.fx]];
    if (decimalSign([...addRoom, [-ticket.qty, unitRisk]]) < 0) return status('FAIL', 'ADD_INCREASES_RISK');
    caps.push({ room: addRoom, cost: unitRisk });
  }

  const maximum = maxWholeUnits(qty => caps.every(({ room, cost }) => decimalSign([...room, [-qty, cost ?? unitValue]]) >= 0));
  const quantity = Math.floor(maximum * (position ? 1 : newPositionMultiplier));
  const size = { quantity, riskBudget, perShareRisk: unitRisk, requested: ticket.qty };
  if (ticket.qty > quantity) return status('FAIL', 'SIZE_EXCEEDS_CAP', size);
  const { entries, orders } = context.session ?? {};
  if (!units(entries) || !units(orders) || entries > orders)
    return status('UNKNOWN', 'DAILY_COUNTS_MISSING', size);
  if (!cloud && orders >= policyValue(profile, 'dailyOrders')) return status('FAIL', 'DAILY_ORDER_CAP', size);
  if (!position && entries >= policyValue(profile, 'dailyEntries')) {
    if (!cloud) return status('FAIL', 'DAILY_ENTRY_CAP', size);
    const approval = facts.capacityApproval;
    if (approval?.ticketId !== ticket.ticket_id || approval?.directiveDigest !== context.directive?.digest)
      return status('FAIL', 'DAILY_ENTRY_APPROVAL_REQUIRED', size);
    if (approval?.authorKey !== context.directive?.authorKey || !approval?.reference)
      return status('FAIL', 'DAILY_ENTRY_APPROVAL_REQUIRED', size);
  }
  return status('PASS', 'SIZE_WITHIN_CAPS', size);
}
