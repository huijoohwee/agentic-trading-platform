import { canonical } from './core.mjs';
import { appendEvent } from './store.mjs';
import { maxPlaybookEvents, projectPositionLedger } from '../src/position-ledger.mjs';
import { playbookProfileIds } from '../src/playbook-policy.mjs';

// The fixed fixture scopes are independent of broker accounts and their halts.
function fixtureScope(profile) {
  if (!playbookProfileIds.includes(profile)) throw Error('Unknown fixture profile');
  return { environment: 'SIMULATE', profile: 'practice', account_alias: 'playbook-fixture/' + profile };
}

export function persistPlaybookFixture(store, profile, journal, evaluatedAt) {
  const scope = fixtureScope(profile);
  projectPositionLedger(journal, evaluatedAt);
  return store.transaction(scope, state => {
    const strip = ({ id, type, at, data }) => ({ id, type, at, data });
    const shape = () => ({ schema: journal.schema, events: state.events.map(strip) });
    const before = state.events.length;
    for (const [index, event] of journal.events.entries()) {
      const prior = state.events[index];
      if (prior && canonical(strip(prior)) !== canonical(event)) throw Error('Conflicting fixture event');
      if (prior) continue;
      if (state.events.length >= maxPlaybookEvents) throw Error('Fixture position ledger capacity reached');
      appendEvent(state, event);
    }
    const stored = shape();
    projectPositionLedger(stored, evaluatedAt);
    return { journal: stored, changed: before !== state.events.length };
  }, undefined, { readOnlyWhen: receipt => !receipt.changed });
}
