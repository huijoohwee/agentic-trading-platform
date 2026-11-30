import { smooth } from './indicators.mjs';
import { historySeries } from './playbook-history.mjs';
import { canonical, digest, utcMillis } from './rules.mjs';

const postures = new Set(['FULL', 'CAUTIOUS', 'DEFENSE', 'CASH']);
const riskOn = new Set(['FULL', 'CAUTIOUS']);
export const riskOwnerKey = key => typeof key === 'string' && /^[A-Za-z][A-Za-z0-9_.:/-]{0,79}$/.test(key);

export async function regimeReading(history) {
  const input = historySeries(history, ['QQQ'], 20);
  if (!input) return null;
  const close = input.series.QQQ.at(-1);
  const ema20 = smooth(input.series.QQQ, 20).at(-1);
  const position = close > ema20 ? 'ABOVE' : close < ema20 ? 'BELOW' : 'EQUAL';
  const reading = { schema: 'regime-reading/v1', asOfSession: input.sessions.at(-1),
    closedAt: input.closedAt, close, ema20, position, inputDigest: await digest(canonical(input)) };
  return { ...reading, digest: await digest(canonical(reading)) };
}

export async function recordDirective({ posture, authorKey, issuedAt, expiresAt }, reading, sector, profile) {
  const issued = utcMillis(issuedAt), expires = utcMillis(expiresAt);
  if (!reading || !sector || !profile || !postures.has(posture) || !riskOwnerKey(authorKey) ||
      issued === null || expires === null || expires <= issued || issued < utcMillis(reading.closedAt) ||
      reading.asOfSession !== sector.asOfSession || (riskOn.has(posture) && reading.position !== 'ABOVE'))
    throw Error('Directive is inconsistent with its reading, owner or validity window');
  const directive = { schema: 'directive/v1', posture, authorKey, issuedAt, expiresAt,
    profileRevision: profile.revision, profileDigest: profile.digest, readingDigest: reading.digest, sectorDigest: sector.digest };
  return { ...directive, digest: await digest(canonical(directive)) };
}

export async function inspectDirective(supplied, reading, sector, profile, evaluatedAt) {
  if (!supplied) return 'DIRECTIVE_MISSING';
  if (!reading || !sector) return 'DIRECTIVE_EVIDENCE_UNAVAILABLE';
  if (supplied.readingDigest !== reading.digest || supplied.sectorDigest !== sector.digest ||
      supplied.profileRevision !== profile.revision || supplied.profileDigest !== profile.digest) return 'DIRECTIVE_STALE';
  const expires = utcMillis(supplied.expiresAt);
  if (expires !== null && expires <= utcMillis(evaluatedAt)) return 'DIRECTIVE_EXPIRED';
  const rebuilt = await recordDirective(supplied, reading, sector, profile).catch(() => null);
  if (!rebuilt || canonical(rebuilt) !== canonical(supplied) || supplied.issuedAt > evaluatedAt) return 'DIRECTIVE_INVALID';
  return null;
}
