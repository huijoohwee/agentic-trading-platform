import { adviseExit, positionMarks, protectionNote } from './exit-advisor.mjs';
import { evaluateKillSwitch } from './kill-switch.mjs';
import { exactFields, projectPositionLedger } from './position-ledger.mjs';
import { playbookManagementRules } from './playbook-policy.mjs';
import { canonical, digest } from './rules.mjs';

export async function evaluateManagement(evidence, { input, rows, totals, profile, completedSession }) {
  if (!exactFields(evidence, ['schema', 'journal', 'observations']) || evidence.schema !== 'playbook-management/v1')
    throw Error('Invalid fixture management evidence');
  const evaluatedAt = input.evaluated_utc;
  const ledger = projectPositionLedger(evidence.journal, evaluatedAt);
  const marks = positionMarks(evidence.observations, evaluatedAt, ledger.positions);
  const rules = playbookManagementRules(profile.id);
  const observed = new Map(rows.IN_Positions.filter(row => row.qty > 0).map(row => [row.symbol_key, row]));
  const timing = { evaluatedAt, completedSession, calendar: input.playbook.calendar, freshnessPolicy: input.policy };
  const positions = ledger.positions.map(position => {
    const row = observed.get(position.symbol);
    const reconciled = row?.qty === position.quantity && row.avg_cost === position.entryPrice && row.ccy === position.currency;
    const advice = adviseExit(position, reconciled ? marks.get(position.positionId) : null, profile, rules, timing);
    if (reconciled) observed.delete(position.symbol);
    return { ...position, reconciled, ...advice };
  });
  const ledgerBound = !rows.invalid.some(row => row.sheet === 'IN_Positions') && observed.size === 0 &&
    positions.every(position => position.reconciled);
  let killSwitch = evaluateKillSwitch(profile, rules, ledger, evaluatedAt, totals.equity);
  const unavailable = !ledgerBound ? 'POSITION_LEDGER_UNRECONCILED' :
    positions.some(position => position.asset !== 'STOCK') ? 'MULTI_ASSET_EXPOSURE_UNDEFINED' : null;
  if (unavailable && killSwitch.outcome !== 'HALT')
    killSwitch = { ...killSwitch, outcome: 'REVIEW', reason: unavailable, sizeMultiplier: null };
  const ownerDecisions = [
    ...(profile.id === 'cloud' ? [{ id: 'OD-06', item: 'Cloud stop trigger basis' }] : []),
    { id: 'OD-08', item: 'Rearming after a daily-loss or peak-drawdown halt' },
    ...(profile.id === 'desk' ? [{ id: 'OD-08', item: 'Resetting the Desk three-loss size reduction' }] : []),
    { id: 'OD-09', item: 'Automatic extension classification and trailing-stop thresholds' },
  ];
  const report = { schema: 'playbook-management-report/v1', checkedAt: evaluatedAt, profileDigest: profile.digest,
    evidenceDigest: await digest(canonical(evidence)), rules, positions, unmatchedSymbols: [...observed.keys()].sort(),
    ledgerBound, killSwitch, protection: protectionNote, ownerDecisions };
  const positionFacts = Object.fromEntries(positions.filter(position => position.reconciled)
    .map(({ symbol, asset, sector, stop }) => [symbol, { asset, sector, stop }]));
  return { positionFacts, report: { ...report, digest: await digest(canonical(report)) } };
}
