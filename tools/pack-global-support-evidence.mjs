import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { zipSync } from 'three/examples/jsm/libs/fflate.module.js';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { useSolarGlobalSupportStep } from './candidates/solar-global-support-step.mjs';
import { assertGpuBufferEqual } from './helpers/gpu-buffer-equality.mjs';
import { summarizePairedProfiles } from './helpers/paired-profile-evidence.mjs';
import { decodeHalf } from './helpers/half-float.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
export async function verifyGlobalSupportEvidence(read) {
  const json = async name => JSON.parse(await read(name));
  const owner = await json('owner.json'), report = await json('probe/report.json');
  assert.equal(owner.code, 0); assert.equal(owner.passed, true); assert.equal(owner.deadlineExpired, false);
  assert.equal(owner.signal, null); assert.equal(owner.killError, null);
  assert.equal(report.passed, true); assert.deepEqual(report.errors, []);
  assert.equal(report.width, 512); assert.equal(report.height, 320);
  assert.equal(report.sourceCapability, 'single-point-v3');
  for (const [name, pin] of Object.entries(report.pins)) {
    const bytes = await read('probe/' + name);
    assert.equal(bytes.length, pin.bytes, name); assert.equal(hash(bytes), pin.sha256, name);
  }
  assert.deepEqual(await json('probe/source-root.json'), {
    revision: '2e400584dd77a581890a70fc6d72f2d01e359402', trackedDirty: false, explicit: true,
  });
  const frame = await read('probe/frame.bin');
  assert.equal(frame.readFloatLE(43 * 4), 36); assert.equal(frame.readFloatLE(44 * 4), 1);
  assert.equal((await json('probe/params.json')).pointSampleFusion, true);
  const fixture = await json('probe/fixture.json');
  assert.equal(fixture.realdata.reliefVersion, 3); assert.equal(fixture.realdata.grid.spacing, 4);
  assert.equal(fixture.realdata.pointStatus.status, 'ready');
  const original = 'single-point-v3';
  const allPasses = Object.keys(report.pins).some(name => name.startsWith(original + '-all-global-support-step-'));
  const candidate = original + (allPasses ? '-all-global-support-step' : '-global-support-step');
  const h = await loadRayTransport('specular');
  const keys = Object.keys(report.pins).filter(name => name.startsWith(original + '-')
    && !name.startsWith(candidate + '-') && name.endsWith('.wgsl'));
  assert.equal(keys.length, 12); let changedSources = 0;
  for (const key of keys) {
    const before = (await read('probe/' + key)).toString();
    const after = (allPasses ? before.includes('fn intersectGlobalReliefDistance(') : key.endsWith('-specularSolarLighting.wgsl'))
      ? useSolarGlobalSupportStep(before, h.builder.functionRange) : before;
    assert.equal((await read('probe/' + candidate + key.slice(original.length))).toString(), after);
    if (after !== before) changedSources++;
  }
  if (allPasses) assert.ok(changedSources >= 3); else assert.equal(changedSources, 1);
  let equalBuffers = 0;
  for (const terrain of ['resident', 'relief-only']) for (const binding of [0, 1, 2, 3, 4, 5, 9]) {
    const baseline = await read(`probe/${terrain}-${original}-0-${binding}.bin`);
    assert.equal(baseline.length, 512 * 320 * (binding === 0 ? 16 : 8));
    for (let at = 0; at < baseline.length; at += binding === 0 ? 4 : 2) {
      assert.ok(Number.isFinite(binding === 0 ? baseline.readFloatLE(at) : decodeHalf(baseline.readUInt16LE(at))));
    }
    for (const variant of [original, candidate]) {
      for (let sample = 0; sample < 3; sample++) {
        assertGpuBufferEqual(await read(`probe/${terrain}-${variant}-${sample}-${binding}.bin`), baseline); equalBuffers++;
      }
      assertGpuBufferEqual(await read(`probe/queued-final-${terrain}-${variant}-${binding}.bin`), baseline); equalBuffers++;
    }
  }
  assert.equal(equalBuffers, 112);
  const profiles = await summarizePairedProfiles(await json('probe/queued-profile.json'),
    name => read('probe/' + name), { original, candidate });
  const comparisons = profiles[original].rows.map((before, i) => {
    const after = profiles[candidate].rows[i]; assert.equal(before.terrain, after.terrain);
    return { terrain: before.terrain, baselineMs: before.groupedMedianMs, candidateMs: after.groupedMedianMs,
      reduction: 1 - after.groupedMedianMs / before.groupedMedianMs };
  });
  return { ...(allPasses ? { allPasses: true } : {}), changedSources, equalBuffers, comparisons, profiles,
    scope: 'Paired frozen daytime core; not ordinary FPS, first-root proof, native/Metal or user-image acceptance' };
}

async function pack(root, output) {
  const read = name => readFile(join(root, name)), summary = await verifyGlobalSupportEvidence(read);
  const report = JSON.parse(await read('probe/report.json')), entries = {}, blobs = {};
  for (const name of ['owner.json', 'probe/report.json', ...Object.keys(report.pins).map(name => 'probe/' + name)]) {
    const bytes = await read(name), sha256 = hash(bytes); entries[name] = { bytes: bytes.length, sha256 };
    blobs['blobs/' + sha256] = bytes;
  }
  blobs['index.json'] = Buffer.from(JSON.stringify({ entries }));
  blobs['summary.json'] = Buffer.from(JSON.stringify(summary));
  const bytes = Buffer.from(zipSync(blobs, { level: 9 })); await mkdir(output, { recursive: true });
  await writeFile(join(output, 'qualification.zip'), bytes, { flag: 'wx' });
  await writeFile(join(output, 'summary.json'), JSON.stringify({ ...summary,
    archiveBytes: bytes.length, archiveSha256: hash(bytes) }, null, 2), { flag: 'wx' });
  console.log(JSON.stringify({ comparisons: summary.comparisons, archiveBytes: bytes.length, archiveSha256: hash(bytes) }));
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  assert.ok(process.argv[2] && process.argv[3]); await pack(resolve(process.argv[2]), resolve(process.argv[3]));
}
