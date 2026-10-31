import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, writeFile, access, rm, rmdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = process.env.AIR_RELIEF_EVIDENCE_DIR
  || fileURLToPath(new URL('../docs/evidence/planet-regression-isolation-2026-10-30/', import.meta.url));
const tracePath = join(root, 'actual-relief-step-rows.json');
let stored;
try { stored = await readFile(tracePath, 'utf8'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
const cases = [
  ['missing root words', trace => { delete trace.words; }],
  ['duplicated selected ray', trace => { trace.trace.indices[1] = trace.trace.indices[0]; }],
  ['fractional selected ray', trace => { trace.trace.indices[0] += 0.5; }],
  ['uncoupled root words', trace => { trace.words[0] = 0; }],
];
for (const [name, mutate] of cases) test('actual mixed range diagnostic rejects ' + name, { skip: !stored }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'air-mixed-relief-integrity-'));
  try {
    const trace = JSON.parse(stored); mutate(trace);
    const invalid = join(directory, 'invalid.json'), report = join(directory, 'report.json');
    await writeFile(invalid, JSON.stringify(trace));
    const result = spawnSync(process.execPath, [fileURLToPath(new URL('../tools/analyze-mixed-relief-segments.mjs', import.meta.url)),
      join(root, 'actual-specular-tile5-frame22.airray'), join(root, 'actual-relief-rows.json'), invalid, report],
    { windowsHide: true, encoding: 'utf8', timeout: 10000 });
    assert.equal(result.error, undefined);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /(?:capture\/trace contract|trace identity\/terminal drift)/);
    await assert.rejects(access(report), { code: 'ENOENT' });
  } finally {
    await rm(join(directory, 'invalid.json'), { force: true });
    await rm(join(directory, 'report.json'), { force: true });
    await rmdir(directory);
  }
});
