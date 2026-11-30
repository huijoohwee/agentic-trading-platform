import { auditSnapshot } from './local-audit.mjs';
import { monitoringEvidence, monitoringHeartbeat } from './monitoring-cycle.mjs';
import { playbookManagementFixture } from './playbook-management-fixture.mjs';

function snapshot(input, id, checkedAt) {
  const fixture = structuredClone(input);
  fixture.run_id = id;
  fixture.evaluated_utc = checkedAt;
  for (const sheet of ['IN_Quotes', 'IN_Positions', 'IN_Balance', 'IN_Orders'])
    for (const row of fixture[sheet]) row.run_id = id;
  for (const row of fixture.IN_Quotes) row.quote_ts_utc = checkedAt;
  for (const row of fixture.IN_Positions) row.as_of_utc = checkedAt;
  const capital = fixture.playbook.management.journal.events.at(-1);
  capital.at = checkedAt;
  const { dayStartEquity, equity } = capital.data;
  fixture.IN_Balance[0].cash += dayStartEquity - equity;
  fixture.IN_Balance[0].total_assets = dayStartEquity;
  capital.data.equity = dayStartEquity;
  return fixture;
}

export async function monitoringFixtureInputs(base, scenario) {
  if (!['fresh', 'stale'].includes(scenario)) throw Error('Expected the fresh or stale PB7 fixture');
  const input = await playbookManagementFixture(base, 'desk');
  const id = 'playbook-pb7-' + scenario;
  const cycle = snapshot(input, id + '-cycle', scenario === 'fresh' ? '2026-11-19T14:59:30Z' : '2026-11-19T14:58:30Z');
  cycle.tickets = [];
  const check = snapshot(input, id, '2026-11-19T15:00:00Z');
  return { cycle, check, maxAgeSeconds: 60 };
}

export async function playbookMonitoringFixture(base, scenario) {
  const { cycle, check, maxAgeSeconds } = await monitoringFixtureInputs(base, scenario);
  const audit = await auditSnapshot(cycle);
  const heartbeat = await monitoringHeartbeat({ cycleId: cycle.run_id, checkedAt: cycle.evaluated_utc,
    profileDigest: audit.playbook.profile.digest, accountAlias: cycle.account_alias }, audit);
  check.playbook.monitoring = monitoringEvidence(maxAgeSeconds, heartbeat);
  return check;
}
