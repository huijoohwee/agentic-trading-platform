import { test } from 'node:test';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build, ownerRoot, readPinnedBytes, verifyImports, verifyOwner } from '../scripts/build.mjs';
import ownerRevisions from '../scripts/owner-revisions.json' with { type: 'json' };
import { assessTicket, readFixture, evaluateFreshness, ticketInputs, utcMillis } from '../src/rules.mjs';

const { destination, assets } = await build();
const load = path => import(pathToFileURL(join(destination, path)));
const { MemoryAdapter } = await load('owners/base/src/index.mjs');
const { createTicketStore } = await load('src/tickets.mjs');
const fixture = await readFixture(await readFile(join(destination, 'src/fixture.json')));
const draft = ticketInputs(fixture);

test('R01 compares exact UTC seconds and fails closed on missing or invalid evidence', () => {
  const cases = [
    ['09:00:00','realtime','PASS','WITHIN_WINDOW'], ['09:05:00','realtime','PASS','WITHIN_WINDOW'],
    ['09:05:01','realtime','FAIL','STALE_QUOTE'], ['08:59:59','realtime','UNKNOWN','FUTURE_QUOTE'],
    ['09:00:00',null,'UNKNOWN','MISSING_CLASS'], ['09:01:00','delayed','FAIL','DELAYED_QUOTE'],
  ];
  for (const [time, freshness, state, reason] of cases) {
    const result = evaluateFreshness({ ...fixture.quote, freshness },fixture.policy,`2026-11-19T${time}Z`);
    assert.deepEqual([result.state,result.reason],[state,reason]);
  }
  for (const timestamp of ['2026-02-30T00:00:00Z','2026-11-19T09:00:00','2026-11-19T24:00:00Z','']) assert.equal(utcMillis(timestamp),null);
  for (const maxAgeMinutes of [null, -1, Infinity]) {
    assert.equal(evaluateFreshness(fixture.quote,{maxAgeMinutes},draft.evaluationAt).state,'UNKNOWN');
  }
  assert.equal(assessTicket({...draft,metadata:'missing'},fixture).state,'UNKNOWN');
});

test('the digest is tied to source bytes and the stored ticket cannot silently switch evidence', async () => {
  await assert.rejects(readFixture(new TextEncoder().encode('{}')), /integrity/);
  for (const key of ['symbol','fixtureId','fixtureDigest','policyRevision']) {
    assert.throws(() => assessTicket({...draft,[key]:'other'},fixture),/differs/);
  }
  assert.throws(() => assessTicket({...draft,quantity:0},fixture),/positive/);
});

test('two clients share one writer, reject stale create/update and reopen the same accepted revision', async () => {
  const adapter = new MemoryAdapter();
  const first = createTicketStore(adapter,fixture), other = createTicketStore(adapter,fixture);
  const [a,b] = await Promise.all([first.open(),other.open()]);
  assert.equal(a.record,null);
  const competing = await Promise.allSettled([first.save(a,draft), other.save(b,{...draft,quantity:2})]);
  assert.equal(competing.filter(item => item.status === 'fulfilled').length,1);
  assert.equal(competing.find(item => item.status === 'rejected').reason.code,'CONFLICT');
  const revision1 = await first.open();
  const advanced = { ...revision1.record.values, evaluationAt:'2026-11-19T09:05:01Z' };
  const revision2 = await other.save(revision1,advanced);
  await assert.rejects(first.save(revision1,{...advanced,quantity:99}),{code:'CONFLICT'});
  const reopened = await first.open();
  assert.equal(reopened.revision,revision2.revision);
  assert.equal(reopened.record.revision,2);
  assert.deepEqual(reopened.record.values,advanced);
  assert.equal(assessTicket(reopened.record.values,fixture).reason,'STALE_QUOTE');
});

test('unrecognized stored evidence locks reads and writes without rewriting the previous record', async () => {
  const adapter = new MemoryAdapter();
  const original = createTicketStore(adapter,fixture);
  const accepted = await original.save(await original.open(),draft);
  const newer = createTicketStore(adapter,{...fixture,digest:'unknown'});
  await assert.rejects(newer.open(),/differs/);
  await assert.rejects(newer.save(accepted,draft),/differs/);
  assert.deepEqual((await original.open()).record.values,draft);
});

