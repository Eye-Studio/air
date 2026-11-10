import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { zipSync } from 'three/examples/jsm/libs/fflate.module.js';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { useSunlessAtmosphere } from '../shaders/webgpu/sunless-atmosphere.mjs';
import { assertGpuBufferEqual } from './helpers/gpu-buffer-equality.mjs';
import { summarizePairedProfiles } from './helpers/paired-profile-evidence.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
export async function verifySunlessFrame(read) {
  const json = async name => JSON.parse(await read(name));
  const owner = await json('owner.json'), report = await json('probe/report.json');
  assert.equal(owner.passed, true); assert.equal(owner.code, 0); assert.equal(owner.deadlineExpired, false);
  assert.equal(owner.signal, null); assert.equal(owner.killError, null);
  assert.equal(report.passed, true); assert.deepEqual(report.errors, []);
  assert.equal(report.sourceCapability, 'single-point-v3'); assert.equal(report.width, 512); assert.equal(report.height, 320);
  for (const [name, pin] of Object.entries(report.pins)) {
    const bytes = await read('probe/' + name);
    assert.equal(bytes.length, pin.bytes, name); assert.equal(hash(bytes), pin.sha256, name);
  }
  assert.deepEqual(await json('probe/source-root.json'), {
    revision: 'd3da5fd28fa633843cd76dfa3fccbba641558980', trackedDirty: false, explicit: true,
  });
  const policy = await json('probe/sunless-policy.json'); assert.ok([0, 36].includes(policy.power));
  const frame = await read('probe/frame.bin'); assert.equal(frame.length, 512);
  assert.equal(frame.readFloatLE(43 * 4), policy.power);
  const params = await json('probe/params.json'); assert.equal(params.pointSampleFusion, true);
  assert.equal(params.cooperativeAtmosphere, false); assert.equal(params.physicalIndirect, false);
  const fixture = await json('probe/fixture.json'); assert.equal(fixture.realdata.pointStatus.status, 'ready');
  assert.equal(fixture.realdata.reliefVersion, 3); assert.equal(fixture.realdata.grid.spacing, 4);
  const original = 'single-point-v3', candidate = original + '-sunless-atmosphere';
  const h = await loadRayTransport('specular'); let changedSources = 0;
  const files = Object.keys(report.pins).filter(name => name.startsWith(original + '-')
    && !name.startsWith(candidate + '-') && name.endsWith('.wgsl'));
  assert.equal(files.length, 12);
  for (const name of files) {
    const before = (await read('probe/' + name)).toString();
    const after = /\bfn integrateAtmosphereSegment(?:At)?\(/.test(before)
      ? useSunlessAtmosphere(before, h.builder.functionRange) : before;
    assert.equal((await read('probe/' + candidate + name.slice(original.length))).toString(), after);
    if (after !== before) changedSources++;
  }
  assert.ok(changedSources >= 2);
  let equalBuffers = 0;
  for (const terrain of ['resident', 'relief-only']) for (const binding of [0, 1, 2, 3, 4, 5, 9]) {
    const baseline = await read(`probe/${terrain}-${original}-0-${binding}.bin`);
    for (const variant of [original, candidate]) {
      for (let sample = 0; sample < 3; sample++) {
        assertGpuBufferEqual(await read(`probe/${terrain}-${variant}-${sample}-${binding}.bin`), baseline); equalBuffers++;
      }
      assertGpuBufferEqual(await read(`probe/queued-final-${terrain}-${variant}-${binding}.bin`), baseline); equalBuffers++;
    }
  }
  const profiles = await summarizePairedProfiles(await json('probe/queued-profile.json'),
    file => read('probe/' + file), { original, candidate });
  const comparisons = profiles[original].rows.map((base, i) => {
    const next = profiles[candidate].rows[i]; assert.equal(base.terrain, next.terrain);
    return { terrain: base.terrain, baselineMs: base.groupedMedianMs, candidateMs: next.groupedMedianMs,
      reduction: 1 - next.groupedMedianMs / base.groupedMedianMs };
  });
  return { power: policy.power, changedSources, equalBuffers, profiles, comparisons,
    scope: 'Paired frozen same-input core with genuine v3 field; not ordinary game FPS or native/Metal acceptance' };
}

async function pack(root, destination) {
  const read = name => readFile(join(root, name)), summary = await verifySunlessFrame(read);
  const report = JSON.parse(await read('probe/report.json')), entries = {}, blobs = {};
  for (const name of ['owner.json', 'probe/report.json', ...Object.keys(report.pins).map(name => 'probe/' + name)]) {
    const bytes = await read(name), sha256 = hash(bytes);
    entries[name] = { bytes: bytes.length, sha256 }; blobs['blobs/' + sha256] = bytes;
  }
  blobs['index.json'] = Buffer.from(JSON.stringify({ entries }));
  blobs['summary.json'] = Buffer.from(JSON.stringify(summary));
  const bytes = Buffer.from(zipSync(blobs, { level: 9 })); await mkdir(destination, { recursive: true });
  await writeFile(join(destination, 'qualification.zip'), bytes, { flag: 'wx' });
  await writeFile(join(destination, 'summary.json'), JSON.stringify({ ...summary, archiveBytes: bytes.length, archiveSha256: hash(bytes) }, null, 2), { flag: 'wx' });
  console.log(JSON.stringify({ power: summary.power, comparisons: summary.comparisons, equalBuffers: summary.equalBuffers,
    archiveBytes: bytes.length, archiveSha256: hash(bytes) }));
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  assert.ok(process.argv[2] && process.argv[3]); await pack(resolve(process.argv[2]), resolve(process.argv[3]));
}
