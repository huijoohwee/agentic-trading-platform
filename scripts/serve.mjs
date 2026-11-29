import { previewRevisionHeaders } from 'agentic-os/dev-release';
import ownerRevisions from './owner-revisions.json' with { type: 'json' };
import { observerEnvironment } from './observer-server.mjs';
import { serveAssets } from './local-server.mjs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { assemble, ownerRoot, readPinnedBytes, root } from './build.mjs';

export async function loadCommercePolicies() {
  const revision = ownerRevisions['agentic-commerce-os'];
  const path = 'src/local-first/content-security-policy.ts';
  const source = readPinnedBytes(join(ownerRoot(), 'agentic-commerce-os'), revision, path, 8192);
  return import('data:text/javascript;base64,' + source.toString('base64'));
}

export async function serve(
  port = 4181,
  { runtimeApi, observerConfig, practiceDirectory = join(root, '.runtime-private', 'desk') } = {}
) {
  const revisionHeaders = previewRevisionHeaders(root);
  const { LOCAL_FIRST_DEV_CSP, LOCAL_FIRST_CSP } = await loadCommercePolicies();
  const { assets } = await assemble({ devDocumentPolicy: LOCAL_FIRST_DEV_CSP });
  return serveAssets(port, {
    assets,
    revisionHeaders,
    documentPolicy: LOCAL_FIRST_DEV_CSP,
    resourcePolicy: LOCAL_FIRST_CSP,
    practiceDirectory,
    runtimeApi,
    observerConfig
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const env = process.env;
  const observerConfig = observerEnvironment(env);
  const server = await serve(Number(env.PORT ?? '4181'), { observerConfig });
  console.log('Agentic Trading · http://127.0.0.1:' + server.address().port);
}
