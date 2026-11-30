import { marketTime } from './competition-rules.mjs';
import { decimalSign, decimalValue } from './landing.mjs';
import { sessionDate } from './playbook-history.mjs';
import { playbookLongCallRules, playbookProfile, policyValue } from './playbook-policy.mjs';
import { entryRiskSelection, maxWholeUnits } from './playbook-risk.mjs';
import { exactFields, fixtureId } from './position-ledger.mjs';
import { canonical, digest, evaluateFreshness, positive, utcMillis } from './rules.mjs';

const schema = 'playbook-long-call/v1';
const envelopeFields = ['schema', 'source', 'profile', 'evaluatedAt', 'side', 'effect', 'contract', 'quote', 'maxAgeMinutes', 'sizing'];
const contractFields = ['symbol', 'underlying', 'right', 'expiry', 'strike', 'multiplier', 'listing', 'currency'];
const calendarDay = day => utcMillis(day + 'T00:00:00Z');

function checkContract(input, rules) {
  const { contract, quote, evaluatedAt, side, effect, maxAgeMinutes } = input;
  const check = (state, reason, dte = null, delta = null) => ({ state, reason, dte, delta });
  if (side !== 'BUY' || effect !== 'OPEN') return check('FAIL', 'BUY_TO_OPEN_CALL_ONLY');
  if (!exactFields(contract, contractFields) || !fixtureId(contract.symbol) || !fixtureId(contract.underlying) ||
      !['CALL', 'PUT'].includes(contract.right) || !fixtureId(contract.listing) || !fixtureId(contract.currency) ||
      !sessionDate(contract.expiry) || !positive(contract.strike) ||
      !Number.isSafeInteger(contract.multiplier) || contract.multiplier <= 0)
    return check('UNKNOWN', 'CONTRACT_EVIDENCE_REQUIRED');
  if (contract.right !== 'CALL') return check('FAIL', 'BUY_TO_OPEN_CALL_ONLY');
  if (contract.listing !== 'US' || contract.currency !== 'USD') return check('FAIL', 'US_USD_CONTRACT_REQUIRED');
  const dte = (calendarDay(contract.expiry) - calendarDay(marketTime(evaluatedAt).day)) / 86_400_000;
  const [minDte, maxDte] = rules.dte.value;
  if (dte < minDte || dte > maxDte) return check('FAIL', 'DTE_OUTSIDE_WINDOW', dte);
  if (!exactFields(quote, ['symbol', 'delta', 'observedAt', 'freshness']) || quote.symbol !== contract.symbol)
    return check('UNKNOWN', 'CONTRACT_QUOTE_BINDING_REQUIRED', dte);
  const freshness = evaluateFreshness(quote, { maxAgeMinutes }, evaluatedAt);
  if (freshness.state !== 'PASS') return check(freshness.state, freshness.reason, dte);
  if (!Number.isFinite(quote.delta)) return check('UNKNOWN', 'DELTA_EVIDENCE_REQUIRED', dte);
  const [minDelta, maxDelta] = rules.delta.value;
  return quote.delta < minDelta || quote.delta > maxDelta
    ? check('FAIL', 'DELTA_OUTSIDE_WINDOW', dte, quote.delta)
    : check('PASS', 'LONG_CALL_WINDOW_MET', dte, quote.delta);
}

