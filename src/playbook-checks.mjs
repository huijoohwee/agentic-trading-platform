import { eligibility, marketTime } from './competition-rules.mjs';
import { regularSessions, sessionDate } from './playbook-history.mjs';
import { playbookProfile, playbookSetupNames, policyValue } from './playbook-policy.mjs';
import { playbookPortfolio, playbookSize } from './playbook-risk.mjs';
import { inspectDirective, regimeReading } from './regime.mjs';
import { playbookSectors, sectorStrength } from './sector-strength.mjs';
import { canonical, digest, positive, utcMillis } from './rules.mjs';

const state = (state, reason) => ({ state, reason });
const pass = reason => state('PASS', reason);
const fail = reason => state('FAIL', reason);
const review = reason => state('UNKNOWN', reason);
const text = value => typeof value === 'string' && value.trim().length > 0 && value.length <= 256;
const own = (record, key) => Object.hasOwn(record ?? {}, key) ? record[key] : undefined;

export const playbookReadPlan = Object.freeze([
  Object.freeze({ maxCalls: 12, symbols: Object.freeze(['SPY', ...playbookSectors]), sessions: 260 }),
  Object.freeze({ maxCalls: 1, symbols: Object.freeze(['QQQ']), sessions: 260 }),
]);

export async function preparePlaybook(context, input, rows, totals) {
  if (!context || typeof context !== 'object' || Array.isArray(context) ||
      !Object.keys(context).every(key => ['profile', 'profileRevision', 'history', 'calendar',
        'directive', 'session', 'ordersReconciled', 'positions', 'facts', 'management', 'monitoring'].includes(key)))
    throw Error('Invalid synthetic playbook context');
  const profile = await playbookProfile(context.profile);
  if (context.profileRevision !== profile.revision) throw Error('Playbook profile revision differs');
  const [reading, sectors] = await Promise.all([regimeReading(context.history), sectorStrength(context.history)]);
  const days = regularSessions(context.calendar);
  const now = marketTime(input.evaluated_utc);
  const latest = days?.findLast(day => day < now.day || day === now.day && context.calendar[day].close <= now.minute);
  const fresh = evidence => {
    if (!evidence || !latest || evidence.asOfSession !== latest || evidence.closedAt > input.evaluated_utc) return false;
    return marketTime(evidence.closedAt).minute === context.calendar[latest].close;
  };
  const activeReading = fresh(reading) ? reading : null;
  const activeSectors = fresh(sectors) ? sectors : null;
  const directiveError = await inspectDirective(context.directive, activeReading, activeSectors, profile, input.evaluated_utc);
  let management;
  if (Object.hasOwn(context, 'management')) {
    if (Object.hasOwn(context, 'positions') && (!context.positions || typeof context.positions !== 'object' ||
        Array.isArray(context.positions) || Object.keys(context.positions).length))
      throw Error('PB5 position facts come from the fixture ledger');
    const { evaluateManagement } = await import('./playbook-management.mjs');
    management = await evaluateManagement(context.management, { input, rows, totals, profile, completedSession: latest });
  }
  let monitoring;
  if (Object.hasOwn(context, 'monitoring')) {
    const { evaluateWatchdog } = await import('./monitoring-cycle.mjs');
    monitoring = await evaluateWatchdog(context.monitoring, { checkedAt: input.evaluated_utc,
      profileDigest: profile.digest, accountAlias: input.account_alias, management: management?.report });
  }
  const portfolio = playbookPortfolio(input, rows, totals, management ? { ...context, positions: management.positionFacts } : context);
  const observedOrders = rows.IN_Orders.filter(order => marketTime(order.created_utc).day === now.day).length;
  return { profile, reading, sectors, activeReading, activeSectors, directiveError,
    portfolio, days, now, observedOrders, context, management: management?.report, monitoring,
    report: { profile, reading, sectors, directive: context.directive ?? null, directiveError,
      ...(management && { management: management.report }), ...(monitoring && { monitoring }) } };
}

function permission(ticket, prepared) {
  const { activeReading: reading, directiveError, profile, context } = prepared;
  if (ticket.side !== 'BUY') return fail('LONG_STOCK_ONLY');
  if (directiveError === 'DIRECTIVE_INVALID' && reading?.position === 'BELOW' && profile.id === 'desk')
    return fail('RISK_OFF_LONG_REFUSED');
  if (directiveError) return review(directiveError);
  if (reading.position !== 'ABOVE') {
    if (context.directive.posture === 'CASH') return fail('CASH_POSTURE');
    if (reading.position === 'EQUAL') return review('REGIME_AT_EMA');
    return policyValue(profile, 'riskOffLongs') === null
      ? review('RISK_OFF_LONG_POLICY_UNRESOLVED') : fail('RISK_OFF_LONG_REFUSED');
  }
  if (!['FULL', 'CAUTIOUS'].includes(context.directive.posture)) return fail('POSTURE_BLOCKS_ENTRY');
  return pass('DIRECTIVE_PERMITS_LONG');
}

