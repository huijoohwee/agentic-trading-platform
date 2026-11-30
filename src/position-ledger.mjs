import { marketTime } from './competition-rules.mjs';
import { decimalValue } from './landing.mjs';
import { positive, utcMillis } from './rules.mjs';
import { playbookSectors } from './sector-strength.mjs';

export const maxPlaybookEvents = 500;
const schema = 'playbook-position-ledger/v1';
export const fixtureId = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$/.test(value);
export const exactFields = (record, fields) => record && typeof record === 'object' && !Array.isArray(record) &&
  Object.keys(record).length === fields.length && fields.every(key => Object.hasOwn(record, key));
const amount = value => Number.isFinite(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER;
const price = value => positive(value) && amount(value);
const shares = value => Number.isSafeInteger(value) && value >= 0;
const positionFields = ['positionId', 'symbol', 'asset', 'sector', 'currency', 'multiplier', 'quantity',
  'entryPrice', 'stop', 'origin', 'realizedPnl'];
const updateFields = ['positionId', 'quantity', 'entryPrice', 'stop', 'realizedPnl'];

function openPosition(data, at) {
  const { positionId, symbol, asset, sector, currency, multiplier, quantity, entryPrice, stop, origin, realizedPnl } = data ?? {};
  if (!exactFields(data, positionFields) || !fixtureId(positionId) || !fixtureId(symbol) ||
      !['STOCK', 'OPTION'].includes(asset) || !(sector === null || playbookSectors.includes(sector)) ||
      currency !== 'USD' || !shares(multiplier) || !multiplier || asset === 'STOCK' && multiplier !== 1 ||
      !shares(quantity) || !quantity || !price(entryPrice) || !['PLAYBOOK', 'EXTERNAL'].includes(origin) ||
      !amount(realizedPnl) || origin === 'PLAYBOOK' && realizedPnl !== 0 ||
      !(stop === null || price(stop)) || origin === 'PLAYBOOK' && (stop === null || stop >= entryPrice))
    throw Error('Invalid position opening evidence');
  const originalRisk = origin === 'PLAYBOOK'
    ? decimalValue([[entryPrice, quantity, multiplier], [-stop, quantity, multiplier]]) : null;
  if (origin === 'PLAYBOOK' && !positive(originalRisk)) throw Error('Original risk cannot be represented');
  return { positionId, symbol, asset, sector, currency, multiplier, quantity, entryPrice, stop, origin, realizedPnl,
    openedAt: at, updatedAt: at, stopRecordedAt: stop === null ? null : at,
    originalQuantity: origin === 'PLAYBOOK' ? quantity : null, originalRisk, closedAt: null };
}

function revisePosition(position, data, at) {
  if (!exactFields(data, updateFields) || !position || position.closedAt || !shares(data.quantity) ||
      !price(data.entryPrice) || !amount(data.realizedPnl) || data.quantity <= position.quantity && data.entryPrice !== position.entryPrice ||
      !(data.stop === null && position.stop === null || price(data.stop) && (position.stop === null || data.stop >= position.stop)))
    throw Error('Invalid position update or decreasing stop');
  return { ...position, ...data, updatedAt: at,
    stopRecordedAt: data.stop === position.stop ? position.stopRecordedAt : at, closedAt: data.quantity === 0 ? at : null };
}

function capitalSample(data, at, samples) {
  const { day, equity, dayStartEquity, peakEquity } = data ?? {};
  const prior = samples.at(-1);
  if (!exactFields(data, ['day', 'equity', 'dayStartEquity', 'peakEquity']) || day !== marketTime(at).day ||
      !amount(equity) || !price(dayStartEquity) || !price(peakEquity) || peakEquity < Math.max(equity, dayStartEquity) ||
      prior && (prior.at >= at || prior.peakEquity > peakEquity || prior.day === day && prior.dayStartEquity !== dayStartEquity))
    throw Error('Invalid capital evidence, session baseline or peak');
  return { ...data, at };
}

export function projectPositionLedger(journal, evaluatedAt) {
  if (!exactFields(journal, ['schema', 'events']) || journal.schema !== schema || !Array.isArray(journal.events) ||
      journal.events.length > maxPlaybookEvents || utcMillis(evaluatedAt) === null) throw Error('Invalid fixture position ledger');
  const positions = new Map();
  const openSymbols = new Set();
  const samples = [];
  const closures = [];
  const ids = new Set();
  let previous = null;
  for (const event of journal.events) {
    if (!exactFields(event, ['id', 'type', 'at', 'data']) || !fixtureId(event.id) || ids.has(event.id) ||
        utcMillis(event.at) === null || event.at > evaluatedAt || previous !== null && event.at < previous)
      throw Error('Invalid, duplicate or out-of-sequence position ledger event');
    ids.add(event.id);
    previous = event.at;
    if (event.type === 'POSITION_OPENED') {
      const position = openPosition(event.data, event.at);
      if (positions.has(position.positionId) || openSymbols.has(position.symbol)) throw Error('Conflicting position identity');
      positions.set(position.positionId, position);
      openSymbols.add(position.symbol);
    } else if (event.type === 'POSITION_REVISED') {
      const position = revisePosition(positions.get(event.data?.positionId), event.data, event.at);
      positions.set(position.positionId, position);
      if (position.closedAt) {
        openSymbols.delete(position.symbol);
        closures.push({ positionId: position.positionId, at: event.at,
          pnl: position.origin === 'PLAYBOOK' ? position.realizedPnl : null });
      }
    } else if (event.type === 'CAPITAL_OBSERVED') {
      samples.push(capitalSample(event.data, event.at, samples));
    } else throw Error('Unsupported position ledger event');
  }
  return { positions: [...positions.values()].filter(position => position.quantity > 0), samples, closures };
}
