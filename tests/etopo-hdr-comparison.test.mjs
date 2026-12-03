import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const comparator = fileURLToPath(new URL('../tools/compare-etopo-hdr.mjs', import.meta.url));

test('HDR gate accepts one small FP16 step and rejects either exceeded limit', () => {
  const dir = mkdtempSync(join(tmpdir(), 'air-hdr-gate-'));
  try {
    const base = join(dir, 'base.rgba16f');
    const candidate = join(dir, 'candidate.rgba16f');
    const bytes = Buffer.alloc(640 * 400 * 8);
    // At 2^-10, two FP16 steps are still below the absolute limit.
    bytes.writeUInt16LE(0x1400, 0);
    bytes.writeUInt16LE(0x3c00, 2);
    writeFileSync(base, bytes);
    const compare = (r, g) => {
      bytes.writeUInt16LE(r, 0);
      bytes.writeUInt16LE(g, 2);
      writeFileSync(candidate, bytes);
      const { status, stdout } = spawnSync(process.execPath, [comparator, base, candidate, '--gate'], {
        encoding: 'utf8', windowsHide: true,
      });
      return { status, ...JSON.parse(stdout) };
    };
    assert.equal(compare(0x1401, 0x3c00).status, 0);
    const steps = compare(0x1402, 0x3c00);
    assert.equal(steps.pixelsOverBudget, 0);
    assert.equal(steps.maxFp16Steps, 2);
    assert.equal(steps.status, 1);
    const absolute = compare(0x1400, 0x3c01);
    assert.equal(absolute.maxFp16Steps, 1);
    assert.equal(absolute.pixelsOverBudget, 1);
    assert.equal(absolute.status, 1);
  } finally {
    rmSync(join(dir, 'base.rgba16f'), { force: true });
    rmSync(join(dir, 'candidate.rgba16f'), { force: true });
    rmdirSync(dir);
  }
});
