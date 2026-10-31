import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, writeFile, access, rm, rmdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const fixtureRoot = process.env.AIR_MIXED_RELIEF_GPU_FIXTURE_DIR
  || fileURLToPath(new URL('../.air-agents/mixed-relief-point-domain-gpu-v1/', import.meta.url));
const evidence = process.env.AIR_RELIEF_EVIDENCE_DIR
  || fileURLToPath(new URL('../docs/evidence/planet-regression-isolation-2026-10-30/', import.meta.url));
let original;
try {
  original = Object.fromEntries(await Promise.all(['fixture.json', 'receipt.json', 'report.json']
    .map(async name => [name, await readFile(join(fixtureRoot, name), 'utf8')])));
} catch (error) { if (error.code !== 'ENOENT') throw error; }
const mutations = [
  ['binding group drift', f => { f.groups[3][0].binding = 4; }],
  ['dispatch omission', f => { f.dispatch[0] = 0; }],
  ['output byte drift', f => { f.outputBytes += 16; }],
  ['completion marker drift', f => { f.completion.value = 0; }],
  ['unknown mode', (_, receipt) => { receipt.mode = 'anything'; }],
];
for (const [name, mutate] of mutations) test('GPU range receipt rejects ' + name, { skip: !original }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'air-mixed-receipt-'));
  try {
    const fixture = JSON.parse(original['fixture.json']), receipt = JSON.parse(original['receipt.json']);
    mutate(fixture, receipt);
    await writeFile(join(directory, 'fixture.json'), JSON.stringify(fixture));
    await writeFile(join(directory, 'receipt.json'), JSON.stringify(receipt));
    await writeFile(join(directory, 'report.json'), original['report.json']);
    const output = join(directory, 'result.json');
    const result = spawnSync(process.execPath, [fileURLToPath(new URL('../tools/verify-mixed-relief-enclosure-gpu.mjs', import.meta.url)),
      directory, join(evidence, 'mixed-relief-short-segments-f64-reviewed.json'),
      join(evidence, 'mixed-relief-short-segments-shared-exact-f64.json'), output],
    { windowsHide: true, encoding: 'utf8', timeout: 10000 });
    assert.equal(result.error, undefined);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /(?:Fixture descriptor contract drift|Explicit verified fixture mode required)/);
    await assert.rejects(access(output), { code: 'ENOENT' });
  } finally {
    for (const name of ['fixture.json', 'receipt.json', 'report.json', 'result.json']) await rm(join(directory, name), { force: true });
    await rmdir(directory);
  }
});
