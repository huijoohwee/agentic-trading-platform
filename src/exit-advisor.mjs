import { marketTime } from './competition-rules.mjs';
import { decimalSign, decimalValue } from './landing.mjs';
import { exactFields, fixtureId } from './position-ledger.mjs';
import { policyValue } from './playbook-policy.mjs';
import { evaluateFreshness, positive, utcMillis } from './rules.mjs';

export const protectionNote = 'Protection is absent between checks. A recorded level does not create a broker stop.';
const signalFields = ['kind', 'reference'];

function inspectMark(mark, { evaluatedAt, completedSession, calendar, freshnessPolicy }) {
  if (!mark) return false;
  const { basis, observedAt } = mark;
  if (basis === 'close') {
    const { day, minute } = marketTime(observedAt);
    return day === completedSession && minute === calendar?.[day]?.close && observedAt.endsWith(':00Z');
  }
  return evaluateFreshness({ observedAt, freshness: mark.freshness }, freshnessPolicy, evaluatedAt).state === 'PASS';
}

export function positionMarks(observations, evaluatedAt, positions) {
  if (!Array.isArray(observations) || observations.length > positions.length) throw Error('Invalid fixture mark inventory');
  const open = new Set(positions.map(position => position.positionId));
  const marks = new Map();
  for (const mark of observations) {
    if (!exactFields(mark, ['positionId', 'price', 'basis', 'observedAt', 'freshness', 'signals']) ||
        !open.has(mark.positionId) || marks.has(mark.positionId) || !positive(mark.price) ||
        !['close', 'intraday'].includes(mark.basis) || utcMillis(mark.observedAt) === null || mark.observedAt > evaluatedAt ||
        !(mark.basis === 'close' ? mark.freshness === null : ['realtime', 'delayed', 'unknown'].includes(mark.freshness)) ||
        !Array.isArray(mark.signals) || mark.signals.length > 2 ||
        !mark.signals.every(signal => exactFields(signal, signalFields) && fixtureId(signal.reference) &&
          ['SECOND_EXTENSION', 'WEDGE_DROP'].includes(signal.kind)) ||
        new Set(mark.signals.map(signal => signal.kind)).size !== mark.signals.length) throw Error('Invalid or ambiguous fixture mark');
    marks.set(mark.positionId, mark);
  }
  return marks;
}

export function adviseExit(position, mark, profile, rules, timing) {
  const { evaluatedAt: checkedAt } = timing;
  const usable = inspectMark(mark, timing) && mark.observedAt >= position.updatedAt;
  const stopBasis = position.asset === 'STOCK' ? policyValue(profile, 'stopBasisStock') : rules.optionStopBasis.value;
  const stopStatus = position.stop === null ? 'STOP_UNRECORDED' : stopBasis === null ? 'STOP_BASIS_UNDEFINED' :
    !usable || mark.basis !== stopBasis ? 'STOP_BASIS_OBSERVATION_REQUIRED' : mark.price <= position.stop ? 'BREACHED' : 'CLEAR';
  const gainTerms = usable ? [[position.realizedPnl], [mark.price, position.quantity, position.multiplier],
    [-position.entryPrice, position.quantity, position.multiplier]] : null;
  const gain = gainTerms ? decimalValue(gainTerms) : null;
  const ratio = gain !== null && positive(position.originalRisk) ? gain / position.originalRisk : null;
  const rMultiple = Number.isFinite(ratio) ? ratio : null;
  const alerts = [];
  function alert(trigger, guidance, evidence = null) {
    alerts.push({ schema: 'exit-alert/v1', positionId: position.positionId, symbol: position.symbol, trigger,
      basis: mark.basis, observedAt: mark.observedAt, checkedAt, guidance, evidence, protection: protectionNote });
  }
  if (stopStatus === 'BREACHED') alert('STOP_BREACH', 'Review an exit or reduction at the structural stop.');
  if (usable) {
    for (const signal of mark.signals) {
      if (signal.kind === 'SECOND_EXTENSION')
        alert(signal.kind, 'Review trimming one-third to one-half of the position.', signal.reference);
      else alert(signal.kind, 'Review exiting the remaining position after the confirmed wedge drop.', signal.reference);
    }
    if (positive(position.originalRisk) && decimalSign([...gainTerms, [-rules.takeProfitR.value, position.originalRisk]]) >= 0)
      alert('PROFIT_R_TARGET', 'Review scaling out while retaining a trailing core.');
  }
  return { stopBasis, stopStatus, observedPrice: usable ? mark.price : null, rMultiple, alerts };
}
