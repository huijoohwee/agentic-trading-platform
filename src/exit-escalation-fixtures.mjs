// PB8 replays recorded synthetic observations through the existing audit.
import { auditSnapshot } from './local-audit.mjs';
import { playbookMonitoringFixture } from './playbook-monitoring-fixture.mjs';

const cancelBlock = 'N4B_CANCEL_AUTHORITY_REQUIRED';
const limitBlock = 'N4B_LIMIT_PLACEMENT_AUTHORITY_REQUIRED';
const marketBlock = 'OD_10_MARKET_ESCALATION_UNDECIDED';
const at = second => '2026-11-19T15:00:0' + second + 'Z';

const target = { id: 'fixture-resting-target', created: '2026-11-19T14:57:00Z', price: 25 };
const exit = { id: 'fixture-exit-limit', created: at(3), price: 22 };
const scenarios = [
  { id: 'working-target', label: 'Working target', cancellation: null },
  { id: 'ambiguous-cancel', label: 'Cancel acknowledgment missing', cancellation: { status: null } },
  { id: 'wrong-account-cancel', label: 'Cancel belongs to another account',
    cancellation: { status: 'CANCELLED', account: 'other-fixture' } },
  { id: 'target-filled', label: 'Target filled during cancel review', cancellation: { status: 'FILLED' } },
  { id: 'cancel-with-fill', label: 'Target cancelled after a partial fill', cancellation: { status: 'CANCELLED', filled: 4 } },
  { id: 'confirmed-cancel', label: 'Cancel confirmed', cancellation: { status: 'CANCELLED' } },
  { id: 'limit-unfilled', label: 'Exit limit unfilled at first check', cancellation: { status: 'CANCELLED' },
    limit: { status: 'WORKING', filled: 0 } },
  { id: 'limit-partial', label: 'Exit limit partially filled', cancellation: { status: 'CANCELLED' },
    limit: { status: 'PARTIAL', filled: 4 } },
  { id: 'limit-filled', label: 'Exit limit fully filled', cancellation: { status: 'CANCELLED' },
    limit: { status: 'FILLED' } },
];

async function observeOrder(seed, position, order, { second, status, filled, account }) {
  const run_id = order.id + '-check-' + second;
  const checkedAt = at(second);
  const { account_alias } = seed;
  const { symbol, currency, quantity } = position;
  const filledQty = filled ?? (status === 'FILLED' ? quantity : 0);
  const remaining = quantity - filledQty;
  const executions = filledQty ? [{ id: order.id + '-fill', broker_order_id: order.id, account_alias,
    run_id, at: checkedAt, price: order.price, qty: filledQty, ccy: currency }] : [];
  const rows = status ? [{ broker_order_id: order.id, run_id, account_alias: account ?? account_alias, symbol_key: symbol,
    side: 'SELL', order_type: 'LIMIT', qty: quantity, limit_price: order.price, status_src: status,
    filled_qty: filledQty, avg_fill_price: filledQty ? order.price : null, created_utc: order.created, updated_utc: checkedAt }] : [];
  const ticket = { ticket_id: order.id + '-ticket', broker_order_id: order.id, account_alias, symbol_key: symbol,
    side: 'SELL', order_type: 'LIMIT', qty: quantity, limit_price: order.price, ccy: currency, created_utc: order.created,
    expiry_utc: '2026-11-19T15:05:00Z', rationale: 'Recorded PB8 synthetic order evidence' };
  const audit = await auditSnapshot({ schema: seed.schema, source: seed.source, run_id, account_alias,
    halt: seed.halt, evaluated_utc: checkedAt, policy: seed.policy, fx: seed.fx, tickets: [ticket], executions,
    IN_Quotes: seed.IN_Quotes.map(row => ({ ...row, run_id })),
    IN_Positions: seed.IN_Positions.filter(row => row.symbol_key !== symbol || remaining > 0)
      .map(row => ({ ...row, run_id, ...(row.symbol_key === symbol && { qty: remaining, as_of_utc: checkedAt }) })),
    IN_Balance: seed.IN_Balance.map(row => ({ ...row, run_id })),
    IN_Orders: rows });
  const [{ match }] = audit.decisions;
  return { checkedAt, orderId: order.id, status: audit.rowsRejected.length ? null : status,
    filledQty: audit.rowsRejected.length || !status ? null : filledQty, match,
    rowsRejected: audit.rowsRejected, witness: audit.witness };
}

function blocked(step, reason, detail) {
  return { step, state: 'BLOCKED', reason, detail };
}

