import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

test('GPU evidence runner refuses existing output without altering its archive', () => {
  const output = mkdtempSync(join(tmpdir(), 'air-refit-evidence-'));
  const archive = join(output, 'report.json');
  const bytes = '{"immutableWitness":"original"}';
  writeFileSync(archive, bytes);
  try {
    const r = spawnSync(process.execPath, [fileURLToPath(new URL('../tools/validate-character-refit.mjs', import.meta.url)),
      process.execPath, output], { encoding: 'utf8', timeout: 5000 });
    assert.equal(r.error, undefined);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /EEXIST/);
    assert.equal(readFileSync(archive, 'utf8'), bytes);
  } finally { rmSync(output, { recursive: true, force: true }); }
});
