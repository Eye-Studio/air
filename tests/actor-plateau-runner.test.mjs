import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, access } from 'node:fs/promises';
import { join, resolve, dirname, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadRocketEvidence } from './helpers/rocket-evidence-cas.mjs';

const driver = fileURLToPath(new URL('../tools/actor-plateau-gpu.mjs', import.meta.url));
test('preparation never imports Dawn; changed inputs and malformed flags fail before GPU work', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'air-actor-plateau-runner-'));
  try {
    const capture = join(directory, 'capture'), probe = join(capture, 'probe'); await mkdir(probe, { recursive: true });
    const evidence = loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/', import.meta.url), []);
    for (const name of ['global-relief.bin', 'query-uniforms-sun-0-horizon.bin',
      'query-samples-sun-0-horizon.bin', 'budget-candidate-atmosphere.wgsl']) {
      await writeFile(join(probe, name), evidence.blob(evidence.archive.cases.attribution.files['probe/' + name]));
    }
    const run = (name, flag) => spawnSync(process.execPath,
      [driver, join(directory, 'intentionally-missing-dawn.mjs'), capture, join(directory, name)],
      { encoding: 'utf8', timeout: 15000, windowsHide: true,
        env: { ...process.env, AIR_ACTOR_PLATEAU_PREPARE_ONLY: flag } });
    const prepared = run('prepared', '1'); assert.ifError(prepared.error);
    assert.equal(prepared.status, 0, prepared.stdout + prepared.stderr);
    const receipt = JSON.parse(await readFile(join(directory, 'prepared/probe/prepared.json')));
    assert.equal(receipt.preparedOnly, true); assert.equal(receipt.gpuExecuted, false); assert.equal(receipt.count, 12305);
    assert.equal(receipt.outputStrideBytes, 96);
    await assert.rejects(access(join(directory, 'prepared/probe/actual.bin')));
    await assert.rejects(access(join(directory, 'prepared/probe/report.json')));
    const malformed = run('bad-flag', 'yes'); assert.ifError(malformed.error);
    assert.notEqual(malformed.status, 0); assert.match(malformed.stderr, /Strict preparation flag/);
    const bytes = await readFile(join(probe, 'query-uniforms-sun-0-horizon.bin')); bytes[0] ^= 1;
    await writeFile(join(probe, 'query-uniforms-sun-0-horizon.bin'), bytes);
    const changed = run('changed-input', '1'); assert.ifError(changed.error); assert.notEqual(changed.status, 0);
    assert.doesNotMatch(changed.stderr, /ERR_MODULE_NOT_FOUND/);
    assert.equal(JSON.parse(await readFile(join(directory, 'changed-input/owner.json'))).passed, false);
    await assert.rejects(access(join(directory, 'changed-input/probe/prepared.json')));
  } finally {
    assert.equal(dirname(resolve(directory)), resolve(tmpdir()));
    assert.ok(basename(directory).startsWith('air-actor-plateau-runner-'));
    await rm(directory, { recursive: true, force: true });
  }
});
