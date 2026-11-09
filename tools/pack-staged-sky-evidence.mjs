import assert from 'node:assert/strict';
import {mkdir, readFile, readdir, writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {gzipSync, gunzipSync} from 'node:zlib';
import {dirname, isAbsolute, join} from 'node:path';
import {pathToFileURL} from 'node:url';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const limit = 32 * 1024 * 1024;
const sibling = 'indirect-primary-frame-20261109';

async function readRun(directory) {
  const raw = await readFile(join(directory, 'report.json')), report = JSON.parse(raw);
  assert.equal(report.executionPassed, true);assert.equal(report.accuracyPassed, true);
  assert.deepEqual(report.errors, []);assert.ok(report.pins && typeof report.pins === 'object');
  const inputs = new Map([['report.json', raw]]);
  for (const [name, pin] of Object.entries(report.pins)) {
    assert.match(name, /^[a-zA-Z0-9_.-]+$/);assert.ok(!inputs.has(name));
    assert.ok(Number.isSafeInteger(pin.bytes) && pin.bytes > 0 && pin.bytes <= limit);
    assert.match(pin.sha256, /^[a-f0-9]{64}$/);
    const bytes = await readFile(join(directory, name));
    assert.equal(bytes.length, pin.bytes);assert.equal(sha(bytes), pin.sha256);
    inputs.set(name, bytes);
  }
  for (const name of (await readdir(directory)).sort()) {
    if (inputs.has(name)) continue;
    assert.ok(['completed.json', 'progress.json'].includes(name), `Unaccounted run file: ${name}`);
    inputs.set(name, await readFile(join(directory, name)));
  }
  for (const name of ['stdout.log', 'stderr.log']) inputs.set(name, await readFile(join(dirname(directory), name)));
  assert.deepEqual(JSON.parse(inputs.get('completed.json')), report.compiles.filter(c => !c.reused));
  return inputs;
}

/** Lossless archive of executed bytes only. No GPU/build imports or current-source substitution. */
export async function packStagedSkyEvidence(costDirectory, affinityDirectory, output) {
  assert.ok([costDirectory, affinityDirectory, output].every(isAbsolute));
  const runs = {cost:await readRun(costDirectory), affinity:await readRun(affinityDirectory)};
  assert.equal(JSON.parse(runs.affinity.get('report.json')).mode, 'affinity');
  const priorRoot = join(dirname(output), sibling), priorRaw = await readFile(join(priorRoot, 'index.json'));
  const prior = JSON.parse(priorRaw), reusable = new Map();
  for (const run of Object.values(prior.runs)) for (const pin of Object.values(run.artifacts)) {
    assert.match(pin.sha256, /^[a-f0-9]{64}$/);assert.equal(pin.file, `blobs/${pin.sha256}.gz`);
    reusable.set(pin.sha256, pin);
  }
  await mkdir(output);await mkdir(join(output, 'blobs'));
  const blobs = new Map();
  async function archive(bytes) {
    assert.ok(bytes.length <= limit);
    const hash = sha(bytes);
    if (blobs.has(hash)) return blobs.get(hash);
    const old = reusable.get(hash);let pin;
    if (old) {
      const stored = await readFile(join(priorRoot, old.file));
      assert.equal(stored.length, old.storedBytes);assert.equal(sha(stored), old.storedSha256);
      assert.deepEqual(gunzipSync(stored, {maxOutputLength:limit}), bytes);assert.equal(old.bytes, bytes.length);
      pin = {...old, file:`../${sibling}/blobs/${hash}.gz`};
    } else {
      const stored = gzipSync(bytes, {level:9}), file = `blobs/${hash}.gz`;
      await writeFile(join(output, file), stored, {flag:'wx'});
      pin = {file, bytes:bytes.length, sha256:hash, storedBytes:stored.length, storedSha256:sha(stored)};
    }
    blobs.set(hash, pin);return pin;
  }
  const support = {'prior-primary-index.json':await archive(priorRaw)}, packedRuns = {};
  for (const [label, inputs] of Object.entries(runs)) {
    const artifacts = {};
    for (const [name, bytes] of inputs) artifacts[name] = await archive(bytes);
    packedRuns[label] = {artifacts,
      provenance:'Executed report-pinned source/raw bytes plus retained completion/progress and stdout/stderr. Empty logs do not independently authenticate process exit or wall time.',
      scope:label === 'cost'
        ? 'Sun75, 512x320, six alternating warmed pairs; timed producer radiance plus tiled consumer with geometry reused. Predates composer ownership/completion fixes, retained-input coherence guards and watchdog.'
        : 'Sun75/Sun15, two same-camera views in one 1024x320 target/encoder. Caller mutation and clearing, separate field tables, shared geometry, same submit promise and drained owners. No new performance measurement.'};
  }
  const all = [...blobs.values()], local = all.filter(p => p.file.startsWith('blobs/'));
  const index = {version:1, decision:'experimental-only',
    scope:'Archived completed D3D12 cost and distinct affinity workloads, not a new GPU run or current-source equivalence claim.',
    limits:['Experimental sampled 32m policy is not whole-domain certification.',
      'Accuracy is indirect-only composed RGBA16F output over authenticated zero-RGB base inputs against exact staged transport, not an independent monolithic oracle.',
      'Cost is warmed fixed-geometry GPU component timing, not cold geometry cost, ordinary browser FPS or a stability-qualified performance gate.',
      'Affinity is same-camera/same-encoder, not cross-encoder overlap, VR, native parity or default activation.',
      'Cost and affinity executed different host snapshots; neither is automatically equal to later repository source.'],
    support, runs:packedRuns, blobs:all.length, localBlobs:local.length, reusedBlobs:all.length-local.length,
    localStoredBytes:local.reduce((sum,p) => sum+p.storedBytes,0),
    referencedStoredBytes:all.reduce((sum,p) => sum+p.storedBytes,0)};
  await writeFile(join(output, 'index.json'), JSON.stringify(index, null, 2), {flag:'wx'});
  return {blobs:index.blobs, localBlobs:index.localBlobs, reusedBlobs:index.reusedBlobs,
    localStoredBytes:index.localStoredBytes,
    reportHashes:Object.fromEntries(Object.entries(packedRuns).map(([label,r]) => [label,r.artifacts['report.json'].sha256]))};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  console.log(await packStagedSkyEvidence(...process.argv.slice(2)));
