import test from 'node:test';
import assert from 'node:assert/strict';
import ownerRevisions from '../scripts/owner-revisions.json' with { type: 'json' };
import { loadCommercePolicies } from '../scripts/serve.mjs';
import {
  MAX_CHUNK_BYTES,
  MAX_FILE_LINES,
  checkLineBudget,
  countLines,
  evaluateFileBudgets,
} from '../scripts/check-line-budget.mjs';

test('tracked repository files satisfy <=600L and <500,000 B budgets', () => {
  const result = checkLineBudget();
  assert.ok(result.checkedFiles > 0);
  assert.equal(countLines(Buffer.from('')), 0);
  assert.equal(countLines(Buffer.from('a\nb\n')), 2);
  assert.equal(countLines(Buffer.from('a\nb')), 2);
});

test('budget evaluator fails closed on >600L source files and >=500,000 B chunks', () => {
  const overLines = Buffer.from('x\n'.repeat(MAX_FILE_LINES + 1));
  const atLimit = Buffer.from('x\n'.repeat(MAX_FILE_LINES));
  const overBytes = Buffer.alloc(MAX_CHUNK_BYTES, 0x61);
  assert.deepEqual(evaluateFileBudgets([{ path: 'src/ok.mjs', bytes: atLimit }]), []);
  assert.match(
    evaluateFileBudgets([{ path: 'src/too-long.mjs', bytes: overLines }])[0],
    /601L > 600L budget/
  );
  assert.match(
    evaluateFileBudgets([{ path: 'dist/chunk.bin', bytes: overBytes }])[0],
    /500000 B >= 500000 B budget/
  );
});

test('owner revisions exclude unenrolled agentic-commerce-os while preserving validated local-first CSP', async () => {
  assert.equal(Object.hasOwn(ownerRevisions, 'agentic-commerce-os'), false);
  const { LOCAL_FIRST_CSP, LOCAL_FIRST_DEV_CSP } = await loadCommercePolicies();
  assert.match(LOCAL_FIRST_CSP, /^default-src 'none';/);
  assert.equal(LOCAL_FIRST_DEV_CSP, `${LOCAL_FIRST_CSP}; style-src-elem 'self' 'unsafe-inline'`);
});
