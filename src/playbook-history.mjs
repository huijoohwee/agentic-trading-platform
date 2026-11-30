import { marketTime } from './competition-rules.mjs';
import { positive, utcMillis } from './rules.mjs';

export const sessionDate = day => typeof day === 'string' && /^\d{4}-\d\d-\d\d$/.test(day) &&
  utcMillis(day + 'T00:00:00Z') !== null;

// The fixture supplies a common session index and the time of the final completed close.
export function historySeries(history, symbols, minimum) {
  if (!Array.isArray(history?.sessions) || history.sessions.length < minimum ||
      history.sessions.length > 500 || history.adjusted !== true || utcMillis(history.closedAt) === null ||
      !history.sessions.every((day, i, days) => sessionDate(day) && (i === 0 || days[i - 1] < day)) ||
      marketTime(history.closedAt).day !== history.sessions.at(-1)) return null;
  const { sessions, closedAt } = history;
  const series = {};
  for (const symbol of symbols) {
    const closes = history.series?.[symbol];
    if (!Array.isArray(closes) || closes.length !== sessions.length ||
        !Array.from(closes).every(value => positive(value) && value <= Number.MAX_SAFE_INTEGER && value >= 1 / Number.MAX_SAFE_INTEGER))
      return null;
    series[symbol] = closes.slice();
  }
  return { sessions: sessions.slice(), closedAt, series };
}

export function regularSessions(calendar) {
  if (!calendar || typeof calendar !== 'object' || Array.isArray(calendar)) return null;
  const days = Object.keys(calendar).sort();
  if (!days.length || days.length > 500 || !days.every(day => {
    const { open, close } = calendar[day] ?? {};
    return sessionDate(day) && Number.isInteger(open) && Number.isInteger(close) && open >= 0 && close > open && close < 1440;
  })) return null;
  return days;
}
