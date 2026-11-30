import { sma, smooth } from './indicators.mjs';
import { decimalSign } from './landing.mjs';
import { sessionDate } from './playbook-history.mjs';
import { playbookSetupNames } from './playbook-policy.mjs';
import { canonical, digest, positive, utcMillis } from './rules.mjs';
import { readSetupReview, readSetupWindow } from './setup-input.mjs';

const closed = level => ({ basis: 'CLOSE', level });
const below = (level, basis) => ({ relation: 'BELOW', basis, level });
const spansBand = (bar, levels) => bar.low <= Math.max(...levels) && bar.high >= Math.min(...levels);
const recapturesBand = (bar, levels, previousBar, previousLevels) =>
  bar.close > Math.max(...levels) && previousBar.close <= Math.max(...previousLevels);
const maxHigh = bars => Math.max(...bars.map(bar => bar.high));
const minLow = bars => Math.min(...bars.map(bar => bar.low));

function reversal({ bar, ema, expectVolume, judge }) {
  judge('extensionFrom10Ema', 'EXTENSION_10_EMA');
  judge('reversalBar', 'REVERSAL_BAR_SHAPE');
  judge('higherTimeframeSupport', 'HIGHER_TIMEFRAME_SUPPORT');
  judge('heavyVolume', 'HEAVY_VOLUME');
  expectVolume();
  const levels = ema();
  return { trigger: closed(bar.close), invalidation: [below(bar.low, 'REVERSAL_LOW')],
    objective: levels ? { basis: 'EMA_20', level: levels[1] } : null };
}

function wedge({ bar, prev, ema, index, windowBefore, judge, requireCondition }) {
  judge('emaConvergence', 'EMA_CONVERGENCE');
  judge('tightRange', 'TIGHT_RANGE');
  judge('indexRelativeStrength', 'INDEX_RELATIVE_STRENGTH');
  const consolidation = windowBefore('consolidation', 'CONSOLIDATION_WINDOW');
  const levels = ema();
  const previous = ema(index - 1);
  if (levels && previous)
    requireCondition(recapturesBand(bar, levels, prev, previous), 'NO_EMA_RECAPTURE');
  return { trigger: closed(bar.close), invalidation: consolidation ? [below(minLow(consolidation), 'CONSOLIDATION_LOW')] : [] };
}

function crossback({ bar, bars, ema, index, observations, judge, undefinedTerm, requireCondition, requireData }) {
  judge('priorWedgePop', 'PRIOR_WEDGE_POP');
  const wedgeSession = Object.hasOwn(observations, 'wedgeSession') ? observations.wedgeSession : null;
  const wedgeIndex = bars.findIndex(row => row.session === wedgeSession);
  if (wedgeSession === null) undefinedTerm('WEDGE_SESSION');
  else if (requireData(wedgeIndex >= 0, 'PRIOR_WEDGE_BAR_REQUIRED'))
    requireCondition(wedgeIndex < index, 'WEDGE_MUST_PRECEDE_PULLBACK');
  const levels = ema();
  if (levels) requireCondition(spansBand(bar, levels) && bar.close >= Math.max(...levels), 'NO_EMA_PULLBACK_HOLD_OR_RECLAIM');
  if (wedgeIndex >= 0 && wedgeIndex < index) {
    const wedge = ema(wedgeIndex);
    const beforeWedge = ema(wedgeIndex - 1);
    if (wedge && beforeWedge) {
      requireCondition(recapturesBand(bars[wedgeIndex], wedge, bars[wedgeIndex - 1], beforeWedge), 'PRIOR_WEDGE_RECAPTURE_MISSING');
      for (let i = wedgeIndex + 1; i < index; i++) {
        if (spansBand(bars[i], ema(i))) { requireCondition(false, 'PULLBACK_NOT_FIRST'); break; }
      }
    }
  }
  return { trigger: closed(bar.close), invalidation: [below(bar.low, 'PULLBACK_LOW'),
    ...(levels ? [below(Math.min(...levels), 'EMA_BAND_LOW')] : [])] };
}

function baseBreak({ bar, prev, ema, windowBefore, observations, judge, undefinedTerm, requireCondition }) {
  judge('multiWeekBase', 'MULTI_WEEK_BASE');
  judge('emaSupport', 'EMA_SUPPORT');
  const base = windowBefore('base', 'BASE_WINDOW');
  const levels = ema();
  const support = Object.hasOwn(observations, 'supportEma') ? observations.supportEma : null;
  if (support === null) undefinedTerm('SUPPORTING_EMA_SELECTION');
  else requireCondition(support === 10 || support === 20, 'INVALID_SUPPORTING_EMA');
  if (base) {
    const high = maxHigh(base);
    requireCondition(bar.close > high && prev.close <= high, 'NO_BASE_BREAKOUT');
  }
  return { trigger: base ? closed(maxHigh(base)) : null,
    invalidation: levels && (support === 10 || support === 20)
      ? [{ relation: 'LOSS_OF_SUPPORT', basis: 'EMA_' + support, level: levels[support === 10 ? 0 : 1] }] : [] };
}