function assessSizing(input, profile, eligibility) {
  const basis = policyValue(profile, 'optionRiskBasis');
  const exposure = { decision: 'OD-03', reason: 'MULTI_ASSET_EXPOSURE_UNDEFINED',
    detail: 'Define portfolio exposure, concentration and heat across stocks and options before assigning a position size.' };
  const useStop = basis === 'entry-to-stop-times-multiplier';
  const deskDecision = useStop ? { decision: 'OD-01', reason: 'DESK_OPTION_STOP_CONVENTION_REQUIRED',
    detail: 'Confirm the premium-stop convention used to measure Desk option risk.' } : null;
  const result = (state, reason, preview = null, riskDecision = deskDecision) => ({
    state, reason, basis, quantity: null, preview, ownerDecisions: riskDecision ? [riskDecision, exposure] : [exposure],
  });
  if (eligibility.state !== 'PASS') return result('BLOCKED', 'ELIGIBILITY_REQUIRED');
  const evidence = input.sizing;
  if (!exactFields(evidence, ['equity', 'riskPct', 'entryPremium', 'stopPremium']) ||
      !positive(evidence.equity) || !positive(evidence.entryPremium))
    return result('UNKNOWN', 'EQUITY_AND_ENTRY_PREMIUM_REQUIRED');
  const selection = entryRiskSelection(profile, evidence.riskPct);
  if (selection.state === 'UNKNOWN')
    return result('UNKNOWN', selection.reason, null, { decision: 'OD-01', reason: selection.reason,
      detail: profile.id === 'cloud' ? 'Supply one explicit per-ticket Cloud risk percentage within the profile range.'
        : 'Supply a valid Desk risk percentage or use the profile ceiling.' });
  if (selection.state === 'FAIL') return result('FAIL', selection.reason);

  if (useStop && evidence.stopPremium === null)
    return result('UNKNOWN', 'DESK_OPTION_STOP_REQUIRED', null, { decision: 'OD-01', reason: 'DESK_OPTION_STOP_REQUIRED',
      detail: 'The Desk calculation requires an explicit stop expressed as an option premium.' });
  if (useStop && (!positive(evidence.stopPremium) || evidence.stopPremium >= evidence.entryPremium))
    return result('FAIL', 'INVALID_DESK_OPTION_STOP');
  if (!useStop && basis !== 'full-premium') return result('UNKNOWN', 'OPTION_RISK_BASIS_UNDEFINED');

  const { riskPct } = selection;
  const { multiplier } = input.contract;
  const riskRoom = [evidence.equity, riskPct, 0.01];
  const debit = [evidence.entryPremium, multiplier];
  const stop = useStop ? [evidence.stopPremium, multiplier] : null;
  const fullPremiumUsd = decimalValue([debit]);
  const riskPerContractUsd = decimalValue([debit, ...(stop ? [[-1, ...stop]] : [])]);
  const riskBudgetUsd = decimalValue([riskRoom]);
  if (![fullPremiumUsd, riskPerContractUsd, riskBudgetUsd].every(positive))
    return result('UNKNOWN', 'UNREPRESENTABLE_SIZING_INPUT');
  const maxContracts = maxWholeUnits(qty => decimalSign([riskRoom, [-qty, ...debit], ...(stop ? [[qty, ...stop]] : [])]) >= 0);
  return result('BLOCKED', exposure.reason, { scope: 'ENTRY_RISK_ONLY', riskPct, riskBudgetUsd,
    fullPremiumUsd, riskPerContractUsd, maxContracts });
}

export async function evaluateLongCall(input) {
  if (!exactFields(input, envelopeFields) || input.schema !== schema || input.source !== 'SYNTHETIC' ||
      utcMillis(input.evaluatedAt) === null) throw Error('Expected a synthetic long-call fixture envelope');
  const profile = await playbookProfile(input.profile);
  const rules = playbookLongCallRules();
  const eligibility = checkContract(input, rules);
  return { schema: 'playbook-long-call-report/v1', source: input.source, profile: profile.id,
    profileDigest: profile.digest, policySource: profile.source, rules, evaluatedAt: input.evaluatedAt,
    inputDigest: await digest(canonical(input)), eligibility, sizing: assessSizing(input, profile, eligibility) };
}

export async function longCallFixtureReport() {
  const evaluatedAt = '2026-11-19T15:00:00Z';
  const contract = { symbol: 'PB9.CALL', underlying: 'PB9', right: 'CALL', expiry: '2027-02-02', strike: 100,
    multiplier: 100, listing: 'US', currency: 'USD' };
  const quote = { symbol: contract.symbol, delta: 0.75, observedAt: evaluatedAt, freshness: 'realtime' };
  const sizing = { equity: 100_000, riskPct: 0.5, entryPremium: 2.5, stopPremium: null };
  const fixtures = [
    ['lower-boundary', '60 DTE and 0.70 delta', 'cloud', '2027-01-18', 0.70, sizing],
    ['upper-boundary', '90 DTE and 0.80 delta', 'cloud', '2027-02-17', 0.80, sizing],
    ['below-dte', '59 DTE', 'cloud', '2027-01-17', 0.75, sizing],
    ['above-dte', '91 DTE', 'cloud', '2027-02-18', 0.75, sizing],
    ['below-delta', '0.699 delta', 'cloud', contract.expiry, 0.699, sizing],
    ['above-delta', '0.801 delta', 'cloud', contract.expiry, 0.801, sizing],
    ['cloud-risk-missing', 'Cloud without a selected risk percentage', 'cloud', contract.expiry, quote.delta,
      { ...sizing, riskPct: null }],
    ['desk-stop-missing', 'Desk without a premium stop', 'desk', contract.expiry, quote.delta,
      { ...sizing, riskPct: null }],
    ['desk-stop', 'Desk with a premium stop', 'desk', contract.expiry, quote.delta,
      { ...sizing, riskPct: null, stopPremium: 1.5 }],
  ];
  const results = await Promise.all(fixtures.map(async ([id, label, profile, expiry, delta, riskEvidence]) => {
    const input = { schema, source: 'SYNTHETIC', profile, evaluatedAt, side: 'BUY', effect: 'OPEN',
      contract: { ...contract, expiry }, quote: { ...quote, delta }, maxAgeMinutes: 5, sizing: riskEvidence };
    return { id, label, input, report: await evaluateLongCall(input) };
  }));
  return { schema: 'playbook-long-call-fixtures/v1', source: 'SYNTHETIC', results };
}