function sectorPermission(ticket, facts, { activeSectors, profile, context, portfolio, directiveError }) {
  if (!playbookSectors.includes(ticket.sector)) return { check: fail('SECTOR_REQUIRED') };
  const sector = activeSectors?.rows.find(row => row.symbol === ticket.sector);
  if (!sector) return { check: review('SECTOR_HISTORY_UNAVAILABLE') };
  if (sector.tier !== 'WEAK') return { sector, check: pass('SECTOR_QUALIFIES') };
  if (portfolio.held.some(row => row.symbol === ticket.symbol_key))
    return { sector, check: fail('WEAK_SECTOR_ADD') };
  const approval = facts.sectorException;
  if (!approval) return { sector, check: fail('WEAK_SECTOR') };
  const rule = policyValue(profile, 'weakSectorException');
  if (approval.asOfSession !== activeSectors.asOfSession || !Number.isFinite(approval.relativeReturnPct))
    return { sector, check: review('SECTOR_EXCEPTION_EVIDENCE_MISSING') };
  const approved = !directiveError && approval.ticketId === ticket.ticket_id && text(approval.reference) &&
    approval.directiveDigest === context.directive.digest && approval.authorKey === context.directive.authorKey;
  if (!approved || approval.relativeReturnPct < rule.relativeReturnPct || sector.reclaimStreak < rule.reclaimSessions ||
      sector.average50 <= sector.average200)
    return { sector, check: fail('SECTOR_EXCEPTION_NOT_MET') };
  return { sector, exception: true, check: pass('WEAK_SECTOR_EXCEPTION_APPROVED') };
}

function universe(ticket, facts, prepared, quote, r01, evaluatedAt) {
  const { profile, days, now, context } = prepared;
  if (r01 !== 'PASS') return state(r01, 'QUOTE_FRESHNESS_R01');
  if (!text(facts.kind) || !text(facts.listing)) return review('INSTRUMENT_EVIDENCE_MISSING');
  if (facts.listing !== 'US' || facts.kind !== 'STOCK' || ticket.ccy !== 'USD') return fail('UNIVERSE_INELIGIBLE');
  const session = context.calendar?.[now.day];
  if (!days?.includes(now.day)) return review('TRADING_SESSION_UNKNOWN');
  if (now.minute < session.open || now.minute >= session.close) return fail('OUT_OF_REGULAR_SESSION');
  if (!positive(quote?.last) || !positive(ticket.limit_price)) return review('PRICE_EVIDENCE_MISSING');
  if (Math.min(quote.last, ticket.limit_price) <= policyValue(profile, 'priceAbove')) return fail('UNIVERSE_PRICE_FLOOR');

  if (profile.id === 'desk') {
    const desk = eligibility({ kind: facts.kind, listing: facts.listing, cap: facts.marketCap, session: 'regular' },
      quote.last, evaluatedAt, context.calendar);
    if (desk !== 'PASS') return desk.startsWith('UNKNOWN') ? review(desk) : fail(desk);
  } else {
    if (typeof facts.commonStock !== 'boolean' || !Number.isFinite(facts.averageVolume))
      return review('UNIVERSE_FACTORS_MISSING');
    if (!facts.commonStock || facts.averageVolume < policyValue(profile, 'averageDailyVolume'))
      return fail('UNIVERSE_LIQUIDITY');
    if (!(facts.dominantTheme === true || facts.exceptionalBase === true ||
          Number.isFinite(facts.salesGrowthPct) && facts.salesGrowthPct >= policyValue(profile, 'salesGrowthPct'))) {
      if (!Number.isFinite(facts.salesGrowthPct) || facts.dominantTheme !== false || facts.exceptionalBase !== false)
        return review('UNIVERSE_GROWTH_OR_ALTERNATIVE_MISSING');
      return fail('UNIVERSE_GROWTH_OR_ALTERNATIVE');
    }
  }
  if (!sessionDate(facts.earningsDate)) return review('EARNINGS_DATE_UNAVAILABLE');
  if (facts.earningsDate < now.day) return review('EARNINGS_DATE_STALE');
  const last = days[days.indexOf(now.day) + policyValue(profile, 'earningsTradingDays')];
  if (!last) return review('TRADING_CALENDAR_INCOMPLETE');
  return facts.earningsDate <= last ? fail('EARNINGS_BLACKOUT') : pass('UNIVERSE_AND_EARNINGS_QUALIFY');
}

