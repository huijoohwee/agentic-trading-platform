import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import base from '../src/audit-fixture.json' with { type: 'json' };
import { auditSnapshot } from '../src/local-audit.mjs';
import { projectPositionLedger } from '../src/position-ledger.mjs';
import { playbookManagementFixture } from '../src/playbook-management-fixture.mjs';
import { persistPlaybookFixture } from '../runtime/playbook-ledger.mjs';
import { openStore } from '../runtime/store.mjs';

const fixture = () => playbookManagementFixture(base, 'desk');
const fixtureScope = { environment: 'SIMULATE', profile: 'practice', account_alias: 'playbook-fixture/desk' };
const getJournal = input => input.playbook.management.journal;

test('SQLite retains original risk, rejects conflicting retries and rolls back a bad update', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'pb5-ledger-'));
  const path = join(directory, 'playbook-fixtures.sqlite');
  const stores = [];
  const open = () => { const store = openStore(path); stores.push(store); return store; };
  t.after(() => { for (const store of stores) store.close(); rmSync(directory, { recursive: true, force: true }); });
  const input = await fixture();
  const now = input.evaluated_utc;
  const journal = getJournal(input);
  const store = open();
  const prior = { ...fixtureScope, account_alias: 'existing-fixture' };
  store.transaction(prior, state => { state.telemetry.existing = true; });
  const result = persistPlaybookFixture(store, 'desk', journal, now);
  assert.ok(result.changed);
  assert.equal(store.read(fixtureScope).revision, 1);
  assert.deepEqual(store.read(fixtureScope).intents, {});
  const reopened = open();
  assert.equal(persistPlaybookFixture(reopened, 'desk', journal, now).changed, false);
  assert.equal(reopened.read(fixtureScope).revision, 1);

  const update = { id: 'raise-position-1', type: 'POSITION_REVISED', at: now,
    data: { positionId: 'position-1', quantity: 5, entryPrice: 25, stop: 24, realizedPnl: 10 } };
  const extended = { ...journal, events: [...journal.events, update] };
  const ledger = projectPositionLedger(persistPlaybookFixture(reopened, 'desk', extended, now).journal, now);
  const position = ledger.positions[0];
  assert.equal(position.quantity, 5);
  assert.equal(position.originalQuantity, 10);
  assert.equal(position.originalRisk, 20);
  assert.equal(position.stop, 24);

  const rival = structuredClone(extended);
  rival.events.at(-1).data.stop = 23.5;
  assert.throws(() => persistPlaybookFixture(store, 'desk', rival, now), /Conflicting fixture event/);
  extended.events.push({ ...update, id: 'lower-position-1', data: { ...update.data, stop: 22 } });
  assert.throws(() => persistPlaybookFixture(store, 'desk', extended, now), /decreasing stop/);
  assert.equal(reopened.read(fixtureScope).revision, 2);
  assert.deepEqual(reopened.read(fixtureScope).intents, {});
  assert.deepEqual(reopened.read(prior).telemetry, { existing: true });
});

test('an existing position can adopt a stop without gaining invented original risk', async () => {
  const input = await fixture();
  const journal = getJournal(input);
  Object.assign(journal.events[0].data, { origin: 'EXTERNAL', stop: null });
  const current = () => projectPositionLedger(journal, input.evaluated_utc).positions[0];
  assert.equal(current().stop, null);
  assert.equal(current().originalRisk, null);
  journal.events.push({ id: 'external-stop', type: 'POSITION_REVISED', at: input.evaluated_utc,
    data: { positionId: 'position-1', quantity: 10, entryPrice: 25, stop: 23, realizedPnl: 0 } });
  assert.equal(current().stop, 23);
  assert.equal(current().originalRisk, null);
  const { playbook } = await auditSnapshot(input);
  assert.equal(playbook.management.positions[0].rMultiple, null);
});

test('the CLI keeps independent Cloud and Desk ledgers and outputs a deterministic replay', t => {
  const directory = mkdtempSync(join(tmpdir(), 'pb5-cli-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const run = profile => execFileSync(process.execPath, ['scripts/audit.mjs', '--playbook-pb5', profile, directory],
    { encoding: 'utf8', maxBuffer: 500_000, timeout: 8000, stdio: ['ignore', 'pipe', 'pipe'] });
  const first = run('desk');
  const hash = text => createHash('sha256').update(text).digest('hex');
  assert.equal(hash(first), hash(run('desk')));
  assert.equal(JSON.parse(first).decisions[0].outcome, 'HALT');
  assert.equal(JSON.parse(run('cloud')).decisions[0].outcome, 'PASS');
  const store = openStore(join(directory, 'playbook-fixtures.sqlite'));
  try {
    assert.equal(store.read(fixtureScope).revision, 1);
    assert.equal(store.read({ ...fixtureScope, account_alias: 'playbook-fixture/cloud' }).revision, 1);
  } finally { store.close(); }
});
