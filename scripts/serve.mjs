import { validateContentSecurityPolicy } from 'agentic-os/content-security-policy';
import { previewRevisionHeaders } from 'agentic-os/dev-release';
import { observerEnvironment } from './observer-server.mjs';
import { serveAssets } from './local-server.mjs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { assemble, root } from './build.mjs';

const LOCAL_FIRST_CSP = validateContentSecurityPolicy(
  "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; worker-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
);
const LOCAL_FIRST_DEV_CSP = validateContentSecurityPolicy(
  `${LOCAL_FIRST_CSP}; style-src-elem 'self' 'unsafe-inline'`
);

export async function loadCommercePolicies() {
  return { LOCAL_FIRST_CSP, LOCAL_FIRST_DEV_CSP };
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
