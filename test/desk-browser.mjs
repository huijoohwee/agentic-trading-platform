import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serve } from '../scripts/serve.mjs';
import { verifyTradingSkills } from './skills-browser.mjs';
async function chooseDeskOption(page, select, value) {
  const trigger = select.locator('xpath=following-sibling::button[1]');
  await trigger.press('Enter');
  await page.getByRole('menu').locator('button[role="menuitemradio"][value="' + value + '"]').click();
  assert.equal(await select.inputValue(), value);
}
async function verifyPlaybookDesk(page) {
  const panel = page.locator('#playbook');
  const status = panel.locator('#playbook-status');
  const choose = panel.locator('#playbook-source');
  const posture = panel.locator('#playbook-posture');
  const sectors = panel.getByRole('table', { name: 'Sector strength', exact: true });
  const checks = panel.getByRole('table', { name: 'Pre-order checks', exact: true });
  const source = panel.locator('#playbook-ticket-source');
  await page.getByRole('navigation', { name: 'Desk sections' }).getByRole('link', { name: 'Playbook', exact: true }).click();
  await status.filter({ hasText: 'Desk fixture · synthetic' }).waitFor();
  assert.equal(await choose.inputValue(), 'desk');
  assert.equal(await posture.locator('time[datetime="2026-11-13"]').count(), 1);
  assert.equal(await posture.locator('time[datetime="2026-11-18T21:00:00Z"]').count(), 1);
  assert.equal(await posture.locator('time[datetime="2026-11-19T14:30:00Z"]').count(), 1);
  assert.equal(await posture.locator('time[datetime="2026-11-19T21:00:00Z"]').count(), 1);
  await posture.getByText('FULL', { exact: true }).waitFor();
  assert.equal(await panel.locator('#playbook-sector-source time[datetime="2026-11-18"]').count(), 1);
  await sectors.getByText('XLB', { exact: true }).waitFor();
  assert.equal(await sectors.getByRole('row').count(), 12);
  for (let index = 1; index <= 7; index++)
    await checks.getByRole('row').filter({ hasText: 'PB-C0' + index }).getByText('PASS', { exact: true }).waitFor();
  for (const date of ['2026-11-19T15:00:00Z', '2026-11-19T14:59:00Z', '2026-11-24'])
    assert.ok(await source.locator('time[datetime="' + date + '"]').count(), date);
  await chooseDeskOption(page, choose, 'cloud');
  await status.filter({ hasText: 'Cloud fixture · synthetic' }).waitFor();
  await posture.getByText('AA Trading v6 / Portfolio v3', { exact: true }).waitFor();
  assert.equal(await source.getByText('25', { exact: true }).count(), 1);
  await chooseDeskOption(page, choose, 'saved');
  await status.getByText('No saved audit on this device.', { exact: true }).waitFor();
  assert.equal(await panel.locator('#playbook-evidence').isVisible(), false);

  const saveAudit = includePlaybook => page.evaluate(async includePlaybook => {
    const [{ openLocalAuditStore }, { auditSnapshot }, { playbookFixture }, { recordDirective }] = await Promise.all([
      import('/src/audit-view.mjs'), import('/src/local-audit.mjs'), import('/src/playbook-fixture.mjs'), import('/src/regime.mjs'),
    ]);
    const base = await fetch('/src/audit-fixture.json').then(response => response.json());
    const store = openLocalAuditStore();
    const { revision } = await store.latest();
    if (!includePlaybook) return store.accept({ input: base, audit: await auditSnapshot(base) }, revision);
    const input = await playbookFixture(base, 'desk');
    const { profile, reading, sectors, directive } = (await auditSnapshot(input)).playbook;
    input.playbook.directive = await recordDirective({ ...directive, expiresAt: '2026-11-19T14:45:00Z' }, reading, sectors, profile);
    input.tickets[0].directive_digest = input.playbook.directive.digest;
    input.tickets.push({ ...input.tickets[0], ticket_id: 'T-PB10-SECOND', qty: 1, sector: 'UNSPECIFIED' });
    input.playbook.facts['T-PB10-SECOND'] = input.playbook.facts[input.tickets[0].ticket_id];
    return store.accept({ input, audit: await auditSnapshot(input) }, revision);
  }, includePlaybook);
  const reload = panel.getByRole('button', { name: 'Reload evidence' });
  await saveAudit(false);
  await reload.click();
  await status.getByText('The latest saved audit has no Playbook evidence.', { exact: true }).waitFor();
  assert.equal(await panel.locator('#playbook-evidence').isVisible(), false);

  await saveAudit(true);
  await reload.click();
  await status.filter({ hasText: 'Saved synthetic audit' }).waitFor();
  await posture.getByText('directive expired', { exact: true }).waitFor();
  assert.equal(await posture.locator('time[datetime="2026-11-19T14:45:00Z"]').count(), 1);
  await checks.getByRole('row').filter({ hasText: 'PB-C01' }).getByText('UNKNOWN', { exact: true }).waitFor();
  await chooseDeskOption(page, panel.locator('#playbook-ticket'), 'T-PB10-SECOND');
  await checks.getByRole('row').filter({ hasText: 'PB-C02' }).getByText('FAIL', { exact: true }).waitFor();
  assert.match(await panel.locator('#playbook-ticket-status').innerText(), /T-PB10-SECOND.*FAIL/);
  await panel.getByText('Evidence digests', { exact: true }).click();
  assert.match(await panel.locator('#playbook-digests code').last().textContent(), /^[a-f0-9]{64}$/);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth),
    'Playbook fits desktop and mobile widths');
}

