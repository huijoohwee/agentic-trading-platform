import { sma } from './indicators.mjs';
import { historySeries } from './playbook-history.mjs';
import { canonical, digest } from './rules.mjs';

export const playbookSectors = Object.freeze(['XLK', 'XLC', 'XLY', 'XLF', 'XLI', 'XLV', 'XLP', 'XLE', 'XLU', 'XLRE', 'XLB']);
const periods = [252, 126, 63, 21];
const weights = [0.30, 0.30, 0.20, 0.20];
const returns = closes => periods.map(period => (closes.at(-1) / closes.at(-period - 1) - 1) * 100);

export async function sectorStrength(history) {
  const input = historySeries(history, ['SPY', ...playbookSectors], 253);
  if (!input) return null;
  const benchmark = returns(input.series.SPY);
  const rows = playbookSectors.map(symbol => {
    const closes = input.series[symbol];
    const relativeReturns = returns(closes).map((value, index) => value - benchmark[index]);
    const composite = relativeReturns.reduce((total, value, index) => total + value * weights[index], 0);
    const averages = sma(closes, 50);
    const average50 = averages.at(-1);
    const average200 = sma(closes, 200).at(-1);
    const stageCap = average50 < average200;
    const stageAdjustment = stageCap ? 'CAP_30' : average50 > average200 && closes.at(-1) < average50 ? 'MINUS_10' : 'NONE';
    let reclaimStreak = 0;
    for (let i = closes.length - 1; Number.isFinite(averages[i]) && closes[i] > averages[i]; i--) reclaimStreak++;
    return { symbol, relativeReturns, composite, average50, average200, stageCap, stageAdjustment, reclaimStreak };
  });
  const ranked = rows.map(row => {
    const weaker = rows.filter(other => other.composite < row.composite).length;
    const ties = rows.filter(other => other.composite === row.composite).length;
    const rank = weaker + (ties + 1) / 2;
    const baseScore = 100 * (rank - 1) / 10;
    const score = row.stageCap ? Math.min(baseScore, 30) : baseScore - (row.stageAdjustment === 'MINUS_10' ? 10 : 0);
    const tier = row.stageCap || rank <= 4 ? 'WEAK' : rank >= 9 ? 'STRONG' : 'NEUTRAL';
    return { ...row, rank, score, tier };
  });
  const table = { schema: 'sector-strength/v1', asOfSession: input.sessions.at(-1), closedAt: input.closedAt,
    benchmark: 'SPY', rows: ranked, inputDigest: await digest(canonical(input)) };
  return { ...table, digest: await digest(canonical(table)) };
}