function trigger(ticket, quote, evaluatedAt) {
  if (!playbookSetupNames.includes(ticket.setup)) return fail('NAMED_SETUP_REQUIRED');
  if (!positive(ticket.trigger_price) || utcMillis(ticket.triggered_utc) === null || !positive(quote?.last))
    return review('TRIGGER_EVIDENCE_MISSING');
  if (ticket.triggered_utc > evaluatedAt || ticket.triggered_utc > quote.quote_ts_utc ||
      marketTime(ticket.triggered_utc).day !== marketTime(evaluatedAt).day || quote.last < ticket.trigger_price)
    return fail('SETUP_NOT_TRIGGERED');
  if (ticket.limit_price > ticket.trigger_price) return review('NO_CHASING_DISTANCE_UNDEFINED');
  return pass('SETUP_TRIGGER_RECORDED');
}

function reconciliation(ticket, prepared, r08) {
  const { context, portfolio, observedOrders } = prepared;
  if (r08 === 'FAIL' || portfolio.working.some(order => order.symbol_key === ticket.symbol_key && order.side === ticket.side))
    return fail('DUPLICATE_WORKING_ENTRY');
  if (context.ordersReconciled === false) return fail('ORDERS_UNRECONCILED');
  if (r08 !== 'PASS' || portfolio.invalid || context.ordersReconciled !== true)
    return review('ORDER_RECONCILIATION_UNAVAILABLE');
  if (!Number.isSafeInteger(context.session?.orders) || context.session.orders < observedOrders)
    return review('ORDER_COUNT_DOES_NOT_RECONCILE');
  return pass('ORDERS_RECONCILED');
}

export async function preOrderCheck(ticket, input, rows, totals, legacyChecks, prepared) {
  const { context, profile, portfolio, directiveError } = prepared;
  const facts = own(context.facts, ticket.ticket_id) ?? {};
  const quote = rows.IN_Quotes.find(row => row.symbol_key === ticket.symbol_key && row.ccy === ticket.ccy);
  const sector = sectorPermission(ticket, facts, prepared);
  const regime = permission(ticket, prepared);
  const kill = ticket.side === 'BUY' ? prepared.management?.killSwitch : null;
  const watchdog = ticket.side === 'BUY' ? prepared.monitoring : null;
  const entryBlock = watchdog?.entriesBlocked ? fail(watchdog.reason)
    : kill?.outcome === 'HALT' ? fail(kill.reason) : kill?.outcome === 'REVIEW' ? review(kill.reason) : null;
  const sizing = !entryBlock && regime.state === 'PASS' && sector.check.state === 'PASS' && facts.kind
    ? playbookSize({ ticket, facts, profile, context, sector: sector.sector, exception: sector.exception,
        portfolio, totals, fx: input.fx[ticket.ccy], legacy: input.policy, posture: context.directive.posture,
        newPositionMultiplier: kill?.sizeMultiplier ?? 1 })
    : { ...review('SIZING_PREREQUISITE'), size: null };
  const existing = ['R03', 'R04', 'R05', 'R06'].find(name => legacyChecks[name] === 'FAIL') ??
    ['R03', 'R04', 'R05', 'R06'].find(name => legacyChecks[name] !== 'PASS');
  const checks = {
    'PB-C01': regime.state === 'PASS' && ticket.directive_digest !== context.directive?.digest
      ? review('TICKET_DIRECTIVE_BINDING_MISSING') : regime,
    'PB-C02': sector.check,
    'PB-C03': universe(ticket, facts, prepared, quote, legacyChecks.R01, input.evaluated_utc),
    'PB-C04': trigger(ticket, quote, input.evaluated_utc),
    'PB-C05': positive(ticket.stop_price) && ticket.stop_price < ticket.limit_price && text(ticket.exit_plan)
      ? pass('STOP_AND_EXIT_PLAN_RECORDED') : fail('STOP_OR_EXIT_PLAN_MISSING'),
    'PB-C06': entryBlock ?? (existing ? state(legacyChecks[existing], 'EXISTING_' + existing) : state(sizing.state, sizing.reason)),
    'PB-C07': reconciliation(ticket, prepared, legacyChecks.R08),
  };
  const record = { schema: 'pre-order-check/v1', ticketDigest: await digest(canonical(ticket)),
    profileDigest: profile.digest, profileRevision: profile.revision,
    directiveDigest: directiveError ? null : context.directive.digest,
    evaluatedAt: input.evaluated_utc, checks, size: sizing.size,
    heat: portfolio.heat, dailyEntries: Number.isSafeInteger(context.session?.entries) ? context.session.entries : null };
  return { ...record, digest: await digest(canonical(record)) };
}
