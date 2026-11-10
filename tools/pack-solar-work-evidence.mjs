import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { zipSync } from 'three/examples/jsm/libs/fflate.module.js';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { createSolarWorkSource } from './solar-work-source.mjs';
import { analyzeSolarWork } from './helpers/solar-work-readback.mjs';
import { assertGpuBufferEqual } from './helpers/gpu-buffer-equality.mjs';
import { decodeHalf } from './helpers/half-float.mjs';
import { createSolarRootStateSource } from './solar-root-state-source.mjs';
import { analyzeSolarRootStates } from './helpers/solar-root-state-readback.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
export async function verifySolarWorkEvidence(read) {
  const json = async name => JSON.parse(await read(name));
  const owner = await json('owner.json'), report = await json('probe/report.json');
  assert.equal(owner.code, 0); assert.equal(owner.passed, true); assert.equal(owner.deadlineExpired, false);
  assert.equal(owner.signal, null); assert.equal(owner.killError, null);
  assert.equal(report.passed, true); assert.deepEqual(report.errors, []);
  assert.match(report.scope, /timings NOT performance evidence/);
  assert.equal(report.width, 512); assert.equal(report.height, 320); assert.equal(report.sourceCapability, 'single-point-v3');
  for (const [name, pin] of Object.entries(report.pins)) {
    const b = await read('probe/' + name); assert.equal(b.length, pin.bytes, name); assert.equal(hash(b), pin.sha256, name);
  }
  const rootTargets = report.pins['solar-root-targets.json'] ? await json('probe/solar-root-targets.json') : null;
  if (rootTargets) assert.deepEqual(rootTargets, [[350, 273], [412, 251]]);
  assert.deepEqual(await json('probe/source-root.json'), {
    revision: rootTargets ? '2e400584dd77a581890a70fc6d72f2d01e359402' : 'c1c61560739421e4c31c8d531f6d636d6eaaab5e',
    trackedDirty: false, explicit: true,
  });
  const original = 'single-point-v3', diagnostic = original + '-solar-work';
  const h = await loadRayTransport('specular');
  const keys = Object.keys(report.pins).filter(name => name.startsWith(original + '-') && !name.startsWith(diagnostic + '-') && name.endsWith('.wgsl'));
  assert.equal(keys.length, 12);
  for (const key of keys) {
    const code = (await read('probe/' + key)).toString(), leaf = key.endsWith('-specularSolarLighting.wgsl');
    let expected = leaf ? createSolarWorkSource(code, h.builder.functionRange) : code;
    if (leaf && rootTargets) expected = createSolarRootStateSource(expected, h.builder.functionRange, { targets: rootTargets, width: 512, height: 320 });
    assert.equal((await read('probe/' + diagnostic + key.slice(original.length))).toString(), expected);
  }
  const summary = {}, rootStates = {}; let equalBuffers = 0;
  for (const terrain of ['resident', 'relief-only']) {
    for (const binding of [0, 1, 2, 3, 4, 5, 9]) {
      const baseline = await read(`probe/${terrain}-${original}-0-${binding}.bin`);
      assert.equal(baseline.length, 512 * 320 * (binding === 0 ? 16 : 8));
      for (let at = 0; at < baseline.length; at += binding === 0 ? 4 : 2) {
        assert.ok(Number.isFinite(binding === 0 ? baseline.readFloatLE(at) : decodeHalf(baseline.readUInt16LE(at))));
      }
      for (const variant of [original, diagnostic]) for (let sample = 0; sample < 3; sample++) {
        assertGpuBufferEqual(await read(`probe/${terrain}-${variant}-${sample}-${binding}.bin`), baseline); equalBuffers++;
      }
    }
    const first = await read(`probe/${terrain}-solar-work-0.bin`);
    assert.equal(first.length, 512 * 320 * 64 + (rootTargets ? rootTargets.length * 12 * 128 : 0));
    summary[terrain] = analyzeSolarWork(first.subarray(0, 512 * 320 * 64), 512, 320);
    if (rootTargets) {
      rootStates[terrain] = analyzeSolarRootStates(first.subarray(512 * 320 * 64), rootTargets);
      assert.equal(rootStates[terrain].events.length, 24);
      for (let i = 0; i < rootTargets.length; i++) {
        const events = rootStates[terrain].events.filter(event => event.targetIndex === i);
        const [x, y] = rootTargets[i], offset = (y * 512 + x) * 64;
        assert.equal(first.readUInt32LE(offset + 12), events.length);
        assert.equal(first.readUInt32LE(offset + 28), events.reduce((total, event) => total + event.iterationCount, 0));
        assert.equal(first.readUInt32LE(offset + 44), Math.max(...events.map(event => event.iterationCount)));
      }
    }
    assert.ok(summary[terrain].activePixels > 20);
    assert.ok(summary[terrain].calls.slice(1).every(value => value > 0));
    for (let sample = 0; sample < 3; sample++) {
      const bytes = await read(`probe/${terrain}-solar-work-${sample}.bin`);
      assertGpuBufferEqual(bytes, first, 'Repeated integer diagnostic differs');
      assert.deepEqual(await json(`probe/${terrain}-solar-work-${sample}.json`), summary[terrain]);
      if (rootTargets) assert.deepEqual(await json(`probe/${terrain}-solar-roots-${sample}.json`), rootStates[terrain]);
    }
  }
  assert.equal(equalBuffers, 84);
  return { equalBuffers, summary, ...(rootTargets ? { rootStates } : {}),
    scope: 'Current actual integer work attribution with exact physical buffers; no timing, original-view or ordinary FPS claim' };
}

async function pack(root, output) {
  const read = name => readFile(join(root, name)), result = await verifySolarWorkEvidence(read);
  const report = JSON.parse(await read('probe/report.json')), entries = {}, blobs = {};
  for (const name of ['owner.json', 'probe/report.json', ...Object.keys(report.pins).map(name => 'probe/' + name)]) {
    const bytes = await read(name), sha256 = hash(bytes); entries[name] = { bytes: bytes.length, sha256 }; blobs['blobs/' + sha256] = bytes;
  }
  blobs['index.json'] = Buffer.from(JSON.stringify({ entries })); blobs['summary.json'] = Buffer.from(JSON.stringify(result));
  const bytes = Buffer.from(zipSync(blobs, { level: 9 })); await mkdir(output, { recursive: true });
  await writeFile(join(output, 'qualification.zip'), bytes, { flag: 'wx' });
  await writeFile(join(output, 'summary.json'), JSON.stringify({ ...result, archiveBytes: bytes.length, archiveSha256: hash(bytes) }, null, 2), { flag: 'wx' });
  console.log(JSON.stringify({ equalBuffers: result.equalBuffers, archiveBytes: bytes.length, archiveSha256: hash(bytes) }));
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  assert.ok(process.argv[2] && process.argv[3]); await pack(resolve(process.argv[2]), resolve(process.argv[3]));
}
