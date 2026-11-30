import { boundedJson, requireThat, sha, utcMillis } from './core.mjs';
import { appendEvent } from './store.mjs';
import { auditSnapshot } from '../src/local-audit.mjs';
import { monitoringEvidence, monitoringHeartbeat } from '../src/monitoring-cycle.mjs';
import { playbookProfile } from '../src/playbook-policy.mjs';
import { fixtureId } from '../src/position-ledger.mjs';

const started = 'MONITORING_CYCLE_STARTED';
const finished = 'MONITORING_CYCLE_FINISHED';
const watched = 'MONITORING_WATCHDOG_CHECKED';
const latestStart = state => state.events.findLast(event => event.type === started);
const completion = (state, cycleId) => state.events.find(event => event.id === finished + ':' + cycleId);
const exitAlerts = audit => audit?.playbook?.management?.positions.flatMap(position => position.alerts) ?? [];
const skipUnchanged = { readOnlyWhen: result => !result.changed };

async function fixtureBinding(input) {
  requireThat(input?.schema === 'trading-local-audit/v1' && input.source === 'SYNTHETIC' &&
    fixtureId(input.account_alias) && !/^\d+$/.test(input.account_alias) && fixtureId(input.run_id) &&
    utcMillis(input.evaluated_utc) !== null && input.playbook?.management &&
    !Object.hasOwn(input.playbook, 'monitoring'), 'MONITORING_FIXTURE_REQUIRED');
  const profile = await playbookProfile(input.playbook.profile);
  requireThat(input.playbook.profileRevision === profile.revision, 'MONITORING_PROFILE_BINDING');
  return {
    scope: { environment: 'SIMULATE', profile: 'practice', account_alias: 'playbook-monitor/' + sha([profile.id, input.account_alias]) },
    binding: { cycleId: input.run_id, checkedAt: input.evaluated_utc, profileDigest: profile.digest, accountAlias: input.account_alias },
  };
}

export async function runMonitoringCycle(store, snapshot) {
  const input = boundedJson(snapshot);
  const { scope, binding } = await fixtureBinding(input);
  requireThat(Array.isArray(input.tickets) && !input.tickets.length, 'MONITORING_CYCLE_EXIT_ONLY');
  const { cycleId, checkedAt } = binding;
  const startId = started + ':' + cycleId;
  const inputDigest = sha(input);
  const claim = store.transaction(scope, state => {
    const existing = state.events.find(event => event.id === startId);
    if (existing) {
      requireThat(existing.data.inputDigest === inputDigest, 'MONITORING_CYCLE_CONFLICT');
      return { changed: false, result: completion(state, cycleId)?.data ?? null };
    }
    const previous = latestStart(state);
    requireThat(!previous || checkedAt > previous.at, 'MONITORING_CYCLE_OUT_OF_ORDER');
    appendEvent(state, { id: startId, at: checkedAt, type: started, data: { cycleId, inputDigest, role: 'coordinator' } });
    return { changed: true };
  }, undefined, skipUnchanged);
  if (!claim.changed) {
    requireThat(claim.result, 'MONITORING_CYCLE_PENDING');
    return claim.result;
  }

  let audit;
  try { audit = await auditSnapshot(input); }
  catch { /* An invalid evaluation is committed as a failed heartbeat. */ }
  const heartbeat = await monitoringHeartbeat(binding, audit);
  const result = { heartbeat, exitAlerts: exitAlerts(audit) };
  return store.transaction(scope, state => {
    requireThat(latestStart(state)?.id === startId, 'MONITORING_CYCLE_SUPERSEDED');
    return appendEvent(state, { id: finished + ':' + cycleId, at: checkedAt, type: finished, data: result }).data;
  });
}

export async function checkMonitoringWatchdog(store, snapshot, maxAgeSeconds) {
  const input = boundedJson(snapshot);
  const { scope, binding: { cycleId: checkId, checkedAt } } = await fixtureBinding(input);
  const before = store.read(scope);
  const latest = latestStart(before);
  const heartbeat = latest ? completion(before, latest.data.cycleId)?.data.heartbeat ?? null : null;
  input.playbook.monitoring = monitoringEvidence(maxAgeSeconds ?? null, heartbeat);
  const audit = await auditSnapshot(input);
  const { monitoring } = audit.playbook;
  store.transaction(scope, state => {
    const prior = state.events.length;
    appendEvent(state, { id: watched + ':' + checkId, at: checkedAt, type: watched,
      data: { report: monitoring, exitAlerts: exitAlerts(audit), auditHead: audit.witness.head } });
    return { changed: state.events.length !== prior };
  }, before.revision, skipUnchanged);
  return audit;
}