test('the sealed graph rejects legacy Sheets imports and modified UI projection bytes', () => {
  const bad = new Map(assets);
  bad.set('src/browser.mjs',Buffer.from("import '@agentic-base/views-react/sheets';"));
  assert.throws(() => verifyImports(bad),/Unowned module/);
  const designSources = new Map();
  for (const [asset, bytes] of assets) {
    if (!asset.startsWith('owners/design/')) continue;
    const relative = asset.slice('owners/design/'.length);
    designSources.set(relative === 'profile.css' ? 'site/vendor/shared-ui-profile.css' : relative, bytes);
  }
  verifyOwner('agentic-design-system',designSources);
  for (const [document, name] of [['desk.html', 'desk'], ['index.html', 'browser'], ['coverage.html', 'coverage-page']]) {
    const entry = new RegExp(`src="\\./(src/${name}\\.[a-f0-9]{20}\\.mjs)"`).exec(assets.get(document).toString())?.[1];
    assert.ok(entry && assets.has(entry), document + ' must name its sealed entry');
    assert.equal(assets.has(`src/${name}.mjs`), false);
    assert.match(assets.get(entry).toString(), /from"\.\.\/owners\/design\/site\/native-select\.js"/);
  }
  assert.equal(assets.has('owners/base/packages/views-react/dist/dropdown-menus.js'), false);
  for (const path of ['site/native-select.js', 'site/dropdown-menu.js', 'site/vendor/shared-ui-profile.css', 'site/collection-layout.css', 'site/dashboard.mjs', 'site/key-type-value.js', 'site/panel-section.js',
    'site/floating-panel.js', 'site/floating-panel.css', 'site/skills-commands.js', 'site/skills-commands.css', 'site/collection-layout.js', 'site/toolbar.css']) {
    const changed = new Map(designSources);
    changed.set(path, Buffer.from('body {}'));
    assert.throws(() => verifyOwner('agentic-design-system',changed),/Owner bytes/);
  }
  const basePrefix = 'owners/base/';
  const baseSources = new Map([...assets].filter(([path]) => path.startsWith(basePrefix)).map(([path, bytes]) => [path.slice(basePrefix.length), bytes]));
  const stylesheet = 'packages/views-react/dist/browser-data-view.css';
  const css = baseSources.get(stylesheet);
  const include = '@import "../../../../design/profile.css";\n';
  assert.ok(css.toString().startsWith(include), 'Base uses the same shared Design System profile as the desk');
  assert.doesNotMatch(css.toString(), /Generated from agentic-design-system@[^;]+; profile sha256/);
  const baseProfile = readPinnedBytes(join(ownerRoot(), 'agentic-base'), ownerRevisions['agentic-base'],
    'packages/views-react/src/browser/shared-ui-profile.css');
  baseSources.set(stylesheet, Buffer.concat([baseProfile, css.subarray(Buffer.byteLength(include))]));
  verifyOwner('agentic-base', baseSources);
  baseSources.set('packages/views-react/dist/browser-data-view.js', Buffer.from('export const mountDataView = () => {};'));
  assert.throws(() => verifyOwner('agentic-base', baseSources), /Owner bytes/);
  assert.equal([...assets.keys()].filter(key => key.endsWith('profile.css')).length,1);
});


test('both dashboard pages obtain their layout from the executable Design System owner', () => {
  for (const [path, id] of [['index.html', 'journal'], ['coverage.html', 'coverage']]) {
    const template = assets.get(path).toString();
    assert.doesNotMatch(template, /agentic-dashboard-layout|data-agentic-base-dashboard-layout|agentic-dashboard-card/);
    assert.ok(template.includes('data-page="' + id + '" aria-current="page"'));
    assert.equal(template.match(/aria-current="page"/g)?.length, 1);
  }
  const adapter = assets.get('src/dashboard.mjs').toString();
  assert.match(adapter, /import \{ createNativeDashboard \} from '\.\.\/owners\/design\/site\/dashboard\.mjs'/);
  assert.doesNotMatch(adapter, /agentic-base-dashboard-layout|agentic-dashboard-card/);
  const withoutRenderer = new Map(assets);
  withoutRenderer.delete('owners/design/site/dashboard.mjs');
  assert.throws(() => verifyImports(withoutRenderer), /Unowned module/);
});