export async function exitEscalationFixtureReport(base) {
  const seed = await playbookMonitoringFixture(base, 'stale');
  const audit = await auditSnapshot(seed);
  const position = audit.playbook.management.positions.find(p => p.reconciled &&
    p.alerts.some(alert => alert.trigger === 'STOP_BREACH'));
  if (!position || audit.playbook.monitoring.state !== 'STALE') throw Error('PB8 requires the PB7 Desk stop fixture');
  const alert = position.alerts.find(item => item.trigger === 'STOP_BREACH');
  const working = await observeOrder(seed, position, target, { second: 1, status: 'WORKING' });
  if (working.match !== 'PARTIAL_OPEN' || working.status !== 'WORKING' || working.filledQty !== 0)
    throw Error('PB8 requires a reconciled working target');

  const results = await Promise.all(scenarios.map(async ({ id, label, cancellation, limit }) => {
    const trace = [
      { step: 'STOP_ALERT', state: 'OBSERVED', detail: 'PB7 raised a Desk stop alert during an entry halt.' },
      { step: 'WORKING_TARGET', state: 'OBSERVED', detail: 'Trading reconciled the working SELL LIMIT target.' },
      blocked('CANCEL_RESTING_TARGET', cancelBlock, 'Cancellation requires a separately admitted simulator write.'),
    ];
    const observations = [working];
    const result = { id, label, trace, observations };
    if (!cancellation) return result;
    const afterCancel = await observeOrder(seed, position, target, { ...cancellation, second: 2 });
    observations.push(afterCancel);
    if (afterCancel.match === 'MATCHED' && afterCancel.status === 'FILLED') {
      trace.push({ step: 'RECONCILE_TARGET', state: 'CLOSED', detail: 'The saved target filled. Stop escalation.' });
      return result;
    }
    if (afterCancel.match !== 'PARTIAL_CLOSED' || afterCancel.status !== 'CANCELLED') {
      trace.push(blocked('RECONCILE_TARGET', 'TARGET_CANCEL_UNCONFIRMED',
        'Reconcile the same account, order and remaining position before considering a replacement.'));
      return result;
    }
    if (afterCancel.filledQty > 0) {
      trace.push({ ...blocked('RECONCILE_TARGET', 'TARGET_CANCEL_WITH_FILLS',
        'The target is cancelled. Review the remaining position before considering a replacement.'),
      remainingQuantity: position.quantity - afterCancel.filledQty });
      return result;
    }
    trace.push({ step: 'RECONCILE_TARGET', state: 'OBSERVED', detail: 'Saved cancellation confirmed with zero fills.' },
      blocked('AGGRESSIVE_SELL_LIMIT', limitBlock, 'A new sell-to-close limit requires independent paper approval and simulator write authority.'));
    if (!limit) return result;
    const afterLimit = await observeOrder(seed, position, exit, { ...limit, second: 4 });
    observations.push(afterLimit);
    if (afterLimit.match === 'MATCHED' && afterLimit.status === 'FILLED') {
      trace.push({ step: 'CHECK_EXIT_LIMIT', state: 'CLOSED', detail: 'The saved exit limit filled. Stop escalation.', remainingQuantity: 0 });
      return result;
    }
    if (afterLimit.match !== 'PARTIAL_OPEN' || !['WORKING', 'PARTIAL'].includes(afterLimit.status)) {
      trace.push(blocked('CHECK_EXIT_LIMIT', 'EXIT_LIMIT_UNCONFIRMED', 'Reconcile the saved limit and its fills before further review.'));
      return result;
    }
    const partial = afterLimit.status === 'PARTIAL';
    trace.push({ step: 'CHECK_EXIT_LIMIT', state: partial ? 'PARTIALLY_FILLED' : 'UNFILLED',
      detail: partial ? 'The first saved check shows a partial fill.' : 'The first saved check shows zero fills.',
      remainingQuantity: position.quantity - afterLimit.filledQty },
    blocked('RECONCILE_EXIT_LIMIT', 'EXIT_LIMIT_STILL_WORKING',
      'Confirm the limit is terminal and reconcile the remaining position before any replacement. Cancellation requires N4b authority.'),
    blocked('MARKET_FALLBACK', marketBlock, partial
      ? 'OD-10 must decide whether a partial fill counts. The guard is LIMIT-only and simulator write authority is absent.'
      : 'OD-10 must decide whether market escalation is permitted. The guard is LIMIT-only and simulator write authority is absent.'));
    return result;
  }));

  return { schema: 'playbook-exit-escalation-fixtures/v1', source: 'SYNTHETIC', profile: audit.playbook.profile.id,
    alert, auditWitness: audit.witness, simulatorWrites: { state: 'BLOCKED',
      steps: ['PLACE_RESTING_TARGET', 'CANCEL_RESTING_TARGET', 'AGGRESSIVE_SELL_LIMIT'],
      prerequisites: ['Trading N4b admission and effect-specific recovery proof', 'Verified simulator alias',
        'Current signed grant for each effect and independent paper approval', 'Provider-enforced $0 proof'] },
    ownerDecision: { id: 'OD-10', detail: 'Decide whether market fallback is allowed and whether partial fills count at the first check.' },
    results, cost: audit.cost, effects: { brokerCalls: 0, ordersPlaced: 0, ordersModified: 0, ordersCancelled: 0 } };
}
