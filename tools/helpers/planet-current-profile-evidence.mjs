import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { gzipSync, gunzipSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';
import { summarizeRegionalProfile } from './regional-profile.mjs';

export const selectedRevision = 'd3da5fd28fa633843cd76dfa3fccbba641558980';
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
export const profileOptions = prefix => prefix === 'profile'
  ? { samples: 20, warmup: 4, prefix } : { samples: 64, warmup: 16, prefix };

export function unpackPlanetProfile(text) {
  const capsule = JSON.parse(gunzipSync(Buffer.from(text.trim(), 'base64')));
  assert.equal(capsule.schema, 1);
  const read = name => {
    const entry = capsule.entries[name];
    assert.ok(entry, `Missing archived entry: ${name}`);
    const bytes = Buffer.from(entry.base64, 'base64');
    assert.equal(bytes.length, entry.bytes, name);
    assert.equal(sha256(bytes), entry.sha256, name);
    return bytes;
  };
  return { capsule, read };
}

export async function verifyPlanetProfile(read) {
  const json = name => JSON.parse(read(name));
  const owner = json('owner.json'), report = json('probe/report.json');
  assert.equal(owner.passed, true); assert.equal(owner.code, 0);
  assert.equal(owner.signal, null); assert.equal(owner.deadlineExpired, false);
  assert.equal(owner.killError, null);
  assert.equal(report.passed, true); assert.deepEqual(report.errors, []);
  assert.equal(report.profileOnly, true); assert.equal(report.sourceCapability, 'single-point-v3');
  assert.deepEqual(json('probe/source-root.json'), {
    revision: selectedRevision, trackedDirty: false, explicit: true,
  });
  const summaries = {};
  for (const prefix of ['profile', 'queued-profile']) {
    summaries[prefix] = await summarizeRegionalProfile(json(`probe/${prefix}.json`),
      async name => read('probe/' + name), profileOptions(prefix));
  }
  return summaries;
}

// Offline packaging only: no imports of the GPU harness and no source repinning.
export async function packPlanetProfile(root) {
  const entries = {}, omitted = {};
  const add = async name => {
    const bytes = await readFile(`${root}/${name}`);
    entries[name] = { bytes: bytes.length, sha256: sha256(bytes), base64: bytes.toString('base64') };
  };
  for (const name of ['owner.json', 'stdout.log', 'stderr.log']) await add(name);
  const report = JSON.parse(await readFile(`${root}/probe/report.json`));
  for (const name of (await readdir(`${root}/probe`)).sort()) {
    const retain = /\.(json|mjs|js|wgsl)$/.test(name)
      || /^(queued-)?profile-.*\.bin$/.test(name) || name === 'frame.bin';
    if (retain) await add('probe/' + name);
    else {
      const bytes = await readFile(`${root}/probe/${name}`);
      const pin = { bytes: bytes.length, sha256: sha256(bytes) };
      assert.deepEqual(pin, report.pins[name], name);
      omitted['probe/' + name] = pin;
    }
  }
  const read = name => Buffer.from(entries[name].base64, 'base64');
  for (const [name, pin] of Object.entries(report.pins)) {
    const entry = entries['probe/' + name] ?? omitted['probe/' + name];
    assert.ok(entry, name);
    assert.deepEqual({ bytes: entry.bytes, sha256: entry.sha256 }, pin, name);
  }
  const summaries = await verifyPlanetProfile(read);
  const capsule = { schema: 1, originalRoot: '.air-agents/planet-rgb-current-profile-20261110',
    limitation: 'Large scene/image/scratch readbacks omitted; hashes are inventories, not independently replayable visual or point-packet evidence.',
    entries, omitted, summaries };
  return gzipSync(Buffer.from(JSON.stringify(capsule)), { level: 9 }).toString('base64') + '\n';
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv[2], '--pack');
  assert.ok(process.argv[3]);
  process.stdout.write(await packPlanetProfile(process.argv[3]));
}
