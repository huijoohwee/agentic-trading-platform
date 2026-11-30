import { readFile } from 'node:fs/promises';
import { boundedText } from './local-file.mjs';
import { rehearseImport } from '../src/landing.mjs';
import { auditSnapshot, restoreAudit } from '../src/local-audit.mjs';

const jsonFile = async path => JSON.parse(await boundedText(path, 499_999));
const args = process.argv.slice(2);
if (args[0] === '--playbook-pb11' && args.length === 2) {
  const { reviewPlaybookSources } = await import('./playbook-source-review.mjs');
  console.log(JSON.stringify(await reviewPlaybookSources(args[1]), null, 2));
} else if (args[0] === '--playbook-pb9' && args.length <= 2) {
  const { evaluateLongCall, longCallFixtureReport } = await import('../src/long-call.mjs');
  const report = args[1] ? await evaluateLongCall(await jsonFile(args[1])) : await longCallFixtureReport();
  console.log(JSON.stringify(report, null, 2));
} else if (args[0] === '--playbook-pb8' && args.length === 1) {
  const { exitEscalationFixtureReport } = await import('../src/exit-escalation-fixtures.mjs');
  const fixture = JSON.parse(await readFile(new URL('../src/audit-fixture.json', import.meta.url)));
  const report = await exitEscalationFixtureReport(fixture);
  console.log(JSON.stringify(report, null, 2));
} else if (args[0] === '--playbook-pb7' && (args.length === 2 || args.length === 3)) {
  const { monitoringFixtureInputs, playbookMonitoringFixture } = await import('../src/playbook-monitoring-fixture.mjs');
  const fixture = JSON.parse(await readFile(new URL('../src/audit-fixture.json', import.meta.url)));
  let audit;
  if (args[2]) {
    const { cycle, check, maxAgeSeconds } = await monitoringFixtureInputs(fixture, args[1]);
    const [{ resolve }, { openStore }, { runMonitoringCycle, checkMonitoringWatchdog }] = await Promise.all([
      import('node:path'), import('../runtime/store.mjs'), import('../runtime/playbook-monitor.mjs'),
    ]);
    const store = openStore(resolve(args[2], 'playbook-monitor-fixtures.sqlite'));
    try {
      await runMonitoringCycle(store, cycle);
      audit = await checkMonitoringWatchdog(store, check, maxAgeSeconds);
    } finally { store.close(); }
  } else {
    audit = await auditSnapshot(await playbookMonitoringFixture(fixture, args[1]));
  }
  const json = JSON.stringify(audit, null, 2);
  if (Buffer.byteLength(json) > 500_000) throw Error('Audit output exceeds the portable file budget');
  console.log(json);
} else if (args[0] === '--playbook-pb6' && args.length <= 2) {
  let report;
  if (args[1]) {
    const { setup, window } = await jsonFile(args[1]);
    const { detectLongSetup } = await import('../src/setups.mjs');
    report = await detectLongSetup(setup, window);
  } else {
    const { setupFixtureReport } = await import('../src/setup-fixtures.mjs');
    report = await setupFixtureReport();
  }
  console.log(JSON.stringify(report, null, 2));
} else if (args.length === 1 && args[0] === '--mock') {
  const fixture = JSON.parse(await readFile(new URL('../src/audit-fixture.json', import.meta.url)));
  const capabilities = Object.keys(fixture).filter(key => key.startsWith('IN_'));
  const report = await rehearseImport(fixture, { capabilities, read: ({ sheet }) => ({ rows:fixture[sheet], next:null }) },
    { callHeadroom:12, hardCapUsd:0, now:Date.now });
  if (!report.ok) throw Error(report.reason);
  const audit = await auditSnapshot(report.input);
  console.log(JSON.stringify({ manifest:report.manifest, cost:report.cost, witness:audit.witness }, null, 2));
} else if (args[0] === '--playbook' && args.length === 2) {
  const { playbookFixture } = await import('../src/playbook-fixture.mjs');
  const fixture = JSON.parse(await readFile(new URL('../src/audit-fixture.json', import.meta.url)));
  const input = await playbookFixture(fixture, args[1]);
  console.log(JSON.stringify(await auditSnapshot(input), null, 2));
} else if (args[0] === '--playbook-pb5' && (args.length === 2 || args.length === 3)) {
  const { playbookManagementFixture } = await import('../src/playbook-management-fixture.mjs');
  const fixture = JSON.parse(await readFile(new URL('../src/audit-fixture.json', import.meta.url)));
  const input = await playbookManagementFixture(fixture, args[1]);
  if (args[2]) {
    const [{ resolve }, { openStore }, { persistPlaybookFixture }] = await Promise.all([
      import('node:path'), import('../runtime/store.mjs'), import('../runtime/playbook-ledger.mjs'),
    ]);
    const store = openStore(resolve(args[2], 'playbook-fixtures.sqlite'));
    try {
      const management = input.playbook.management;
      management.journal = persistPlaybookFixture(store, args[1], management.journal, input.evaluated_utc).journal;
    } finally { store.close(); }
  }
  const json = JSON.stringify(await auditSnapshot(input), null, 2);
  if (Buffer.byteLength(json) > 500_000) throw Error('Audit output exceeds the portable file budget');
  console.log(json);
} else if (args[0] === '--restore' && args.length === 3) {
  const restored = await restoreAudit(await jsonFile(args[1]), await jsonFile(args[2]));
  console.log(JSON.stringify({ restored: true, witness: restored.witness }));
} else if ((!args.length || ['--export', '--witness','--input'].includes(args[0])) && args.length <= 2 &&
    !(args[0] === '--input' && args.length !== 2)) {
  const input = args[1] ? await jsonFile(args[1]) : JSON.parse(await readFile(new URL('../src/audit-fixture.json', import.meta.url)));
  const audit = await auditSnapshot(input);
  const result = args[0] === '--export' ? { input, audit } : args[0] === '--witness' ? audit.witness : audit;
  const json = JSON.stringify(result, null, 2);
  if (Buffer.byteLength(json) > 500_000) throw Error('Audit output exceeds the portable file budget');
  console.log(json);
} else throw Error('Usage: npm run audit:local -- [--playbook cloud|desk | --playbook-pb5 cloud|desk [PRIVATE_DIRECTORY] | --playbook-pb6 [FILE] | --playbook-pb7 fresh|stale [PRIVATE_DIRECTORY] | --playbook-pb8 | --playbook-pb9 [FILE] | --playbook-pb11 MANIFEST | --input FILE | --export [FILE] | --witness [FILE] | --restore ARCHIVE WITNESS]');