test('Trading Skills project the pinned OS catalog through the shared FloatingPanel', async () => {
  const { tradingSkill, tradingSkillEntries } = await load('src/skills-panel.mjs');
  const catalog = JSON.parse(assets.get('owners/os/catalog/invocation.json'));
  assert.deepEqual(tradingSkill, catalog.entries.find(entry => entry.token === '@skill:').descriptor);
  assert.deepEqual(tradingSkillEntries.map(entry => entry.token).sort(), ['#read-only', '/skill.discover', '/skill.load', '@skill:trading']);
  assert.equal(tradingSkill.digest, 'sha256:' + createHash('sha256').update(assets.get('owners/os/skills/trading/SKILL.md')).digest('hex'));
  for (const entry of tradingSkillEntries.filter(entry => entry.token.startsWith('/'))) {
    const source = catalog.entries.find(item => item.token === entry.token);
    assert.equal(source.semantic, 'read-only');
    assert.equal(entry.summary, source.summary);
  }
  const prefix = 'owners/os/';
  const sources = new Map([...assets].filter(([path]) => path.startsWith(prefix)).map(([path, bytes]) => [path.slice(prefix.length), bytes]));
  verifyOwner('agentic-os', sources);
  for (const name of ['catalog/invocation.json', 'skills/trading/SKILL.md']) {
    const changed = new Map(sources); changed.set(name, Buffer.from('changed'));
    assert.throws(() => verifyOwner('agentic-os', changed), /Owner bytes/);
  }
  for (const path of ['index.html', 'desk.html', 'coverage.html']) {
    const html = assets.get(path).toString();
    assert.ok(html.includes('href="./owners/design/site/toolbar.css"'));
    assert.ok(html.includes('href="./trading.css"'));
    assert.ok(html.includes('src="./src/skills-toolbar.mjs"'));
    assert.ok(html.includes('href="./owners/design/site/collection-layout.css"'));
  }
  const view = assets.get('src/skills-panel.mjs').toString();
  assert.match(view, /import \{ mountFloatingPanel \} from '\.\.\/owners\/design\/site\/floating-panel\.js'/);
  assert.match(view, /import \{ mountSkillsCommandsReference \} from '\.\.\/owners\/design\/site\/skills-commands\.js'/);
  assert.doesNotMatch(view, /innerHTML|localStorage|sessionStorage|fetch\(|\.invoke\(|\.execute\(/);
  for (const path of ['owners/design/site/skills-commands.js', 'owners/design/site/collection-layout.js', 'owners/os/catalog/invocation.json']) {
    const missing = new Map(assets); missing.delete(path);
    assert.throws(() => verifyImports(missing), /Unowned module/);
  }
});

test('manual audit commits one complete run per identity and retains the accepted pointer on conflict', async () => {
  const { auditStore } = await load('src/audit-view.mjs');
  const { auditSnapshot } = await load('src/local-audit.mjs');
  const source = JSON.parse(await readFile(join(destination,'src/audit-fixture.json')));
  const other = structuredClone(source);
  other.run_id = 'manual-B';
  for (const key of ['IN_Quotes','IN_Positions','IN_Balance','IN_Orders','executions'])
    other[key].forEach(row=>{row.run_id=other.run_id;});
  const pack = async input => ({ input, audit:await auditSnapshot(input) });
  const adapter = new MemoryAdapter(), tabA = auditStore(adapter), tabB = auditStore(adapter);
  const [{revision}, second] = await Promise.all([tabA.latest(),tabB.latest()]);
  assert.equal(second.revision,revision);
  const a = await pack(source), b = await pack(other);
  const both = await Promise.allSettled([tabA.accept(a,revision),tabB.accept(b,revision)]);
  assert.equal(both.filter(r=>r.status==='fulfilled').length,1);
  const current = await tabA.latest(), accepted = current.pack;
  const stale = accepted.input.run_id === a.input.run_id ? b : a;
  await assert.rejects(tabB.accept(stale,revision),/Another tab/);
  await tabB.accept(accepted,revision);
  assert.deepEqual(await tabB.latest(),current);
  const invalid = structuredClone(stale.input);
  invalid.IN_Balance[0].cash = '=1';
  await assert.rejects(tabB.accept(await pack(invalid),current.revision),/invalid landing rows/);
  assert.deepEqual(await tabA.latest(),current);
});
