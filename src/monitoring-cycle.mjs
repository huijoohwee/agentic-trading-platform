import { protectionNote } from './exit-advisor.mjs';
import { exactFields, fixtureId } from './position-ledger.mjs';
import { canonical, digest, utcMillis } from './rules.mjs';

const evidenceSchema = 'playbook-monitoring-evidence/v1';
const heartbeatSchema = 'playbook-monitoring-heartbeat/v1';
const heartbeatFields = ['schema', 'cycleId', 'checkedAt', 'profileDigest', 'accountAlias',
  'role', 'status', 'failure', 'managementDigest', 'auditHead', 'digest'];
const hexDigest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
export const validMonitoringAge = value => Number.isSafeInteger(value) && value > 0;

const failures = ['MONITORING_EVALUATION_FAILED', 'MONITORING_LANDING_REJECTED',
  'MONITORING_LEDGER_UNRECONCILED', 'MONITORING_MARKS_UNAVAILABLE'];
const ownerDecisions = Object.freeze([
  'Monitoring cadence and maximum heartbeat age by profile',
  'Operator alert channel, recipient and acknowledgment',
  'Entry recovery after a heartbeat incident',
]);

function exitCheckFailure(management) {
  if (!management?.ledgerBound) return 'MONITORING_LEDGER_UNRECONCILED';
  return management.positions.some(position => position.observedPrice === null) ? 'MONITORING_MARKS_UNAVAILABLE' : null;
}

export async function monitoringHeartbeat({ cycleId, checkedAt, profileDigest, accountAlias }, audit) {
  if (!fixtureId(cycleId) || utcMillis(checkedAt) === null || !hexDigest(profileDigest) || !fixtureId(accountAlias))
    throw Error('Invalid monitoring cycle identity');
  const management = audit?.playbook?.management;
  if (audit && (audit.playbook?.profile.digest !== profileDigest || management?.checkedAt !== checkedAt))
    throw Error('Monitoring audit binding differs');
  const failure = !audit ? 'MONITORING_EVALUATION_FAILED' : audit.rowsRejected.length
    ? 'MONITORING_LANDING_REJECTED' : exitCheckFailure(management);
  const record = { schema: heartbeatSchema, cycleId, checkedAt, profileDigest, accountAlias, role: 'advisor',
    status: failure ? 'FAILED' : 'COMPLETED', failure,
    managementDigest: management?.digest ?? null, auditHead: audit?.witness.head ?? null };
  return { ...record, digest: await digest(canonical(record)) };
}

export function monitoringEvidence(maxAgeSeconds, heartbeat) {
  return { schema: evidenceSchema, maxAgeSeconds, heartbeat };
}

async function validHeartbeat(heartbeat, { profileDigest, accountAlias }) {
  if (!exactFields(heartbeat, heartbeatFields) || !fixtureId(heartbeat.cycleId) ||
      heartbeat.schema !== heartbeatSchema || heartbeat.role !== 'advisor' ||
      utcMillis(heartbeat.checkedAt) === null || heartbeat.profileDigest !== profileDigest ||
      heartbeat.accountAlias !== accountAlias) return false;
  const { digest: claimed, status, failure, auditHead, managementDigest, ...binding } = heartbeat;
  const evaluated = hexDigest(auditHead) && hexDigest(managementDigest);
  const validStatus = status === 'COMPLETED' ? failure === null && evaluated
    : status === 'FAILED' && failures.includes(failure) && (failure === failures[0]
      ? auditHead === null && managementDigest === null : evaluated);
  return validStatus && claimed === await digest(canonical({ ...binding, status, failure, auditHead, managementDigest }));
}

export async function evaluateWatchdog(evidence, { checkedAt, profileDigest, accountAlias, management }) {
  const configured = exactFields(evidence, ['schema', 'maxAgeSeconds', 'heartbeat']) &&
    evidence.schema === evidenceSchema && validMonitoringAge(evidence.maxAgeSeconds);
  const heartbeat = configured ? evidence.heartbeat : null;
  const maxAgeSeconds = configured ? evidence.maxAgeSeconds : null;
  const valid = heartbeat !== null && await validHeartbeat(heartbeat, { profileDigest, accountAlias });
  const ageSeconds = valid ? (utcMillis(checkedAt) - utcMillis(heartbeat.checkedAt)) / 1000 : null;
  let state = 'UNAVAILABLE', reason = 'MONITORING_POLICY_REQUIRED';
  if (configured && heartbeat === null) reason = 'MONITORING_HEARTBEAT_MISSING';
  else if (configured && !valid) reason = 'MONITORING_HEARTBEAT_INVALID';
  else if (valid && ageSeconds < 0) reason = 'MONITORING_HEARTBEAT_FUTURE';
  else if (valid && heartbeat.status === 'FAILED') {
    state = 'FAILED';
    reason = heartbeat.failure;
  } else if (valid && ageSeconds > maxAgeSeconds) {
    state = 'STALE';
    reason = 'MONITORING_HEARTBEAT_STALE';
  } else if (valid) {
    reason = exitCheckFailure(management) ?? 'MONITORING_HEARTBEAT_CURRENT';
    if (reason === 'MONITORING_HEARTBEAT_CURRENT') state = 'CURRENT';
  }
  const entriesBlocked = state !== 'CURRENT';
  const alert = entriesBlocked ? { schema: 'playbook-watchdog-alert/v1', recipientRole: 'operator',
    checkedAt, reason, protection: protectionNote } : null;
  const report = { schema: 'playbook-watchdog-report/v1', profileDigest, checkedAt, state, reason, entriesBlocked,
    maxAgeSeconds, ageSeconds, heartbeat: valid ? heartbeat : null, alert, ownerDecisions };
  return { ...report, digest: await digest(canonical(report)) };
}
