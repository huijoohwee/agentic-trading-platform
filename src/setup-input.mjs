import { sessionDate } from './playbook-history.mjs';
import { canonical, digest, positive } from './rules.mjs';

const limit = 500;
const record = (value, fields) => value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length === fields.length && fields.every(key => Object.hasOwn(value, key));
const price = value => positive(value) && value <= Number.MAX_SAFE_INTEGER;
const volume = value => Number.isSafeInteger(value) && value >= 0;
const label = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,79}$/.test(value) &&
  !/(?:ghp_|github_pat_|xox[bap]-)/i.test(value);

export async function readSetupWindow(input) {
  if (input?.schema !== 'playbook-setup-window/v1' || input.source !== 'SYNTHETIC' ||
      typeof input.symbol !== 'string' || !/^[A-Z][A-Z0-9.:-]{0,31}$/.test(input.symbol) ||
      !sessionDate(input.asOfSession) || !Array.isArray(input.sessions) || !input.sessions.length ||
      input.sessions.length > limit || !Array.isArray(input.bars) || input.bars.length > limit ||
      Object.keys(input).some(key => !['schema', 'source', 'symbol', 'asOfSession', 'sessions', 'bars', 'review'].includes(key)))
    throw Error('Invalid synthetic daily setup window');

  const sessions = [...input.sessions];
  if (sessions.at(-1) !== input.asOfSession ||
      !sessions.every((session, i) => sessionDate(session) && (!i || session > sessions[i - 1])))
    throw Error('Expected increasing sessions through the closed evaluation session');

  const allowedSessions = new Set(sessions);
  const bars = [];
  for (const bar of input.bars) {
    if (!record(bar, ['session', 'open', 'high', 'low', 'close', 'volume']) ||
        !allowedSessions.has(bar.session) || bars.length && bar.session <= bars.at(-1).session ||
        ![bar.open, bar.high, bar.low, bar.close].every(price) || bar.low > Math.min(bar.open, bar.close) ||
        bar.high < Math.max(bar.open, bar.close) || bar.volume !== null && !volume(bar.volume))
      throw Error('Invalid, duplicate or future daily bar');
    bars.push({ ...bar });
  }

  const window = { schema: input.schema, source: input.source, symbol: input.symbol, asOfSession: input.asOfSession, sessions, bars };
  return { ...window, complete: bars.length === sessions.length, digest: await digest(canonical(window)) };
}

export function readSetupReview(value, setup, window) {
  if (value === undefined || value === null) return null;
  if (!record(value, ['setup', 'asOfSession', 'windowDigest', 'reference', 'observations']) ||
      value.setup !== setup || value.asOfSession !== window.asOfSession || value.windowDigest !== window.digest ||
      !label(value.reference) || !value.observations || typeof value.observations !== 'object' ||
      Array.isArray(value.observations) || Object.keys(value.observations).length > 16)
    throw Error('Setup review does not bind the named setup and closed bar window');
  return value;
}
