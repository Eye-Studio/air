import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { loadRegionalReferenceCapture, REGIONAL_REFERENCE_SHA } from '../tools/helpers/regional-reference-capture.mjs';

test('frozen full reference is authenticated and explicitly not selected execution or cost', async () => {
  const r = await loadRegionalReferenceCapture(new URL('../docs/evidence/regional-reflection-frame-20261110/qualification.zip', import.meta.url));
  assert.equal(r.receipt.sha256, REGIONAL_REFERENCE_SHA);
  assert.equal(r.receipt.mode, 'frozen-full-reference');
  assert.match(r.receipt.scope, /not current selected full execution or timing/);
  for (const terrain of ['resident', 'relief-only']) for (const binding of [0, 1, 2, 3, 4, 5, 9]) {
    assert.equal(r.get(`${terrain}-full-0-${binding}.bin`).length, 256 * 192 * (binding === 0 ? 16 : 8));
  }
  assert.throws(() => r.get('nonexistent.bin'));
});

test('an invented reference cannot replace the pinned GPU archive', async () => {
  const root = await mkdtemp(join(tmpdir(), 'air-regional-reference-'));
  try {
    const file = join(root, 'fake.zip'); await writeFile(file, 'fake reference');
    await assert.rejects(loadRegionalReferenceCapture(file), /Immutable full GPU reference/);
  } finally { await rm(root, { recursive: true, force: true }); }
});