function canSlim({ bar, prev, bars, index, observations, windowBefore, judge, undefinedTerm, priceEvidence,
  requireData, requireCondition }) {
  const base = windowBefore('base', 'BASE_WINDOW');
  const pattern = Object.hasOwn(observations, 'pattern') ? observations.pattern : null;
  const patterns = ['CUP_AND_HANDLE', 'DOUBLE_BOTTOM', 'FLAT_BASE', 'MONTHLY_BASE'];
  if (pattern === null) undefinedTerm('CAN_SLIM_PATTERN_CLASSIFICATION');
  else requireCondition(patterns.includes(pattern), 'UNSUPPORTED_CAN_SLIM_PATTERN');
  judge('qualifiedPattern', 'CAN_SLIM_PATTERN_QUALIFICATION');
  if (base && pattern === 'FLAT_BASE') {
    const span = utcMillis(base.at(-1).session + 'T00:00:00Z') - utcMillis(base[0].session + 'T00:00:00Z');
    requireCondition(span >= 6 * 7 * 86400000, 'FLAT_BASE_SHORTER_THAN_SIX_WEEKS');
  }

  const pivot = priceEvidence('pivot', 'REVIEWED_PIVOT');
  if (pivot !== null && base) requireCondition(pivot >= minLow(base) && pivot <= maxHigh(base), 'PIVOT_OUTSIDE_BASE');
  if (pivot !== null && prev) requireCondition(bar.close > pivot && prev.close <= pivot, 'NO_PIVOT_BREAKOUT');
  const prior = bars.slice(Math.max(0, index - 50), index);
  const volumeComplete = prior.length === 50 && bar.volume !== null && prior.every(row => row.volume !== null);
  let averageVolume = null;
  if (requireData(volumeComplete, 'PRIOR_50_SESSIONS_OF_VOLUME_REQUIRED')) {
    averageVolume = sma(prior.map(row => row.volume), 50).at(-1);
    // 100 × trigger volume ≥ 3 × previous 50-day volume sum.
    requireCondition(averageVolume > 0 && decimalSign([[bar.volume, 100], ...prior.map(row => [-row.volume, 3])]) >= 0,
      'BREAKOUT_VOLUME_BELOW_REQUIREMENT');
  }
  return { trigger: pivot === null ? null : closed(pivot), invalidation: [{ relation: 'AT_LEVEL', basis: 'BREAKOUT_LOW', level: bar.low }],
    ...(averageVolume === null ? {} : { averageVolume50: averageVolume }) };
}

function gap({ bar, prev, windowBefore, judge, priceEvidence, requireCondition, requireData }) {
  judge('qualifiedBase', 'GAP_BASE_QUALIFICATION');
  judge('catalyst', 'CATALYST_QUALIFICATION');
  const base = windowBefore('base', 'BASE_WINDOW');
  const resistance = priceEvidence('resistance', 'REVIEWED_RESISTANCE');
  if (resistance !== null && base)
    requireCondition(resistance >= minLow(base) && resistance <= maxHigh(base), 'RESISTANCE_OUTSIDE_BASE');
  if (requireData(Boolean(prev), 'PREVIOUS_SESSION_REQUIRED')) {
    requireCondition(bar.open > prev.high, 'NO_OPENING_GAP');
    if (resistance !== null) requireCondition(bar.open > resistance && prev.close <= resistance, 'NO_GAP_THROUGH_RESISTANCE');
  }
  return { trigger: resistance === null ? null : { basis: 'OPEN', level: resistance },
    invalidation: [{ relation: 'AT_LEVEL', basis: 'GAP_DAY_LOW', level: bar.low, knownAt: 'CLOSE' }] };
}

function ignite({ bar, expectVolume, judge }) {
  judge('wideRange', 'WIDE_RANGE');
  judge('heavyVolume', 'HEAVY_VOLUME');
  judge('continuation', 'CONTINUATION_CONTEXT');
  expectVolume();
  return { trigger: closed(bar.close), invalidation: [below(bar.low, 'IGNITE_BAR_LOW')] };
}

