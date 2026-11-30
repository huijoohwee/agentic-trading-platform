import { IndexedDBAdapter } from '../owners/base/src/index.mjs';
import { localFixtureTable } from './tickets.mjs';
import { auditSnapshot, restoreAudit } from './local-audit.mjs';
import { digest, canonical } from './rules.mjs';

const baseId = 'trading-manual-fixture-v1', tableId = 'accepted-runs';
const fields = [
  { id: 'accepted', name: 'Accepted revision', type: 'number', required: true },
  { id: 'archive', name: 'Synthetic run', type: 'text', required: true },
];
const maxBytes = 480_000;
const size = text => new TextEncoder().encode(text).length;
const identity = input => digest(canonical([input.account_alias, input.run_id]));

// One append per run identity. Its accepted revision also selects the most recent complete run.
export function auditStore(adapter) {
  const scope = { baseId, tableId };
  const { ensureTable, run } = localFixtureTable(adapter, { ...scope, title: 'Manual synthetic runs', fields,
    permitRecord: (id, op) => (id === null || /^[a-f0-9]{64}$/.test(id)) && !['record.update','record.delete'].includes(op) });
  async function latest() {
    await ensureTable();
    const { revision, items } = await run('record.list', { ...scope, sort:[{ fieldId:'accepted', direction:'desc' }], limit:1 });
    if (!items.length) return { revision, pack:null };
    const pack = JSON.parse(items[0].values.archive);
    if (await identity(pack.input) !== items[0].id) throw Error('Stored run identity differs');
    await restoreAudit(pack, pack.audit.witness);
    return { revision, pack };
  }
  async function accept(pack, revision) {
    const archive = JSON.stringify(pack);
    if (size(archive) > maxBytes) throw Error('Audit exceeds the local record budget');
    const accepted = JSON.parse(archive);
    const audit = await restoreAudit(accepted, accepted.audit.witness);
    if (audit.rowsRejected.length) throw Error('Import refused: ' + audit.rowsRejected.length + ' invalid landing rows');
    const id = await identity(accepted.input);
    try {
      const result = await run('record.create', { ...scope, id, expectedRevision:revision, values:{ archive, accepted:revision + 1 } });
      return result.revision;
    } catch (error) {
      if (error.code !== 'CONFLICT') throw error;
      let existing;
      try { existing = await run('record.get', { ...scope, recordId:id }); }
      catch (lookup) { if (lookup.code === 'NOT_FOUND') throw Error('Another tab imported first. Reopen this page before importing.'); throw lookup; }
      if (canonical(JSON.parse(existing.values.archive)) !== canonical(accepted)) throw Error('Run ID already has different evidence');
      return revision; // Duplicate delivery adds no record and advances no cursor.
    }
  }
  return { latest, accept };
}

export function openLocalAuditStore() {
  return auditStore(new IndexedDBAdapter({ databaseName: baseId }));
}

function renderFacts(list, facts) {
  list.replaceChildren(...facts.map(([label, detail]) => {
    const row = document.createElement('div'), name = document.createElement('dt'), result = document.createElement('dd');
    name.textContent = label;
    result.textContent = detail;
    row.append(name, result);
    return row;
  }));
}

