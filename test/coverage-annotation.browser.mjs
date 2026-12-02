import { chooseDropdown } from './dropdown-browser.mjs';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { ownerRoot } from '../scripts/build.mjs';
import { serve } from '../scripts/serve.mjs';

const ownerRequire = createRequire(join(ownerRoot(), 'agentic-design-system', 'package.json'));
const { chromium } = ownerRequire('playwright');
const livePort = process.env.TRADING_PREVIEW_PORT;
assert.ok(!livePort || /^[1-9]\d{0,4}$/.test(livePort) && Number(livePort) <= 65535, 'Expected a valid loopback preview port');
const server = livePort ? null : await serve(0);
const url = new URL('coverage.html', 'http://127.0.0.1:' + (livePort || server.address().port));
const browser = await chromium.launch().catch(error => { server?.close(); throw error; });
try {
  const shared = await import('data:text/javascript;base64,' + Buffer.from(await (await fetch(new URL(
    'owners/design/site/annotation-targets.js', url
  ))).arrayBuffer()).toString('base64'));
  for (const [device, profile] of Object.entries(shared.supportedResponsiveTargets)) {
    const context = await browser.newContext({ ...profile, serviceWorkers: 'block' });
    try {
      const page = await context.newPage();
      const response = await page.goto(url.href);
      assert.ok(response?.ok(), 'Coverage page failed to load');
      const surface = page.getByRole('region', { name: 'Outstanding market and research queries' });
      const rows = surface.getByRole('table', { name: 'Market queries table' }).locator('tbody tr');
      await rows.last().scrollIntoViewIfNeeded();
      assert.equal(await rows.count(), 238);
      assert.ok(await rows.last().evaluate(row => row.closest('.route-record-content').scrollTop > 0));
      await chooseDropdown(surface.getByLabel('View layout'), 'kanban');
      const cards = surface.locator('[data-base-card]');
      await cards.last().scrollIntoViewIfNeeded();
      assert.equal(await cards.count(), 238);
      assert.equal(await surface.getByRole('button', { name: /^(previous|next|show more .* records)$/i }).count(), 0);
      await page.evaluate(shared.assertAnnotationTargets, {
        requiredTargets: ['coverage-market-queries'], scrollIntoView: true, checkOverlayStylesheet: true,
      });
      console.log(device + ' Trading coverage pointer and overlay passed');
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
  if (server) {
    const closed = once(server, 'close');
    server.close();
    await closed;
  }
}
