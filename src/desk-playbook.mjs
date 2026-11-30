import { sessionDate } from './playbook-history.mjs';
import { utcMillis } from './rules.mjs';

const checks = {
  'PB-C01': 'Posture and directive',
  'PB-C02': 'Sector eligibility',
  'PB-C03': 'Universe, quote and earnings',
  'PB-C04': 'Setup trigger',
  'PB-C05': 'Stop and exit plan',
  'PB-C06': 'Size, heat and limits',
  'PB-C07': 'Order reconciliation',
};

const displayReason = reason => reason.toLowerCase().replaceAll('_', ' ');

function time(value) {
  if (!sessionDate(value) && utcMillis(value) === null) return 'Unavailable';
  const node = document.createElement('time');
  node.dateTime = value;
  node.textContent = value.length === 10 ? value : value.replace('T', ' ').replace('Z', ' UTC');
  return node;
}

function code(value) {
  const node = document.createElement('code');
  node.textContent = value ?? 'Unavailable';
  return node;
}

function renderFacts(list, facts) {
  list.replaceChildren(...facts.map(([label, value]) => {
    const group = document.createElement('div');
    const term = document.createElement('dt');
    const detail = document.createElement('dd');
    term.textContent = label;
    detail.append(value ?? 'Unavailable');
    group.append(term, detail);
    return group;
  }));
}

async function readEvidence(source) {
  if (source === 'saved') {
    const { openLocalAuditStore } = await import('./audit-view.mjs');
    return (await openLocalAuditStore().latest()).pack;
  }
  const response = await fetch('./src/audit-fixture.json');
  if (!response.ok) throw Error('The local Playbook fixture could not be loaded.');
  const [{ playbookFixture }, { auditSnapshot }] = await Promise.all([
    import('./playbook-fixture.mjs'), import('./local-audit.mjs'),
  ]);
  const input = await playbookFixture(await response.json(), source);
  return { input, audit: await auditSnapshot(input) };
}

export function mountDeskPlaybook(panel, renderTable) {
  const el = id => panel.querySelector('#playbook-' + id);
  const source = el('source'), reload = el('reload'), status = el('status'), evidence = el('evidence');
  const ticketChoice = el('ticket-choice'), ticketSelect = el('ticket');
  let sequence = 0;

  function render({ input, audit }) {
    const { profile, reading, directive, directiveError, sectors } = audit.playbook;
    renderFacts(el('posture'), [
      ['Profile', profile.name],
      ['Profile revision', profile.revision],
      ['Playbook source checked', time(profile.source.checkedOn)],
      ['QQQ vs daily 20 EMA', reading ? displayReason(reading.position) : 'Unavailable'],
      ['QQQ daily close', time(reading?.closedAt)],
      ['Recorded posture', directive?.posture],
      ['Directive at audit time', directiveError ? displayReason(directiveError) : 'Valid'],
      ['Directive issuer', directive?.authorKey],
      ['Directive issued', time(directive?.issuedAt)],
      ['Directive expires', time(directive?.expiresAt)],
    ]);
    el('sector-source').replaceChildren(...(sectors
      ? ['Session ', time(sectors.asOfSession), ' · closed ', time(sectors.closedAt), ' · vs ', sectors.benchmark]
      : ['Sector source unavailable']));
    renderTable('playbook-sectors', ['Sector', 'Tier', 'Score'],
      (sectors?.rows ?? []).map(({ symbol, tier, score }) => [symbol, tier, score]), 'Sector strength');
    const decisions = audit.decisions.filter(({ preOrder }) => preOrder);
    const tickets = new Map(input.tickets.map(ticket => [ticket.ticket_id, ticket]));
    const quotes = new Map(input.IN_Quotes.map(quote => [quote.symbol_key + '/' + quote.ccy, quote.quote_ts_utc]));
    ticketSelect.replaceChildren(...decisions.map(({ id }) => new Option(id, id)));
    ticketChoice.hidden = decisions.length < 2;

    function renderTicket(decision) {
      const record = decision?.preOrder;
      const ticket = decision && tickets.get(decision.id);
      el('ticket-status').textContent = decision
        ? decision.id + ' · ' + ticket.symbol_key + ' · ' + decision.outcome : 'This audit has no pre-order record.';
      renderFacts(el('ticket-source'), record ? [
        ['Evaluated', time(record.evaluatedAt)],
        ['Ticket created', time(ticket.created_utc)],
        ['Quote observed', time(quotes.get(ticket.symbol_key + '/' + ticket.ccy))],
        ['Setup triggered', time(ticket.triggered_utc)],
        ['Scheduled earnings date', time(input.playbook.facts?.[decision.id]?.earningsDate)],
        ['Size ceiling (shares)', record.size?.quantity],
        ['Filled risk', record.heat.filled],
        ['Working risk', record.heat.pending],
      ] : []);
      renderTable('playbook-checks', ['Check', 'State', 'Reason'], record
        ? Object.entries(record.checks).map(([id, { state, reason }]) => [id + ' · ' + checks[id], state, displayReason(reason)]) : [], 'Pre-order checks');
      renderFacts(el('digests'), [
        ['Audit witness', code(audit.witness.head)],
        ['Policy profile', code(profile.digest)],
        ['QQQ reading', code(reading?.digest)],
        ['Sector table', code(sectors?.digest)],
        ['Recorded directive', code(directive?.digest)],
        ['Pre-order record', code(record?.digest)],
      ]);
    }
    ticketSelect.onchange = () => renderTicket(decisions[ticketSelect.selectedIndex]);
    renderTicket(decisions[0]);
  }

  async function load() {
    const id = ++sequence;
    const selected = source.value;
    evidence.hidden = true;
    status.textContent = 'Loading Playbook evidence…';
    try {
      const pack = await readEvidence(selected);
      if (id !== sequence) return;
      if (!pack?.audit.playbook) {
        status.textContent = pack ? 'The latest saved audit has no Playbook evidence.' : 'No saved audit on this device.';
        return;
      }
      render(pack);
      evidence.hidden = false;
      const label = selected === 'saved' ? 'Saved synthetic audit' : source.selectedOptions[0].textContent + ' · synthetic';
      status.replaceChildren(label + ' · evaluated ', time(pack.input.evaluated_utc));
    } catch (error) {
      if (id === sequence) status.textContent = 'Playbook evidence unavailable. ' + error.message;
    }
  }

  source.value = 'desk';
  source.disabled = reload.disabled = false;
  source.onchange = reload.onclick = load;
  void load();
}
