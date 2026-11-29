import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { ownerRoot } from '../scripts/build.mjs';
import { serve } from '../scripts/serve.mjs';

const ownerRequire = createRequire(join(ownerRoot(), 'agentic-design-system', 'package.json'));
const { chromium } = ownerRequire('playwright');
const server = await serve(0);
const url = new URL('coverage.html', 'http://127.0.0.1:' + server.address().port);
const browser = await chromium.launch().catch(error => { server.close(); throw error; });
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
      await surface.getByRole('table', { name: 'Market queries table' }).getByRole('row').nth(1).waitFor();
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
  const closed = once(server, 'close');
  server.close();
  await closed;
}