function contraction({ bar, bars, index, judge, requireData, requireCondition }) {
  judge('advance', 'PRIOR_ADVANCE');
  judge('dryingVolume', 'DRYING_VOLUME');
  if (!requireData(index >= 3, 'CONTRACTION_HISTORY_REQUIRED')) return {};
  let start = index;
  while (start > 1) {
    const inner = bars[start - 1], outer = bars[start - 2];
    if (!(inner.high < outer.high && inner.low > outer.low)) break;
    start--;
  }
  const inside = bars.slice(start, index);
  if (!requireCondition(inside.length >= 2, 'FEWER_THAN_TWO_INSIDE_BARS')) return {};
  const volumes = bars.slice(start - 1, index).map(row => row.volume);
  if (requireData(volumes.every(value => value !== null), 'CONTRACTION_VOLUME_MISSING'))
    requireCondition(volumes.slice(1).every((value, i) => value < volumes[i]), 'CONTRACTION_VOLUME_NOT_DECLINING');
  const level = maxHigh(inside);
  requireCondition(bar.close > level, 'NO_CONTRACTION_BREAKOUT');
  return { trigger: closed(level), invalidation: [below(minLow(inside), 'CONTRACTION_LOW')], insideBars: inside.length };
}

const detectors = new Map([
  ['Reversal Extension', reversal], ['Wedge Pop', wedge], ['EMA Crossback', crossback], ['Base n’ Break', baseBreak],
  ['CAN SLIM breakout', canSlim], ['Buyable gap-up', gap], ['Ignite Bar', ignite], ['Volatility contraction', contraction],
]);

export async function detectLongSetup(setup, input) {
  if (!playbookSetupNames.includes(setup) || !detectors.has(setup)) throw Error('Unknown long setup');
  const detector = detectors.get(setup);
  const window = await readSetupWindow(input);
  const review = readSetupReview(input.review, setup, window);
  const result = { schema: 'playbook-setup-result/v1', setup, symbol: window.symbol, asOfSession: window.asOfSession,
    inputDigest: window.digest, reviewReference: review?.reference ?? null,
    reviewDigest: review ? await digest(canonical(review)) : null };
  if (!window.complete) return { ...result, state: 'INSUFFICIENT_DATA', findings: [{ state: 'INSUFFICIENT_DATA', reason: 'MISSING_DAILY_BAR' }] };

  const { bars } = window;
  const index = bars.length - 1;
  const observations = review?.observations ?? {};
  const findings = [];
  const read = key => Object.hasOwn(observations, key) ? observations[key] : null;
  const requireCheck = (state, condition, reason) => { if (!condition) findings.push({ state, reason }); return condition; };
  const requireCondition = (condition, reason) => requireCheck('REJECTED', condition, reason);
  const requireData = (condition, reason) => requireCheck('INSUFFICIENT_DATA', condition, reason);
  const undefinedTerm = reason => requireCheck('UNDEFINED', false, reason);
  const judge = (key, term) => {
    const value = read(key);
    if (value === true) return;
    if (value === false) requireCondition(false, term + '_REVIEW_REJECTED');
    else undefinedTerm(term + '_UNDEFINED');
  };
  let fast, slow;
  const ema = (at = index) => {
    if (!requireData(at >= 19, 'EMA_WARMUP_REQUIRED')) return null;
    if (!fast) {
      const closes = bars.map(bar => bar.close);
      fast = smooth(closes, 10);
      slow = smooth(closes, 20);
    }
    return [fast[at], slow[at]];
  };
  const windowBefore = (key, term) => {
    const range = read(key);
    if (range === null) { undefinedTerm(term + '_UNDEFINED'); return null; }
    if (!requireCondition(sessionDate(range?.start) && sessionDate(range?.end) && range.start <= range.end &&
        range.end < window.asOfSession, term + '_OUTSIDE_PRIOR_BARS')) return null;
    const start = bars.findIndex(bar => bar.session === range?.start);
    const end = bars.findIndex(bar => bar.session === range?.end);
    if (!requireData(start >= 0 && end >= 0, term + '_BARS_REQUIRED')) return null;
    return bars.slice(start, end + 1);
  };
  const priceEvidence = (key, term) => {
    const level = read(key);
    if (level === null) { undefinedTerm(term + '_UNDEFINED'); return null; }
    return requireCondition(positive(level), term + '_INVALID') ? level : null;
  };

  const bar = bars[index];
  const detection = detector({ bars, bar, prev: bars[index - 1], index, observations, ema, windowBefore, judge,
    requireData, requireCondition, undefinedTerm, priceEvidence,
    expectVolume: () => requireData(bar.volume !== null, 'SIGNAL_BAR_VOLUME_MISSING') });
  const state = ['REJECTED', 'INSUFFICIENT_DATA', 'UNDEFINED'].find(state => findings.some(item => item.state === state)) ?? 'DETECTED';
  if (state === 'DETECTED') {
    const { trigger } = detection;
    return { ...result, state, findings, ...detection,
      trigger: { ...trigger, observedPrice: trigger.basis === 'OPEN' ? bar.open : bar.close } };
  }
  return { ...result, state, findings };
}
