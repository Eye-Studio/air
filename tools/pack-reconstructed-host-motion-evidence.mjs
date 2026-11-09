import assert from 'node:assert/strict';
import { readFileSync, readdirSync, mkdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';
import { dirname, isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const limit = 32 * 1024 * 1024;
const siblings = ['indirect-primary-frame-20261109', 'reconstructed-indirect-20261109',
  'indirect-sample-budget-20261109', 'staged-sky-indirect-20261109'];
const names = ['baseline', 'lateral-look', 'advance-yaw'];
const sha = b => createHash('sha256').update(b).digest('hex');
const json = b => JSON.parse(b);
const safe = n => assert.match(n, /^[a-zA-Z0-9_.-]+$/);
const sub = (a, b) => a.map((v, i) => v - b[i]);
const add = (a, b) => a.map((v, i) => v + b[i]);
const scale = (a, s) => a.map(v => v * s);
const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const normalize = a => scale(a, 1 / Math.hypot(...a));
const close = (a, b, e = 2e-6) => assert.ok(Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= e, `${a} != ${b}`);
function get(files, name, size) {
  const b = files.get(name); assert.ok(Buffer.isBuffer(b), 'Missing ' + name);
  if (size !== undefined) assert.equal(b.length, size, name);
  return b;
}
function half(word) {
  const e = word >>> 10 & 31, m = word & 1023;
  assert.notEqual(e, 31, 'Nonfinite F16/poison');
  return (word & 32768 ? -1 : 1) * (e ? (1 + m / 1024) * 2 ** (e - 15) : m * 2 ** -24);
}
function word(frame, i) { return frame.readFloatLE(i * 4); }
function vector(frame, i) { return [0, 1, 2].map(j => word(frame, i + j)); }

function lifetime(s, closed) {
  assert.equal(s.ready, !closed); assert.equal(s.closed, closed);
  assert.equal(s.lost, false); assert.equal(s.failure, null);
  assert.equal(s.slots, closed ? 0 : 1);
  for (const k of ['busySlots', 'pendingEncoders', 'liveTickets']) assert.equal(s[k], 0);
  for (const child of ['inner', 'fallback']) {
    if (s[child]) { lifetime(s[child], closed); assert.deepEqual(s[child].errors, []); }
  }
}

function compilation(files, report) {
  const compiled = [], reused = [], stageLabels = report.stages.map(s => s.label);
  assert.equal(report.stages.length, 23); assert.equal(report.compiles.length, 23);
  for (const s of report.stages) assert.ok(Number.isFinite(s.ms) && s.ms >= 0);
  for (const c of report.compiles) {
    assert.ok(stageLabels.includes(c.stage));
    if (c.reused) {
      assert.ok(compiled.some(p => p.entryPoint === c.entryPoint)); reused.push(c.entryPoint); continue;
    }
    safe(c.id); assert.ok(Number.isFinite(c.ms) && c.ms >= 0);
    const request = json(get(files, c.id + '-request.json'));
    assert.equal(request.stage, c.stage); assert.equal(request.entryPoint, c.entryPoint);
    assert.ok(Array.isArray(request.bindGroups) && request.bindGroups.length >= 2);
    assert.ok(get(files, c.id + '.wgsl').toString().includes('fn ' + c.entryPoint + '('));
    assert.deepEqual(json(get(files, c.id + '-diagnostics.json')).filter(m => m.type === 'error'), []);
    compiled.push({ ...c, request });
  }
  assert.equal(compiled.length, 16); assert.equal(reused.length, 7);
  const byEntry = entry => compiled.find(c => c.entryPoint === entry);
  for (const e of ['traceMain', 'previewMain', 'outputMain', 'indirectZeroBaseMain', 'indirectReconstructMain']) assert.ok(byEntry(e));
  const reconstruction = byEntry('indirectReconstructMain').request.bindGroups;
  assert.equal(reconstruction[0].entries[0].buffer.minBindingSize, 512);
  assert.deepEqual(reconstruction[1].entries.filter(e => e.storageTexture).map(e => [e.binding, e.storageTexture.format, e.storageTexture.access]),
    [[0, 'rgba32float', 'read-only'], ...[1, 2, 3, 4].map(i => [i, 'rgba16float', 'read-only']), [5, 'rgba16float', 'write-only']]);
  assert.equal(reconstruction[1].entries[6].buffer.type, 'storage');
  const outputTextures = byEntry('outputMain').request.bindGroups.flatMap(g => g.entries).filter(e => e.storageTexture).length;
  assert.equal(outputTextures, 7);
  const sceneEntries = byEntry('traceMain').request.bindGroups[0].entries;
  for (const c of compiled.filter(c => /indirect-continuation-/.test(c.stage))) {
    for (const entry of c.request.bindGroups[0].entries) {
      const normalized = structuredClone(entry);
      if (normalized.buffer?.hasDynamicOffset === false) delete normalized.buffer.hasDynamicOffset;
      assert.deepEqual(normalized, sceneEntries.find(e => e.binding === entry.binding), 'DCE scene layout must preserve canonical binding types');
    }
  }
  const canonical = get(files, 'pro-canonical.wgsl').toString();
  assert.match(canonical, /fn pathIndirect\(/); assert.match(canonical, /fn secondaryBounceRadiance\(/);
  const host = get(files, 'source-tools__reconstructed-indirect-host-motion-gpu.mjs').toString();
  assert.match(host, /createWebGPUProRenderPipelines\(device/);
  assert.match(host, /progressiveCore:true/); assert.doesNotMatch(host, /requestCoreCompilation\(/);
  assert.match(host, /getDispatchPlan:\(\)=>\(\{passes:\['indirect'\]/);
  assert.match(host, /maxStorageTexturesPerShaderStage:8/);
  assert.match(host, /await pro\.prepareIndirectContinuation\(\{bodyRadius:metadata.radius,reconstruction:true/);
  assert.match(host, /captured=options/); assert.match(host, /captured\.canonical/);
  assert.match(host, /request\.code\+request\.entryPoint\+JSON\.stringify\(request\.bindGroups\)/);
  assert.match(host, /pipelineCache\.getCompute|pipelineCache,/);
  const pro = get(files, 'source-rhi__webgpu-pro-pipelines.js').toString();
  assert.match(pro, /compile: request => compilerAdmission\.enqueue/);
  assert.match(pro, /publishIndirectContinuation\(\)/);
  assert.match(get(files, 'source-env__browser__modules.mjs').toString(), /createReconstructed:createWebGPUReconstructedIndirect/);
  assert.doesNotMatch(get(files, 'source-rhi__webgpu-reconstructed-indirect.mjs').toString(), /childrenReady/);
  return { compiled: compiled.length, reused: reused.length, outputStorageTextures: outputTextures,
    reconstructionStorageTextures: 6, canonicalSha256: sha(get(files, 'pro-canonical.wgsl')) };
}

/** Offline checks only. Archived JavaScript and WGSL are never executed. */
export function verifyReconstructedHostMotionRun(files) {
  const r = json(get(files, 'report.json'));
  assert.equal(r.executionPassed, true); assert.deepEqual(r.errors, []);
  assert.match(r.scope, /actual target indirect branch selected in isolation/);
  assert.match(r.scope, /No full progressive core, actor, presentation, browser FPS, native or temporal-quality acceptance/);
  assert.ok(Object.keys(r.pins).length > 80);
  for (const [name, pin] of Object.entries(r.pins)) {
    safe(name); assert.notEqual(name, 'report.json');
    assert.equal(sha(get(files, name, pin.bytes)), pin.sha256, name);
  }
  assert.deepEqual([...files.keys()].filter(n => !Object.hasOwn(r.pins, n)).sort(), ['progress.json', 'report.json', 'stderr.log', 'stdout.log']);
  assert.equal(r.records.length, 3);
  const m = json(get(files, 'fixture.json')), width = 512, height = 320, pixels = width * height;
  assert.equal(m.width, width); assert.equal(m.height, height);
  const base = get(files, 'input-8.bin', pixels * 8), times = get(files, 'timestamps.bin', 18 * 8);
  const first = get(files, 'baseline-frame.bin', 512), results = [];
  const lateral = add(scale(m.basis.right, .6), scale(m.basis.up, .15));
  const toward = sub(m.target, m.camera), second = sub(toward, lateral);
  const offsets = [[0, 0, 0], lateral, add(lateral, scale(normalize(second), .7))];
  const angle = 8 * Math.PI / 180, remaining = sub(toward, offsets[2]);
  const third = add(add(scale(remaining, Math.cos(angle)), scale(cross(m.basis.up, remaining), Math.sin(angle))),
    scale(m.basis.up, dot(m.basis.up, remaining) * (1 - Math.cos(angle))));
  const directions = [toward, second, third];
  const mutable = new Set([4, 5, 6, 11, 59, 72, 73, 74, 76, 77, 78, 80, 81, 82, 123]);
  const hitHashes = new Set();
  for (const [index, name] of names.entries()) {
    const rec = r.records[index], frame = get(files, name + '-frame.bin', 512);
    assert.equal(rec.name, name); assert.equal(rec.serial, index + 1); assert.equal(rec.query, index * 6);
    assert.equal(word(frame, 123), index + 1); assert.equal(word(frame, 107), 0); assert.ok([-1, 1].includes(word(frame, 119)));
    assert.equal(word(frame, 0), width); assert.equal(word(frame, 1), height);
    for (let j = 0; j < 128; j++) {
      assert.ok(Number.isFinite(word(frame, j)));
      if (!mutable.has(j)) assert.equal(frame.readUInt32LE(j * 4), first.readUInt32LE(j * 4), `unchanged frame lane ${j}`);
    }
    const camera = add(m.camera, offsets[index]), forward = normalize(directions[index]);
    const right = index ? normalize(cross(m.basis.up, forward)) : m.basis.right;
    const up = index ? normalize(cross(forward, right)) : m.basis.up;
    for (const [lane, expected] of [[4, camera], [72, forward], [76, right], [80, up]]) {
      for (let k = 0; k < 3; k++) close(word(frame, lane + k), Math.fround(expected[k]), 1e-7);
    }
    close(word(frame, 11), Math.fround(Math.hypot(...directions[index])), 1e-7);
    for (const axis of [72, 76, 80]) close(Math.hypot(...vector(frame, axis)), 1);
    close(dot(vector(frame, 72), vector(frame, 76)), 0);
    close(dot(vector(frame, 72), vector(frame, 80)), 0); close(dot(vector(frame, 76), vector(frame, 80)), 0);
    const hit = get(files, name + '-hit0.bin', pixels * 16), exact = get(files, name + '-exact.bin', pixels * 8);
    const candidate = get(files, name + '-candidate.bin', pixels * 8), sparse = get(files, name + '-sparse.bin', pixels * 8);
    const coverage = get(files, name + '-coverage.bin', pixels * 4);
    const hitHash = sha(hit); assert.ok(!hitHashes.has(hitHash), 'Every primary image must differ'); hitHashes.add(hitHash);
    const counts = [0, 0, 0, 0]; let sampled = 0, filled = 0, far = 0, energy = 0;
    for (let i = 0; i < pixels; i++) {
      const code = coverage.readUInt32LE(i * 4), at = i * 8;
      assert.ok(code <= 3); counts[code]++;
      for (let c = 0; c < 4; c++) {
        assert.ok(Number.isFinite(hit.readFloatLE(i * 16 + c * 4)), 'Fresh hit poison');
        const a = half(exact.readUInt16LE(at + c * 2)), b = half(candidate.readUInt16LE(at + c * 2));
        assert.ok(a >= 0 && b >= 0); if (c < 3) energy += a;
      }
      assert.equal(candidate.readUInt16LE(at + 6), exact.readUInt16LE(at + 6));
      assert.equal(candidate.readUInt16LE(at + 6), base.readUInt16LE(at + 6));
      const slice = b => b.subarray(at, at + 8);
      if (i % width % 2 === 0 && Math.floor(i / width) % 2 === 0) {
        assert.deepEqual(slice(sparse), slice(exact), 'Sparse sample must be exact');
        assert.deepEqual(slice(candidate), slice(exact), 'Sampled final pixel must remain exact');
        assert.notEqual(code, 2, 'Sampled pixel cannot claim interpolation'); sampled++;
      } else assert.notEqual(code, 1, 'Only sampled pixels can claim exact sample coverage');
      if (code === 0) { assert.deepEqual(slice(candidate), slice(exact), 'Exact hole fill'); filled++; }
      if (hit.readFloatLE(i * 16 + 12) >= 80) {
        assert.equal(code, 3); assert.deepEqual(slice(candidate), slice(exact), '80m bypass'); far++;
      }
    }
    assert.ok(Number.isFinite(energy) && energy > 0); assert.equal(sampled, 40960); assert.ok(counts[2] > 1000);
    assert.deepEqual(rec.counts, counts); assert.equal(rec.sampled, sampled); assert.equal(rec.filled, filled);
    const timing = {};
    for (const [offset, key] of [[0, 'primaryMs'], [2, 'exactMs'], [4, 'reconstructedMs']]) {
      const begin = times.readBigUInt64LE((index * 6 + offset) * 8), end = times.readBigUInt64LE((index * 6 + offset + 1) * 8);
      assert.ok(end > begin); const ms = Number(end - begin) / 1e6;
      assert.ok(Number.isFinite(ms) && ms > 0); assert.equal(rec[key], ms); timing[key] = ms;
    }
    results.push({ name, counts, sampled, filled, far, ...timing, firstCold: index === 0 });
  }
  assert.deepEqual(results.map(r => r.filled), [84, 147, 83]);
  assert.ok(results[0].far > 0 && results[2].far > 0);
  lifetime(r.before, false); lifetime(r.after, true);
  assert.equal(r.before.prepared, true); assert.equal(r.after.prepared, false);
  assert.equal(r.before.technique, 'reconstructed'); assert.equal(r.after.technique, 'reconstructed');
  return { records: results, compilation: compilation(files, r), ownersDrained: true, reportSha256: sha(get(files, 'report.json')) };
}

export function verifyReconstructedHostMotionFailure(files) {
  assert.equal(files.has('report.json'), false);
  const d = json(get(files, 'failed-validation.json'));
  assert.match(d.message, /storage textures \(7\).*limit \(6\)/);
  assert.match(d.message, /maxStorageTexturesPerShaderStage of 8/); assert.deepEqual(d.errors, []);
  assert.match(get(files, 'stderr.log').toString(), /GPUPipelineError/);
  assert.match(get(files, 'source-tools__reconstructed-indirect-host-motion-gpu.mjs').toString(), /maxStorageTexturesPerShaderStage:6/);
  const request = json(get(files, 'compile-002-request.json'));
  assert.equal(request.entryPoint, 'outputMain');
  assert.equal(request.bindGroups.flatMap(g => g.entries).filter(e => e.storageTexture).length, 7);
  return { executionPassed: false, classification: 'Device limit 6 rejects existing Pro output layout with 7 storage textures; adapter advertises 8. No successful motion execution.' };
}

function validPin(pin) {
  assert.match(pin.sha256, /^[a-f0-9]{64}$/); assert.match(pin.storedSha256, /^[a-f0-9]{64}$/);
  assert.ok(pin.file === `blobs/${pin.sha256}.gz` || siblings.some(s => pin.file === `../${s}/blobs/${pin.sha256}.gz`));
}
export function authenticateReconstructedHostMotionBlob(pin, stored) {
  validPin(pin);
  assert.ok(Number.isSafeInteger(pin.bytes) && pin.bytes >= 0 && pin.bytes <= limit);
  assert.ok(Number.isSafeInteger(pin.storedBytes) && pin.storedBytes > 0 && pin.storedBytes <= limit);
  assert.equal(stored.length, pin.storedBytes); assert.equal(sha(stored), pin.storedSha256);
  const raw = gunzipSync(stored, { maxOutputLength: limit });
  assert.equal(raw.length, pin.bytes); assert.equal(sha(raw), pin.sha256); return raw;
}
function readRun(root) {
  const files = new Map(readdirSync(root).map(n => { safe(n); return [n, readFileSync(join(root, n))]; }));
  for (const n of ['stdout.log', 'stderr.log']) files.set(n, readFileSync(join(dirname(root), n)));
  return files;
}
export function readReconstructedHostMotionEvidence(root) {
  const index = json(readFileSync(join(root, 'index.json'))), cache = new Map(); assert.equal(index.version, 1);
  const read = pin => {
    validPin(pin);
    if (!cache.has(pin.sha256)) cache.set(pin.sha256, { pin, raw: authenticateReconstructedHostMotionBlob(pin, readFileSync(join(root, pin.file))) });
    const found = cache.get(pin.sha256); assert.deepEqual(found.pin, pin); return found.raw;
  };
  const load = artifacts => new Map(Object.entries(artifacts).map(([n, p]) => { safe(n); return [n, read(p)]; }));
  const run = load(index.run.artifacts), failure = load(index.failure.artifacts);
  for (const p of Object.values(index.support)) read(p);
  return { index, run, failure, pins: [...cache.values()].map(v => v.pin) };
}
function collectPins(value, result = []) {
  if (!value || typeof value !== 'object') return result;
  if (typeof value.file === 'string' && typeof value.sha256 === 'string') result.push(value);
  else for (const v of Object.values(value)) collectPins(v, result);
  return result;
}

/** Lossless packing of original reports/pins. Does not regenerate any source. */
export function packReconstructedHostMotionEvidence({ success, failure }, output) {
  assert.ok([success, failure, output].every(isAbsolute));
  const run = readRun(success), failed = readRun(failure);
  const verified = verifyReconstructedHostMotionRun(run), failedVerified = verifyReconstructedHostMotionFailure(failed);
  const reusable = new Map(), support = {};
  for (const sibling of siblings) {
    const root = join(dirname(output), sibling), bytes = readFileSync(join(root, 'index.json'));
    support[sibling] = bytes;
    for (const pin of collectPins(json(bytes))) if (pin.file === `blobs/${pin.sha256}.gz` && !reusable.has(pin.sha256))
      reusable.set(pin.sha256, { pin, root, sibling });
  }
  mkdirSync(output); mkdirSync(join(output, 'blobs')); const blobs = new Map();
  const archive = bytes => {
    assert.ok(bytes.length <= limit); const hash = sha(bytes);
    if (blobs.has(hash)) return blobs.get(hash);
    const old = reusable.get(hash); let pin;
    if (old) {
      assert.deepEqual(authenticateReconstructedHostMotionBlob(old.pin, readFileSync(join(old.root, old.pin.file))), bytes);
      pin = { ...old.pin, file: `../${old.sibling}/blobs/${hash}.gz` };
    } else {
      const stored = gzipSync(bytes, { level: 9 }), file = `blobs/${hash}.gz`;
      writeFileSync(join(output, file), stored, { flag: 'wx' });
      pin = { file, bytes: bytes.length, sha256: hash, storedBytes: stored.length, storedSha256: sha(stored) };
    }
    blobs.set(hash, pin); return pin;
  };
  // Empty terminal logs still have evidentiary value and valid empty gzip blobs.
  const packed = files => Object.fromEntries([...files].map(([n, b]) => [n, archive(b)]));
  const index = { version: 1, decision: 'isolated host-motion execution only; no visual-quality or FPS acceptance',
    scope: 'Actual Pro central compiler/bank, but getDispatchPlan is overridden to indirect-only. Progressive core remains unprepared; not full browser/game pipeline, actor, native, presentation or temporal quality.',
    timingPolicy: 'All three sequential records and all 18 raw timestamp words retained. FIRST COLD record is not trimmed. No medians, stability or FPS claims.',
    sourceDelta: 'GPU2 owner snapshot predates coordinator childrenReady status/encode error-path fix. That later child-fence failure change has CPU-only qualification; no repinning, re-execution or new GPU claim.',
    terminalClaims: 'Exit 0 / 33.846311s (GPU2) and exit 1 / 15.616s (GPU1) supplied by coordinator; not independently authenticated by these GPU artifact files.',
    support: Object.fromEntries(Object.entries(support).map(([n, b]) => [n, archive(b)])),
    run: { artifacts: packed(run), verified }, failure: { artifacts: packed(failed), verified: failedVerified } };
  const all = [...blobs.values()], local = all.filter(p => p.file.startsWith('blobs/'));
  Object.assign(index, { blobs: all.length, localBlobs: local.length, reusedBlobs: all.length - local.length,
    localStoredBytes: local.reduce((s, p) => s + p.storedBytes, 0) });
  writeFileSync(join(output, 'index.json'), JSON.stringify(index, null, 2), { flag: 'wx' });
  return { ...verified, blobs: index.blobs, localBlobs: index.localBlobs, reusedBlobs: index.reusedBlobs, localStoredBytes: index.localStoredBytes };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [success, failure, output] = process.argv.slice(2);
  console.log(JSON.stringify(packReconstructedHostMotionEvidence({ success, failure }, output), null, 2));
}
