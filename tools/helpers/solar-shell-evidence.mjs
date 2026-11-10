import assert from 'node:assert/strict';
import { readFile, readdir, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { summarizePairedProfiles } from './paired-profile-evidence.mjs';
import { loadRayTransport } from '../../tests/helpers/ray-transport.mjs';
import { useSolarShellDemand } from '../candidates/solar-shell-demand.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
export function unpackSolarShellEvidence(text) {
  const capsule = JSON.parse(gunzipSync(Buffer.from(text.trim(), 'base64')));
  assert.equal(capsule.schema, 1);
  const read = name => {
    const entry = capsule.entries[name]; assert.ok(entry, name);
    const bytes = Buffer.from(entry.base64, 'base64');
    assert.equal(bytes.length, entry.bytes, name); assert.equal(hash(bytes), entry.sha256, name);
    return bytes;
  };
  return { capsule, read };
}

export async function verifySolarShellRejection(read) {
  const json = name => JSON.parse(read(name));
  const owner = json('owner.json'), report = json('probe/report.json');
  assert.equal(owner.passed, true); assert.equal(owner.code, 0); assert.equal(owner.deadlineExpired, false);
  assert.equal(owner.signal, null); assert.equal(owner.killError, null);
  assert.equal(report.passed, true); assert.deepEqual(report.errors, []);
  assert.equal(report.width, 512); assert.equal(report.height, 320); assert.equal(report.sourceCapability, 'single-point-v3');
  assert.deepEqual(json('probe/source-root.json'), {
    revision: '74d4d04edce4548973b7f14646fdc00d6c6ef1f9', trackedDirty: false, explicit: true,
  });
  assert.equal(read('probe/frame.bin').readFloatLE(43 * 4), 36);
  assert.equal(read('probe/frame.bin').readFloatLE(44 * 4), 1);
  const fixture = json('probe/fixture.json'); assert.equal(fixture.realdata.reliefVersion, 3);
  assert.equal(fixture.realdata.pointStatus.status, 'ready'); assert.equal(fixture.realdata.grid.spacing, 4);
  assert.equal(json('probe/params.json').pointSampleFusion, true);
  const original = 'single-point-v3', candidate = original + '-solar-shell-demand';
  const h = await loadRayTransport('specular'); let changedSources = 0;
  const keys = Object.keys(report.pins).filter(name => name.startsWith(original + '-')
    && !name.startsWith(candidate + '-') && name.endsWith('.wgsl'));
  assert.equal(keys.length, 12);
  for (const key of keys) {
    const before = read('probe/' + key).toString();
    const after = /\bfn opticalDepthToSun\(/.test(before) ? useSolarShellDemand(before, h.builder.functionRange) : before;
    assert.equal(read('probe/' + candidate + key.slice(original.length)).toString(), after);
    if (after !== before) changedSources++;
  }
  assert.ok(changedSources >= 2);
  const profiles = await summarizePairedProfiles(json('probe/queued-profile.json'), name => read('probe/' + name), { original, candidate });
  const comparisons = profiles[original].rows.map((before, i) => {
    const after = profiles[candidate].rows[i]; assert.equal(before.terrain, after.terrain);
    assert.ok(after.groupedMedianMs > before.groupedMedianMs * 1.05, 'Both cohorts must support the retained rejection');
    return { terrain: before.terrain, baselineMs: before.groupedMedianMs, candidateMs: after.groupedMedianMs,
      slowdown: after.groupedMedianMs / before.groupedMedianMs - 1 };
  });
  return { decision: 'rejected', changedSources, comparisons, profiles,
    scope: 'Paired frozen daytime core GPU cost; not whole-game FPS or independent image verification',
    limitation: 'Large physical scene/image/scratch readbacks omitted with pin inventories; no independent visual/equality claim from this capsule' };
}

async function pack(root, output) {
  const entries = {}, omitted = {}, add = async name => {
    const bytes = await readFile(join(root, name));
    entries[name] = { bytes: bytes.length, sha256: hash(bytes), base64: bytes.toString('base64') };
  };
  for (const name of ['owner.json', 'stdout.log', 'stderr.log']) await add(name);
  const report = JSON.parse(await readFile(join(root, 'probe/report.json')));
  for (const name of (await readdir(join(root, 'probe'))).sort()) {
    const bytes = await readFile(join(root, 'probe', name));
    if (/\.(json|wgsl|mjs|js)$/.test(name) || name === 'frame.bin' || /^queued-profile-.*\.bin$/.test(name)) await add('probe/' + name);
    else {
      const pin = { bytes: bytes.length, sha256: hash(bytes) }; assert.deepEqual(pin, report.pins[name], name);
      omitted['probe/' + name] = pin;
    }
  }
  for (const [name, pin] of Object.entries(report.pins)) {
    const entry = entries['probe/' + name] ?? omitted['probe/' + name]; assert.ok(entry, name);
    assert.deepEqual({ bytes: entry.bytes, sha256: entry.sha256 }, pin, name);
  }
  const summary = await verifySolarShellRejection(name => Buffer.from(entries[name].base64, 'base64'));
  const bytes = gzipSync(Buffer.from(JSON.stringify({ schema: 1, entries, omitted, summary })), { level: 9 });
  await mkdir(output, { recursive: true });
  await writeFile(join(output, 'rejection.json.gz.base64'), bytes.toString('base64') + '\n', { flag: 'wx' });
  console.log(JSON.stringify({ ...summary, profiles: undefined, gzipBytes: bytes.length, gzipSha256: hash(bytes) }));
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  assert.ok(process.argv[2] && process.argv[3]); await pack(resolve(process.argv[2]), resolve(process.argv[3]));
}
