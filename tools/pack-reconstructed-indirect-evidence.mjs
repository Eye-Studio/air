import assert from 'node:assert/strict';
import { readFileSync, readdirSync, mkdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';
import { dirname, isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const limit = 32 * 1024 * 1024;
const labels = ['prefallback', 'fallback', 'final'];
const siblings = ['indirect-primary-frame-20261109', 'staged-sky-indirect-20261109', 'indirect-sample-budget-20261109'];
const sha = b => createHash('sha256').update(b).digest('hex');
const json = b => JSON.parse(b);
const safeName = name => assert.match(name, /^[a-zA-Z0-9_.-]+$/);
function half(word) {
  const e = word >>> 10 & 31, m = word & 1023;
  assert.notEqual(e, 31, 'Nonfinite half/poison output');
  return (word & 32768 ? -1 : 1) * (e ? (1 + m / 1024) * 2 ** (e - 15) : m * 2 ** -24);
}
function artifact(files, name, size) {
  const b = files.get(name); assert.ok(Buffer.isBuffer(b), 'Missing artifact: ' + name);
  if (size !== undefined) assert.equal(b.length, size, name);
  return b;
}
function pins(files, report) {
  assert.ok(report.pins && Object.keys(report.pins).length > 50);
  for (const [name, pin] of Object.entries(report.pins)) {
    safeName(name); assert.notEqual(name, 'report.json');
    const bytes = artifact(files, name, pin.bytes);
    assert.ok(bytes.length <= limit); assert.equal(sha(bytes), pin.sha256, name);
  }
  const extra = [...files.keys()].filter(n => !Object.hasOwn(report.pins, n)).sort();
  assert.deepEqual(extra, ['progress.json', 'report.json', 'stderr.log', 'stdout.log']);
}

function controls(files, final) {
  const modes = ['plane', 'thin-depth', 'poison', ...(final ? ['distance-limit'] : [])], results = [];
  const frame = artifact(files, 'control-frame.bin', 512);
  assert.equal(frame.readFloatLE(0), 8); assert.equal(frame.readFloatLE(4), 8);
  assert.equal(frame.readFloatLE(119 * 4), -1);
  for (const mode of modes) {
    const input = Array.from({ length: 5 }, (_, i) => artifact(files, `control-${mode}-input-${i}.bin`, i === 0 ? 1024 : 512));
    const output = artifact(files, `control-${mode}-output.bin`, 512), coverage = artifact(files, `control-${mode}-coverage.bin`, 256);
    let holes = 0, maxError = 0;
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
      const i = y * 8 + x, even = x % 2 === 0 && y % 2 === 0;
      const missing = mode === 'poison' || (mode === 'thin-depth' && x === 3), bypass = mode === 'distance-limit';
      assert.equal(coverage.readUInt32LE(i * 4), bypass ? 3 : missing ? 0 : even ? 1 : 2);
      if (missing) holes++;
      const scale = Math.tan(Math.PI / 6), length = Math.hypot((x + 0.5 - 4) / 8 * scale, (y + 0.5 - 4) / 8 * scale, 1);
      const plane = bypass ? 100 : mode === 'thin-depth' && x === 3 ? 3 : 5;
      assert.ok(Math.abs(input[0].readFloatLE(i * 16 + 12) - plane * length) < 1e-5);
      assert.equal(input[0].readFloatLE(i * 16 + 8), -1);
      if (bypass) assert.ok(input[0].readFloatLE(i * 16 + 12) >= 80);
      for (let c = 0; c < 4; c++) {
        const at = i * 8 + c * 2, actual = half(output.readUInt16LE(at)), base = half(input[4].readUInt16LE(at));
        assert.equal(input[1].readUInt16LE(at), (even ? [0x3400, 0x3800, 0x3a00, 0] : [0x3800, 0x3400, 0x3c00, 0])[c]);
        assert.equal(input[2].readUInt16LE(at), [0x3c00, 0, 0, 0xbc00][c]);
        assert.equal(input[4].readUInt16LE(at), [0x3000, 0x3400, 0x3800, 0x4740][c]);
        const sourceWord = input[3].readUInt16LE(at);
        if (!even || mode === 'poison') assert.equal(sourceWord, 0x7e00, 'Sparse poison control drift');
        else assert.equal(sourceWord, [0x3800, 0x3c00, 0x3e00, 0x4740][c]);
        const expected = c === 3 || missing || bypass ? base : base + 2 * half(input[1].readUInt16LE(at));
        const error = Math.abs(actual - expected); assert.ok(error <= 0.002, 'Control energy/depth/distance failure');
        if (c === 3) assert.equal(output.readUInt16LE(at), input[4].readUInt16LE(at), 'Control alpha bits');
        maxError = Math.max(maxError, error);
      }
    }
    results.push({ mode, holes, maxError });
  }
  return results;
}

/** CPU-only reconstruction of a retained run, without executing archived JS. */
export function verifyReconstructedIndirectRun(label, files, prior) {
  assert.ok(labels.includes(label)); const r = json(artifact(files, 'report.json')); pins(files, r);
  assert.equal(r.executionPassed, true); assert.equal(r.qualityAccepted, false); assert.deepEqual(r.errors, []);
  assert.equal(r.width, 512); assert.equal(r.height, 320); assert.equal(r.samples, 6);
  const pixels = r.width * r.height, bytes = pixels * 8;
  const base = artifact(files, 'input-8.bin', bytes), material = artifact(files, 'input-2.bin', bytes);
  const exact = artifact(files, 'exact--1.bin', bytes), output = artifact(files, 'reconstructed--1.bin', bytes);
  const sparse = artifact(files, 'sparse.bin', bytes), coverage = artifact(files, 'coverage.bin', pixels * 4);
  for (let i = 0; i < pixels; i++) {
    for (let c = 0; c < 3; c++) assert.equal(base.readUInt16LE(i * 8 + c * 2), 0, 'Expected zero RGB base');
    assert.equal(base.readUInt16LE(i * 8 + 6), 0x4740);
  }
  for (const [role, first] of [['exact', exact], ['reconstructed', output]]) {
    for (let i = 0; i < pixels * 4; i++) {
      const v = half(first.readUInt16LE(i * 2)); assert.ok(v >= 0);
      if (i % 4 === 3) assert.equal(first.readUInt16LE(i * 2), base.readUInt16LE(i * 2), 'Alpha bit drift');
    }
    for (let pair = 0; pair < 6; pair++) assert.deepEqual(artifact(files, `${role}-${pair}.bin`, bytes), first);
  }
  if (label !== 'prefallback') {
    assert.ok(prior); assert.deepEqual(artifact(files, 'prior-reconstructed.bin', bytes), artifact(prior, 'reconstructed--1.bin', bytes));
    assert.deepEqual(artifact(files, 'prior-coverage.bin', pixels * 4), artifact(prior, 'coverage.bin', pixels * 4));
    if (label !== 'final') assert.deepEqual(coverage, artifact(prior, 'coverage.bin', pixels * 4));
    assert.deepEqual(exact, artifact(prior, 'exact--1.bin', bytes));
    for (const [name, value] of prior) if (/^(input-|scene-)/.test(name) || ['frame.bin', 'fixture.json', 'material.bin'].includes(name))
      assert.deepEqual(artifact(files, name), value, 'Physical input drift: ' + name);
  }
  const counts = [0, 0, 0, 0], groups = Object.fromEntries(['all', 'floor', 'house', 'other']
    .map(k => [k, { pixels: 0, energy: 0, candidateEnergy: 0, difference: 0 }]));
  const hit0 = artifact(files, 'input-0.bin', pixels * 16);
  const priorCoverage = prior?.get('coverage.bin');
  let sampled = 0, exactFallback = 0, preserved = 0, distanceBypass = 0, stableDomain = 0, boundary = 0, changedCoverage = 0;
  for (let y = 0; y < r.height; y++) for (let x = 0; x < r.width; x++) {
    const i = y * r.width + x, at = i * 8, code = coverage.readUInt32LE(i * 4);
    assert.ok(code <= 3); counts[code]++;
    const slice = b => b.subarray(at, at + 8);
    if (x % 2 === 0 && y % 2 === 0) { assert.deepEqual(slice(sparse), slice(exact)); sampled++; }
    let stable = true;
    if (label === 'final') {
      const t = hit0.readFloatLE(i * 16 + 12); assert.ok(Number.isFinite(t));
      stable = t < 80;
      for (let sy = -1; sy <= 1; sy++) for (let sx = -1; sx <= 1; sx++) {
        const xx = 2 * (Math.floor(x / 2) + sx), yy = 2 * (Math.floor(y / 2) + sy);
        if (xx >= 0 && xx < r.width && yy >= 0 && yy < r.height)
          stable &&= hit0.readFloatLE((yy * r.width + xx) * 16 + 12) < 80;
      }
      if (t >= 80) { assert.equal(code, 3); assert.deepEqual(slice(output), slice(base)); distanceBypass++; }
      if (stable) { stableDomain++; assert.equal(code, priorCoverage.readUInt32LE(i * 4), 'Stable-domain mask drift'); }
      else boundary++;
      if (code !== priorCoverage.readUInt32LE(i * 4)) changedCoverage++;
    }
    if (label !== 'prefallback') {
      if (code === 0) { assert.deepEqual(slice(output), slice(exact), 'Hole was not exact-filled'); exactFallback++; }
      else if (label !== 'final' || stable) { assert.deepEqual(slice(output), slice(prior.get('reconstructed--1.bin')), 'Changed prior reconstruction'); preserved++; }
    } else if (code === 0) assert.deepEqual(slice(output), slice(base), 'Missing GI must be explicit base');
    const flags = half(material.readUInt16LE(at + 4)), id = half(material.readUInt16LE(at + 6));
    const kind = (flags & 1) ? 'floor' : flags === 0 && id < 0 ? 'house' : 'other';
    for (const key of ['all', kind]) {
      groups[key].pixels++;
      for (let c = 0; c < 3; c++) {
        const a = half(exact.readUInt16LE(at + c * 2)), b = half(output.readUInt16LE(at + c * 2));
        groups[key].energy += a; groups[key].candidateEnergy += b; groups[key].difference += Math.abs(a - b);
      }
    }
  }
  if (label !== 'final') assert.deepEqual(counts, [84, 40960, 122796, 0]);
  else {
    assert.equal(distanceBypass, 128); assert.equal(stableDomain, 163408); assert.equal(boundary, 432);
    assert.deepEqual(counts, [84, 40928, 122700, 128]); assert.ok(changedCoverage > 0);
    assert.equal(r.priorStablePixels, stableDomain); assert.equal(r.rangeBoundaryPixels, boundary); assert.equal(r.rangeBypassPixels, distanceBypass);
  }
  assert.equal(sampled, 40960);
  for (const g of Object.values(groups)) {
    assert.ok(g.pixels > 0 && g.energy > 0);
    g.relativeL1 = g.difference / Math.max(g.energy, 1e-6);
    g.relativeEnergy = Math.abs(g.candidateEnergy - g.energy) / Math.max(g.energy, 1e-6);
  }
  assert.deepEqual(r.counts, counts); assert.deepEqual(r.groups, groups);
  const timestamps = artifact(files, 'timestamps.bin', 192), values = { exact: [], reconstructed: [] };
  assert.equal(r.records.length, 12); const pairs = new Set();
  for (const [i, rec] of r.records.entries()) {
    assert.equal(rec.query, i * 2); assert.ok(Object.hasOwn(values, rec.role));
    assert.equal(rec.pair, Math.floor(i / 2));
    const roles = rec.pair % 2 ? ['reconstructed', 'exact'] : ['exact', 'reconstructed'];
    assert.equal(rec.role, roles[i % 2]); pairs.add(rec.role + rec.pair);
    const a = timestamps.readBigUInt64LE(i * 16), b = timestamps.readBigUInt64LE(i * 16 + 8); assert.ok(b > a);
    const ms = Number(b - a) / 1e6; assert.ok(Number.isFinite(ms) && ms > 0); assert.equal(rec.gpuMs, ms);
    values[rec.role].push(ms);
  }
  assert.equal(pairs.size, 12);
  const timing = Object.fromEntries(Object.entries(values).map(([k, v]) => {
    assert.equal(v.length, 6); v.sort((a, b) => a - b); return [k, (v[2] + v[3]) / 2];
  })); assert.deepEqual(r.timing, timing);
  const control = controls(files, label === 'final'); assert.deepEqual(r.controls, control);
  for (const c of r.compiles) {
    safeName(c.label); const request = json(artifact(files, c.label + '-request.json'));
    const source = artifact(files, c.label + '.wgsl').toString(); assert.ok(source.includes('fn ' + request.entryPoint + '('));
    if (!c.reused) {
      assert.ok(Number.isFinite(c.ms) && c.ms >= 0);
      assert.deepEqual(json(artifact(files, c.label + '-diagnostics.json')).filter(m => m.type === 'error'), []);
    }
  }
  const emitted = artifact(files, 'reconstructed-indirect-reconstruction.wgsl').toString();
  const factory = artifact(files, 'source-shaders__webgpu__indirect-reconstruction.mjs').toString();
  assert.equal(emitted, factory.slice(factory.indexOf('return /* wgsl */ `') + 'return /* wgsl */ `'.length, factory.lastIndexOf('`;')));
  assert.doesNotMatch(emitted, /\btarget\b/);
  assert.equal(emitted.includes('a.w >= 80.0'), label === 'final');
  for (const s of Object.values(r.statuses)) {
    assert.equal(s.closed, true); assert.equal(s.ready, false);
    for (const k of ['slots', 'busySlots', 'pendingEncoders', 'liveTickets']) assert.equal(s[k], 0);
  }
  return { timing, counts, sampled, exactFallback, preserved, distanceBypass, stableDomain, boundary, changedCoverage,
    groups, controls: control, reportSha256: sha(files.get('report.json')) };
}

export function verifyReconstructedIndirectFailure(files, prefallback) {
  assert.equal(files.has('report.json'), false, 'Failed compile cannot be a successful report');
  const diagnostic = json(artifact(files, 'failed-validation.json'));
  assert.match(diagnostic.message, /target.*reserved keyword/); assert.deepEqual(diagnostic.errors, []);
  const code = artifact(files, 'reconstructed-indirect-reconstruction.wgsl').toString();
  assert.match(code, /let target = surface\(p\);/);
  assert.equal(code.replaceAll(/\btarget\b/g, 'receiver'), prefallback.get('reconstructed-indirect-reconstruction.wgsl').toString());
  return { executionPassed: false, classification: 'WGSL parse failure; no rendered result', reservedKeyword: 'target' };
}

export function verifyReconstructedIndirectPriorFailure(files) {
  assert.equal(files.has('report.json'), false);
  const stderr = artifact(files, 'stderr.log').toString();
  assert.match(stderr, /AssertionError/); assert.match(stderr, /deepStrictEqual/);
  const source = artifact(files, 'source-tools__reconstructed-indirect-gpu.mjs').toString();
  assert.match(source, /assert\.deepEqual\(previousCoverage,firstCoverage\)/);
  assert.match(artifact(files, 'reconstructed-indirect-reconstruction.wgsl').toString(), /a\.w >= 80\.0/);
  return { executionPassed: false, classification: 'Post-dispatch obsolete whole-prior-coverage equality failed; no successful report' };
}

function readRun(directory, failed = false) {
  const names = readdirSync(directory); const files = new Map(names.map(name => { safeName(name); return [name, readFileSync(join(directory, name))]; }));
  assert.equal(files.has('report.json'), !failed);
  for (const name of ['stdout.log', 'stderr.log']) files.set(name, readFileSync(join(dirname(directory), name)));
  return files;
}

function validPath(pin) {
  assert.match(pin.sha256, /^[a-f0-9]{64}$/);
  assert.ok(pin.file === `blobs/${pin.sha256}.gz` || siblings.some(s => pin.file === `../${s}/blobs/${pin.sha256}.gz`));
}
export function authenticateReconstructedIndirectBlob(pin, stored) {
  validPath(pin); assert.ok(Number.isSafeInteger(pin.bytes) && pin.bytes >= 0 && pin.bytes <= limit);
  assert.ok(Number.isSafeInteger(pin.storedBytes) && pin.storedBytes > 0 && pin.storedBytes <= limit);
  assert.equal(stored.length, pin.storedBytes); assert.equal(sha(stored), pin.storedSha256);
  const raw = gunzipSync(stored, { maxOutputLength: limit });
  assert.equal(raw.length, pin.bytes); assert.equal(sha(raw), pin.sha256); return raw;
}
export function readReconstructedIndirectEvidence(root) {
  const index = json(readFileSync(join(root, 'index.json'))), cache = new Map();
  assert.equal(index.version, 1); assert.deepEqual(Object.keys(index.runs), labels);
  const read = pin => {
    validPath(pin);
    if (!cache.has(pin.sha256)) cache.set(pin.sha256, { pin, bytes: authenticateReconstructedIndirectBlob(pin, readFileSync(join(root, pin.file))) });
    const found = cache.get(pin.sha256); assert.deepEqual(found.pin, pin); return found.bytes;
  };
  const load = artifacts => new Map(Object.entries(artifacts).map(([name, pin]) => { safeName(name); return [name, read(pin)]; }));
  const runs = Object.fromEntries(labels.map(label => [label, load(index.runs[label].artifacts)]));
  const failure = load(index.failure.artifacts), priorFailure = load(index.priorFailure.artifacts);
  for (const pin of Object.values(index.support)) read(pin);
  return { index, runs, failure, priorFailure, pins: [...cache.values()].map(v => v.pin) };
}

/** Lossless offline packaging. Never regenerate shaders or repin a report. */
export function packReconstructedIndirectEvidence(inputs, output) {
  assert.deepEqual(Object.keys(inputs), ['failure', 'priorFailure', ...labels]); assert.ok([output, ...Object.values(inputs)].every(isAbsolute));
  const runs = Object.fromEntries(labels.map(label => [label, readRun(inputs[label])])), failure = readRun(inputs.failure, true);
  const priorFailure = readRun(inputs.priorFailure, true), priorFailed = verifyReconstructedIndirectPriorFailure(priorFailure);
  const verified = Object.fromEntries(labels.map(label => [label, verifyReconstructedIndirectRun(label, runs[label], runs.prefallback)]));
  const failed = verifyReconstructedIndirectFailure(failure, runs.prefallback), reusable = new Map(), prior = {};
  for (const sibling of siblings) {
    const root = join(dirname(output), sibling), bytes = readFileSync(join(root, 'index.json')); prior[sibling] = bytes;
    const index = json(bytes);
    for (const pin of [...Object.values(index.support ?? {}), ...Object.values(index.runs).flatMap(r => Object.values(r.artifacts))])
      if (pin.file === `blobs/${pin.sha256}.gz` && !reusable.has(pin.sha256)) reusable.set(pin.sha256, { root, sibling, pin });
  }
  mkdirSync(output); mkdirSync(join(output, 'blobs')); const blobs = new Map();
  const archive = bytes => {
    assert.ok(bytes.length <= limit); const hash = sha(bytes); if (blobs.has(hash)) return blobs.get(hash);
    const old = reusable.get(hash); let pin;
    if (old) {
      assert.deepEqual(authenticateReconstructedIndirectBlob(old.pin, readFileSync(join(old.root, old.pin.file))), bytes);
      pin = { ...old.pin, file: `../${old.sibling}/blobs/${hash}.gz` };
    } else {
      const stored = gzipSync(bytes, { level: 9 }), file = `blobs/${hash}.gz`;
      writeFileSync(join(output, file), stored, { flag: 'wx' });
      pin = { file, bytes: bytes.length, sha256: hash, storedBytes: stored.length, storedSha256: sha(stored) };
    }
    blobs.set(hash, pin); return pin;
  };
  const packed = files => Object.fromEntries([...files].map(([name, bytes]) => [name, archive(bytes)]));
  const index = { version: 1, decision: 'opt-in-only; quality not accepted', acceptedExecutedCandidate: 'final',
    scope: 'Three retained D3D12 fixed 512x320 runs and a separate failed-parse appendix. Offline verification, no new GPU execution.',
    limits: ['Six warmed rounds per role; not ordinary browser FPS, cold start, temporal quality, moving-camera or native acceptance.',
      'Pre-fallback and first fallback sources lack the 80m eligibility guard; they are historical results, not the final implementation.',
      'Final run includes the full-resolution CPU preflight and 80m shader guard; preceding runs are not retroactively reexecuted.',
      'Coverage zero remains provenance of an exact-filled hole, not interpolation; spatial L1 noise is not hidden by mean-energy agreement.',
      'Failed run has no report pin map; appendix hashes authenticate retained files, not successful execution or terminal exit/wall-time claims.'],
    support: Object.fromEntries(Object.entries(prior).map(([s, b]) => ['prior-' + s + '-index.json', archive(b)])),
    runs: Object.fromEntries(labels.map(label => [label, { artifacts: packed(runs[label]), verified: verified[label],
      sourceGenerations: Object.fromEntries([...runs[label]].filter(([n]) => n.startsWith('source-')).map(([n, b]) => [n, sha(b)])) }])),
    failure: { artifacts: packed(failure), verified: failed }, priorFailure: { artifacts: packed(priorFailure), verified: priorFailed } };
  const all = [...blobs.values()], local = all.filter(p => p.file.startsWith('blobs/'));
  Object.assign(index, { blobs: all.length, localBlobs: local.length, reusedBlobs: all.length - local.length,
    localStoredBytes: local.reduce((n, p) => n + p.storedBytes, 0), referencedStoredBytes: all.reduce((n, p) => n + p.storedBytes, 0) });
  writeFileSync(join(output, 'index.json'), JSON.stringify(index, null, 2), { flag: 'wx' });
  return { verified, failure: failed, blobs: index.blobs, localBlobs: index.localBlobs, reusedBlobs: index.reusedBlobs, localStoredBytes: index.localStoredBytes };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [failure, priorFailure, prefallback, fallback, final, output] = process.argv.slice(2);
  console.log(JSON.stringify(packReconstructedIndirectEvidence({ failure, priorFailure, prefallback, fallback, final }, output), null, 2));
}