export async function verifyDesk(browser) {
  const dir = await mkdtemp(join(tmpdir(), 'desk-browser-')),
    server = await serve(0, { practiceDirectory: dir });
  const origin = 'http://127.0.0.1:' + server.address().port;
  try {
    for (const mobile of [false, true]) {
      const ctx = await browser.newContext({
        viewport: mobile ? { width: 360, height: 780 } : { width: 1300, height: 900 },
        isMobile: mobile,
        hasTouch: mobile
      });
      try {
        const page = await ctx.newPage(),
          errors = [];
        page.on('pageerror', (e) => errors.push(e.message));
        page.on('request', (r) => {
          if (!r.url().startsWith(origin + '/')) errors.push('Outside origin');
        });
        await page.goto(origin);
        await page.getByRole('link', { name: 'Open paper trading desk' }).click();
        await page.locator('#storage').filter({ hasText: 'Saved on loopback' }).waitFor();
        await page.locator('#stream').filter({ hasText: 'Synthetic event stream' }).waitFor();
        const venue = page.getByRole('button', { name: 'Venue', exact: true });
        await venue.waitFor();
        assert.equal(await venue.getAttribute('data-agentic-select'), 'true');
        assert.equal(await page.locator('#venue').isVisible(), false);
        await venue.press('Enter');
        const menu = page.getByRole('menu', { name: 'Venue', exact: true });
        const selected = menu.getByRole('menuitemradio', { name: 'Local replay', checked: true });
        await selected.waitFor();
        assert.equal(await selected.evaluate(node => getComputedStyle(node).borderTopWidth), '1px');
        await selected.press('Escape');
        await menu.waitFor({ state: 'hidden' });
        await page.getByRole('navigation', { name: 'Desk sections' }).getByRole('link', { name: 'Market', exact: true }).click();
        assert.ok(await page.locator('#market').evaluate(section => section.getBoundingClientRect().top >=
          document.querySelector('.agentic-toolbar').getBoundingClientRect().bottom), 'Market anchor clears the toolbar');
        await verifyTradingSkills(page, mobile);
        const read = () => page.evaluate(() => fetch('/api/practice/session').then((r) => r.json()));
        const wait = (predicate) => page.waitForFunction(predicate, null, { timeout: 8000 });
        // A failed stream can use the independently readable local snapshot, then recover.
        if (!mobile) {
          await page.route('**/api/practice/events?*', (route) => route.abort());
          await page.reload();
          await page.locator('#stream').filter({ hasText: 'Loopback synthetic stream' }).waitFor();
          await page.unroute('**/api/practice/events?*');
          await page.reload();
          await page.locator('#stream').filter({ hasText: 'Synthetic event stream' }).waitFor();
        }
        await page.locator('#search').fill('bir');
        await chooseDeskOption(page, page.locator('#instrument'), 'BIR.USD');
        await wait(() => document.querySelector('#symbol').textContent === 'BIR.USD');
        await chooseDeskOption(page, page.locator('#frame'), '3h');
        await chooseDeskOption(page, page.locator('#preset'), 'Momentum');
        await page.locator('[data-pane=macd]').waitFor();
        await page.locator('#expand').click();
        assert.equal(await page.locator('#expand').getAttribute('aria-pressed'), 'true');
        await page.keyboard.press('Escape');
        await page.locator('#flow summary').click();
        await page.locator('#bids .table-view').waitFor();
        await page.locator('#tape .table-view').waitFor();
        await page.locator('#place').click();
        await wait(() => document.querySelector('#notice').textContent === 'FILLED');
        assert.equal((await read()).session.fills.length, 1);
        await chooseDeskOption(page, page.locator('#ticket [name=type]'), 'LIMIT');
        await page.locator('#ticket [name=trigger]').fill('0.5');
        await page.locator('#place').click();
        await page.locator('#working button').waitFor();
        await page.locator('#working button').click();
        await wait(() => document.querySelector('#notice').textContent === 'CANCELLED');
        await chooseDeskOption(page, page.locator('#ticket [name=type]'), 'STOP');
        await page.locator('#ticket [name=trigger]').fill('800');
        await page.locator('#place').click();
        await page.locator('#working button').waitFor();
        await page.locator('#run').click();
        await page.locator('#report').filter({ hasText: 'closed' }).waitFor();
        assert.equal((await read()).session.fills.length, 1);
        await page.locator('#prediction [name=note]').fill('manual signal');
        await page.getByRole('button', { name: 'Record prediction', exact: true }).click();
        await page.locator('#calls .table-view').waitFor();
        assert.equal((await read()).session.predictions[0].note, 'manual signal');
        assert.equal((await read()).session.predictions[0].confidence, 50);
        const downloading = page.waitForEvent('download');
        await page.locator('#csv').click();
        const file = await downloading;
        assert.match(await readFile(await file.path(), 'utf8'), /BIR\.USD/);
        const sheet = page.waitForEvent('download');
        await page.locator('#sheets').click();
        assert.match(await readFile(await (await sheet).path(), 'utf8'), /Paper trade journal/);
        await page.locator('#funds').evaluate((f) => (f.parentElement.open = true));
        await page.locator('#funds input').fill('100');
        await page.locator('#funds button').click();
        await wait(() => document.querySelector('#notice').textContent === 'SAVED');
        await page.reload();
        await page.locator('#storage').filter({ hasText: 'Saved on loopback' }).waitFor();
        assert.equal(await page.locator('#frame').inputValue(), '3h');
        assert.equal(await page.locator('#preset').inputValue(), 'Momentum');
        assert.ok(
          await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth),
          'desktop/mobile width'
        );
        await page.evaluate(() => scrollTo(0, 0));
        if (process.env.TRADING_SCREENSHOT_DIR)
          await page.screenshot({
            path: join(process.env.TRADING_SCREENSHOT_DIR, 'practice-' + (mobile ? 'mobile' : 'desktop') + '.png')
          });
        await page.evaluate(async () => {
          await navigator.serviceWorker.ready;
        });
        await ctx.setOffline(true);
        await page.reload();
        await page.locator('#storage').filter({ hasText: 'cached revision' }).waitFor();
        await page.locator('#stream').filter({ hasText: 'sealed synthetic replay' }).waitFor();
        await verifyTradingSkills(page, mobile);
        await page.locator('#run').click();
        await page.locator('#report').filter({ hasText: 'closed' }).waitFor();
        assert.equal(await page.locator('#symbol').textContent(), 'BIR.USD');
        assert.equal(await page.evaluate(() => performance.getEntriesByType('resource')
          .some(e => e.name.endsWith('/src/desk-playbook.mjs'))), false);
        await verifyPlaybookDesk(page);
        assert.deepEqual(errors, []);
        console.log(
          (mobile ? 'Mobile' : 'Desktop') + ' practice: stream, orders, research, exports and offline Playbook readback passed.'
        );
      } finally {
        await ctx.close();
      }
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await rm(dir, { recursive: true, force: true });
  }
}