export async function mountAudit(panel) {
  const el = id => panel.querySelector('#audit-' + id);
  const store = openLocalAuditStore();
  let { revision, pack } = await store.latest();
  async function baseFixture() {
    const response = await fetch('./src/audit-fixture.json');
    if (!response.ok) throw Error('Audit fixture unavailable');
    return response.json();
  }
  if (!pack) {
    const input = await baseFixture();
    pack = { input, audit:await auditSnapshot(input) };
  }
  function render() {
    const { input, audit } = pack;
    el('input').value = JSON.stringify(input, null, 2);
    const verdict = audit.decisions.map(d => [d.id, d.outcome, d.match].join(' · '));
    el('status').textContent = verdict.join(' / ') || 'No tickets in this run';
    const facts = [['Run',input.run_id],['Equity in base currency',audit.totals.equity ?? 'UNKNOWN'],
      ['Observed at',input.evaluated_utc],['Policy revision',input.policy.revision],
      ['Rejected landing rows',audit.rowsRejected.length],['Unbound orders',audit.orphanOrders.join(', ') || 'None']];
    if (audit.playbook) {
      const { profile, reading, directive, directiveError, sectors } = audit.playbook;
      facts.push(['Playbook profile', profile.name + ' · ' + profile.revision],
        ['QQQ daily regime', reading ? reading.position + ' · ' + reading.asOfSession : 'UNKNOWN'],
        ['Directive', directiveError ?? directive.posture]);
      if (sectors) facts.push(['Sector tiers · ' + sectors.asOfSession,
        sectors.rows.map(row => row.symbol + ' ' + row.tier + ' (' + row.score + ')').join(' · ')]);
      const monitoring = audit.playbook.monitoring;
      if (monitoring) {
        const { state, reason, heartbeat, ageSeconds, maxAgeSeconds, alert, ownerDecisions } = monitoring;
        facts.push(['Monitoring watchdog', state + ' · ' + reason],
          ['Heartbeat', heartbeat ? heartbeat.checkedAt + ' · ' + ageSeconds + ' s old · ' + maxAgeSeconds + ' s maximum' : 'Unavailable']);
        if (alert) facts.push(['Operator alert', 'New entries blocked. ' + alert.protection]);
        facts.push(['Monitoring owner decisions', ownerDecisions.join(' · ')]);
      }
      const management = audit.playbook.management;
      if (management) {
        const { killSwitch, positions, protection, ownerDecisions } = management;
        facts.push(['Entry risk switches', killSwitch.outcome + ' · ' +
          (killSwitch.triggers.length ? killSwitch.triggers.map(trigger => trigger.reason).join(' · ') : killSwitch.reason)]);
        if (killSwitch.outcome === 'REDUCE') facts.push(['New position size', (killSwitch.sizeMultiplier * 100) + '% of allowed shares']);
        for (const position of positions) {
          const { symbol, stop, originalRisk, rMultiple, stopStatus, reconciled, alerts } = position;
          facts.push([symbol, reconciled
            ? 'Stop ' + (stop ?? 'UNKNOWN') + ' · Original risk ' + (originalRisk ?? 'UNKNOWN') + ' USD · ' +
              (rMultiple === null ? 'R unavailable' : rMultiple.toFixed(2) + 'R') + ' · ' + stopStatus
            : 'Position evidence requires reconciliation']);
          for (const alert of alerts)
            facts.push([alert.trigger, alert.guidance + ' ' + alert.basis + ' observed ' + alert.observedAt + ' · checked ' + alert.checkedAt]);
        }
        facts.push(['Protection', protection],
          ['Open owner decisions', ownerDecisions.map(({ id, item }) => id + ' ' + item).join(' · ')]);
      }
    }
    for (const decision of audit.decisions) {
      facts.push([decision.id, Object.entries(decision.checks).map(([k,v]) => k + ' ' + v).join(' · ')]);
      if (decision.preOrder) {
        const { checks, size, heat, dailyEntries } = decision.preOrder;
        facts.push(...Object.entries(checks).map(([id, check]) => [id, check.state + ' · ' + check.reason]));
        facts.push(['Maximum shares', size?.quantity ?? 'UNKNOWN'],
          ['Filled risk', heat.filled ?? 'UNKNOWN'], ['Working risk', heat.pending ?? 'UNKNOWN'],
          ['Daily entries', dailyEntries ?? 'UNKNOWN']);
      }
      if (decision.flags.length) facts.push(['Flags',decision.flags.join(', ')]);
    }
    facts.push(['Audit head',audit.witness.head]);
    el('results').replaceChildren(...facts.map(([label,value]) => {
      const row=document.createElement('div'), term=document.createElement('dt'), result=document.createElement('dd');
      term.textContent=label; result.textContent=value; row.append(term,result); return row;
    }));
  }
  function download(data, name) {
    const url = URL.createObjectURL(new Blob([JSON.stringify(data)],{ type:'application/json' }));
    const a = document.createElement('a'); a.href=url; a.download=name; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function readSelection(id) {
    const file = el(id).files[0];
    if (!file || file.size > maxBytes) throw Error('Select the audit archive and its separately saved witness within 480 kB each');
    return JSON.parse(await file.text());
  }
  async function update(load) {
    el('files').disabled = true;
    try {
      const candidate = await load();
      revision = await store.accept(candidate, revision);
      pack = candidate; render();
      el('feedback').textContent = 'Verified run ' + pack.input.run_id;
    } catch (error) { el('feedback').textContent = error.message; }
    finally { el('files').disabled = false; }
  }
  el('accept').onclick = () => update(async () => {
    const text = el('input').value;
    if (size(text) > maxBytes) throw Error('Snapshot exceeds 480 kB');
    const input = JSON.parse(text);
    return { input, audit:await auditSnapshot(input) };
  });
  el('restore').onclick = () => update(async () => {
    const archive = await readSelection('archive');
    await restoreAudit(archive, await readSelection('proof'));
    return archive;
  });
  el('export').onclick = () => download(pack,'local-audit.json');
  el('witness').onclick = () => download(pack.audit.witness,'audit-witness.json');
  const fixtureLabel = document.createElement('label');
  fixtureLabel.textContent = 'Playbook fixture';
  const fixtureSelect = document.createElement('select');
  for (const [value, name] of [['cloud', 'Cloud'], ['desk', 'Desk'],
    ['cloud-pb5', 'Cloud position management'], ['desk-pb5', 'Desk position management'],
    ['fresh-pb7', 'Current monitoring heartbeat'], ['stale-pb7', 'Stale monitoring heartbeat']]) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = name;
    fixtureSelect.append(option);
  }
  fixtureLabel.append(fixtureSelect);
  const loadFixture = document.createElement('button');
  loadFixture.type = 'button';
  loadFixture.textContent = 'Load playbook fixture';
  loadFixture.onclick = async () => {
    el('files').disabled = true;
    try {
      const [choice, slice] = fixtureSelect.value.split('-');
      const base = await baseFixture();
      let input;
      if (slice === 'pb7') {
        const { playbookMonitoringFixture } = await import('./playbook-monitoring-fixture.mjs');
        input = await playbookMonitoringFixture(base, choice);
      } else if (slice === 'pb5') {
        const { playbookManagementFixture } = await import('./playbook-management-fixture.mjs');
        input = await playbookManagementFixture(base, choice);
      } else {
        const { playbookFixture } = await import('./playbook-fixture.mjs');
        input = await playbookFixture(base, choice);
      }
      el('input').value = JSON.stringify(input, null, 2);
      el('feedback').textContent = 'Fixture loaded. Import the run to evaluate and save the evidence.';
    } catch (error) { el('feedback').textContent = error.message; }
    finally { el('files').disabled = false; }
  };
  const scanSetups = document.createElement('button');
  scanSetups.type = 'button';
  scanSetups.textContent = 'Check long setup fixtures';
  const setupResults = document.createElement('dl');
  setupResults.className = 'facts';
  setupResults.setAttribute('aria-label', 'Long setup fixture results');
  scanSetups.onclick = async () => {
    el('files').disabled = true;
    try {
      const { setupFixtureReport } = await import('./setup-fixtures.mjs');
      const report = await setupFixtureReport();
      setupResults.replaceChildren(...report.results.map(example => {
        const row = document.createElement('div'), name = document.createElement('dt'), result = document.createElement('dd');
        const { trigger } = example.detected;
        const terms = example.unresolved.findings.map(finding => finding.reason.toLowerCase().replaceAll('_', ' '));
        name.textContent = example.setup;
        const observation = trigger ? ' · ' + trigger.basis.toLowerCase() + ' observed at ' + trigger.observedPrice : '';
        result.textContent = [example.detected.state + observation, example.rejected.state,
          example.unresolved.state + ' · ' + terms.join(', ')].join(' / ');
        row.append(name, result);
        return row;
      }));
      el('feedback').textContent = 'Evaluated eight synthetic setup fixtures.';
    } catch (error) { el('feedback').textContent = error.message; }
    finally { el('files').disabled = false; }
  };
  const rehearseExit = document.createElement('button');
  rehearseExit.type = 'button';
  rehearseExit.textContent = 'Rehearse exit escalation';
  const exitResults = document.createElement('dl');
  exitResults.className = 'facts';
  exitResults.setAttribute('aria-label', 'Exit escalation fixture results');
  rehearseExit.onclick = async () => {
    el('files').disabled = true;
    try {
      const { exitEscalationFixtureReport } = await import('./exit-escalation-fixtures.mjs');
      const report = await exitEscalationFixtureReport(await baseFixture());
      const facts = [
        ['Desk stop alert', report.alert.symbol + ' · checked ' + report.alert.checkedAt],
        ...report.results.map(({ label, trace }) => [label, trace.filter(({ step }) => !['STOP_ALERT', 'WORKING_TARGET'].includes(step))
          .map(({ state, detail, remainingQuantity }) => state + ' · ' + detail +
            (remainingQuantity == null ? '' : ' Remaining shares ' + remainingQuantity + '.')).join(' ')]),
        ['Simulator write requirements', report.simulatorWrites.prerequisites.join(' · ')],
        ['Owner decision ' + report.ownerDecision.id, report.ownerDecision.detail],
      ];
      renderFacts(exitResults, facts);
      el('feedback').textContent = 'Replayed synthetic exit evidence. Zero broker calls.';
    } catch (error) { el('feedback').textContent = error.message; }
    finally { el('files').disabled = false; }
  };
  const checkCalls = document.createElement('button');
  checkCalls.type = 'button';
  checkCalls.textContent = 'Check long-call fixtures';
  const callResults = document.createElement('dl');
  callResults.className = 'facts';
  callResults.setAttribute('aria-label', 'Long-call fixture results');
  checkCalls.onclick = async () => {
    el('files').disabled = true;
    try {
      const { longCallFixtureReport } = await import('./long-call.mjs');
      const { results } = await longCallFixtureReport();
      renderFacts(callResults, results.map(({ label, report: { eligibility, sizing } }) => {
        if (eligibility.state !== 'PASS')
          return [label, eligibility.state + ' · ' + eligibility.reason.toLowerCase().replaceAll('_', ' ')];
        const decisions = sizing.ownerDecisions.map(({ decision }) => decision).join(', ');
        const preview = sizing.preview;
        return [label, 'Eligible · ' + (preview ? 'Risk-budget ceiling ' + preview.maxContracts + ' contracts · '
          : sizing.reason.toLowerCase().replaceAll('_', ' ') + ' · ') + 'Sizing blocked by ' + decisions];
      }));
      el('feedback').textContent = 'Evaluated nine synthetic long-call fixtures.';
    } catch (error) { el('feedback').textContent = error.message; }
    finally { el('files').disabled = false; }
  };
  el('files').querySelector('label[for="audit-input"]').before(fixtureLabel, loadFixture, scanSetups, rehearseExit, checkCalls);
  el('files').after(setupResults, exitResults, callResults);
  render();
  el('files').disabled = false;
}
