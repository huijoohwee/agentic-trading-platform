import { decimalSign } from './landing.mjs';
import { policyValue } from './playbook-policy.mjs';

function crosses(current, baseline, limit) {
  const comparison = decimalSign([[baseline, 100], [-current, 100], [-baseline, limit.pct]]);
  return limit.inclusive ? comparison >= 0 : comparison > 0;
}

export function evaluateKillSwitch(profile, rules, ledger, evaluatedAt, equity) {
  const dailyLimit = policyValue(profile, 'dailyLoss');
  const peakLimit = policyValue(profile, 'peakDrawdown');
  // Retain the first trigger in the ledger so later marks cannot reset an unresolved halt.
  const daily = ledger.samples.find(sample => crosses(sample.equity, sample.dayStartEquity, dailyLimit));
  const drawdown = ledger.samples.find(sample => crosses(sample.equity, sample.peakEquity, peakLimit));
  let reduced = false;
  let unknown = false;
  let losses = 0;
  let wins = 0;
  for (const { pnl } of ledger.closures) {
    losses = pnl < 0 ? losses + 1 : 0;
    wins = pnl > 0 ? wins + 1 : 0;
    if (pnl === null) unknown = true;
    if (losses >= rules.lossCount.value) reduced = true;
    if (rules.recoveryWins.value !== null && wins >= rules.recoveryWins.value) {
      reduced = false;
      unknown = false;
    }
  }
  const latest = ledger.samples.at(-1);
  const capitalBound = latest?.at === evaluatedAt && latest.equity === equity;
  const triggers = [];
  if (daily) triggers.push({ reason: 'DAILY_LOSS_HALT', at: daily.at, restart: 'OWNER_DECISION' });
  if (drawdown) triggers.push({ reason: 'PEAK_DRAWDOWN_HALT', at: drawdown.at, restart: 'OWNER_DECISION',
    ...(profile.id === 'cloud' && { posture: 'DEFENSE', writtenReviewRequired: true }) });
  const outcome = triggers.length ? 'HALT' : !capitalBound || unknown ? 'REVIEW' : reduced ? 'REDUCE' : 'RUN';
  const reason = triggers[0]?.reason ?? (!capitalBound ? 'CAPITAL_EVIDENCE_UNBOUND' :
    unknown ? 'CLOSED_POSITION_RESULT_UNAVAILABLE' : reduced ? 'THREE_LOSS_REDUCTION' : 'RISK_LIMITS_CLEAR');
  return { outcome, reason, triggers, capitalBound, consecutiveLosses: losses, consecutiveWins: wins,
    sizeMultiplier: outcome === 'HALT' || outcome === 'REVIEW' ? null : reduced ? rules.reducedRiskPct.value / 100 : 1,
    reductionReset: reduced && rules.recoveryWins.value === null ? 'OWNER_DECISION' : null };
}
