import assert from 'node:assert/strict';
import {readFileSync, readdirSync, mkdirSync, writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {gzipSync, gunzipSync} from 'node:zlib';
import {dirname, isAbsolute, join} from 'node:path';
import {pathToFileURL} from 'node:url';

const limit = 32 * 1024 * 1024;
const labels = ['original', 'compact', 'coherent', 'overhead'];
const siblings = ['indirect-primary-frame-20261109', 'staged-sky-indirect-20261109'];
const stages = ['classify', 'traceLane', 'hitGather', 'hitRoot', 'hitResolve', 'viewGather', 'volumeGather', 'resolve'];
const sha = b => createHash('sha256').update(b).digest('hex');
const json = b => JSON.parse(b);
const finite = n => assert.ok(typeof n === 'number' && Number.isFinite(n) && n >= 0);

function half(word) {
  const e = word >>> 10 & 31, m = word & 1023;
  assert.notEqual(e, 31, 'Nonfinite/poison output');
  return (word & 32768 ? -1 : 1) * (e ? (1 + m / 1024) * 2 ** (e - 15) : m * 2 ** -24);
}

// Independent integer selection reference; no renderer/GPU imports or execution
// of archived JS. Pixel conversion is qualified only for this even, mono fixture.
function mix(x) {
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b) >>> 0;
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35) >>> 0;
  return (x ^ (x >>> 16)) >>> 0;
}
function selected(x, y, tick) {
  return mix(mix((x ^ 0xa511e9b3) >>> 0) ^ mix((y ^ 0x63d83595) >>> 0)
    ^ mix((tick ^ 0xb5297a4d) >>> 0)) & 3;
}

function authenticatePins(files, report) {
  assert.ok(report.pins && typeof report.pins === 'object');
  for (const [name, pin] of Object.entries(report.pins)) {
    assert.match(name, /^[a-zA-Z0-9_.-]+$/);
    assert.notEqual(name, 'report.json');
    assert.ok(Number.isSafeInteger(pin.bytes) && pin.bytes > 0 && pin.bytes <= limit);
    assert.match(pin.sha256, /^[a-f0-9]{64}$/);
    const bytes = files.get(name);assert.ok(bytes, 'Missing pinned artifact: ' + name);
    assert.equal(bytes.length, pin.bytes, name);assert.equal(sha(bytes), pin.sha256, name);
  }
  assert.deepEqual([...files.keys()].sort(), [...Object.keys(report.pins), 'report.json', 'progress.json', 'stdout.log', 'stderr.log'].sort());
}

function verifyCompiles(files, report, roles) {
  assert.deepEqual(report.compiles.map(c => c.label), roles.flatMap(role => stages.map(s => role + '-indirect-continuation-' + s)));
  const seen = new Set();
  for (const c of report.compiles) {
    const request = json(files.get(c.label + '-request.json')), code = files.get(c.label + '.wgsl').toString();
    assert.ok(code.includes('fn ' + request.entryPoint + '('));assert.ok(Array.isArray(request.bindGroups));
    const key = code + request.entryPoint + JSON.stringify(request.bindGroups);
    assert.equal(c.reused, seen.has(key), c.label);if (!c.reused) finite(c.ms);seen.add(key);
  }
  for (const role of roles.slice(1)) {
    for (const s of stages) {
      const a = role + '-indirect-continuation-' + s, b = 'four-indirect-continuation-' + s;
      assert.deepEqual(files.get(a + '-request.json'), files.get(b + '-request.json'));
      if (s === 'hitRoot') assert.deepEqual(files.get(a + '.wgsl'), files.get(b + '.wgsl'));
    }
  }
}

/** Reconstruct acceptance from raw bytes, never from report booleans alone. */
export function verifyIndirectSampleRun(label, files) {
  assert.ok(labels.includes(label));const r = json(files.get('report.json'));
  authenticatePins(files, r);
  assert.equal(r.executionPassed, true);assert.deepEqual(r.errors, []);
  assert.equal(r.width, 512);assert.equal(r.height, 320);assert.equal(r.samples, 6);
  const budget = label === 'original' || label === 'compact';
  const roles = budget ? ['four', 'one', 'two'] : ['four', label === 'coherent' ? 'coherent' : 'disabled'];
  if (!budget) assert.equal(r.mode, label);
  const compileRoles = budget ? [...roles, 'partition0', 'partition1', 'partition2', 'partition3'] : roles;
  verifyCompiles(files, r, compileRoles);
  assert.deepEqual(Object.keys(r.statuses), compileRoles);
  for (const s of Object.values(r.statuses)) {
    assert.equal(s.ready, false);assert.equal(s.closed, true);assert.equal(s.lost, false);assert.equal(s.failure, null);
    for (const k of ['slots', 'busySlots', 'pendingEncoders', 'liveTickets']) assert.equal(s[k], 0);
    assert.deepEqual(s.errors, []);
  }
  const base = files.get('input-8.bin'), bytes = 512 * 320 * 8;
  assert.equal(base.length, bytes);
  for (let at = 0; at < bytes; at += 8) {
    for (let c = 0; c < 3; c++) assert.equal(base.readUInt16LE(at + c * 2), 0, 'Nonzero base RGB');
    assert.equal(base.readUInt16LE(at + 6), 18240);
  }
  for (const role of compileRoles) {
    const first = files.get(role + '--1.bin');assert.equal(first.length, bytes);
    for (let at = 0; at < bytes; at += 2) {
      const n = half(first.readUInt16LE(at));finite(n);
      if (at % 8 === 6) assert.equal(n, 7.25);
    }
    if (roles.includes(role)) for (let pair = 0; pair < 6; pair++)
      assert.deepEqual(files.get(`${role}-${pair}.bin`), first, 'Changing fixed-input output');
  }
  const timestamps = files.get('timestamps.bin');
  assert.equal(timestamps.length, roles.length * 6 * 16);assert.equal(r.records.length, roles.length * 6);
  const values = Object.fromEntries(roles.map(role => [role, []]));
  for (const [i, record] of r.records.entries()) {
    const pair = Math.floor(i / roles.length);
    // Original/compact used a different but still alternating role order.
    const order = budget ? (pair % 2 ? ['one', 'four', 'two'] : ['two', 'four', 'one'])
      : (pair % 2 ? [...roles].reverse() : roles);
    assert.equal(record.pair, pair);assert.equal(record.role, order[i % roles.length]);assert.equal(record.query, i * 2);
    const begin = timestamps.readBigUInt64LE(i * 16), end = timestamps.readBigUInt64LE(i * 16 + 8);
    assert.ok(end > begin);if (i) assert.ok(begin >= timestamps.readBigUInt64LE(i * 16 - 8));
    const ms = Number(end - begin) / 1e6;assert.equal(record.gpuMs, ms);values[record.role].push(ms);
  }
  const timing = Object.fromEntries(roles.map(role => {
    const sorted = values[role].sort((a, b) => a - b), median = (sorted[2] + sorted[3]) / 2;
    assert.equal(r.timing[role], median);return [role, median];
  }));
  const four = files.get('four--1.bin');let oracle;
  if (budget) {
    const frame = files.get('frame.bin');assert.equal(frame.length, 512);
    assert.equal(frame.readFloatLE(0), 512);assert.equal(frame.readFloatLE(4), 320);assert.equal(frame.readFloatLE(8), 0);
    assert.equal(frame.readFloatLE(107 * 4), 0);assert.equal(frame.readFloatLE(123 * 4), 1);
    const partitions = Array.from({length:4}, (_, i) => files.get(`partition${i}--1.bin`));
    const one = files.get('one--1.bin'), two = files.get('two--1.bin');
    let maxFourError = 0, maxTwoError = 0, changed = 0;
    for (let y = 0; y < 320; y++) for (let x = 0; x < 512; x++) {
      const index = selected(Math.floor(x + .5 - 256), Math.floor(-(y + .5 - 160)), 0);
      for (let c = 0; c < 3; c++) {
        const at = (y * 512 + x) * 8 + c * 2;
        assert.equal(one.readUInt16LE(at), partitions[index].readUInt16LE(at), 'Live one-sample selector mismatch');
        const a = half(four.readUInt16LE(at)), b = half(two.readUInt16LE(at));
        const mean4 = partitions.reduce((n, p) => n + half(p.readUInt16LE(at)), 0) / 4;
        const mean2 = (half(partitions[index].readUInt16LE(at)) + half(partitions[(index + 2) & 3].readUInt16LE(at))) / 2;
        const e4 = Math.abs(mean4 - a), e2 = Math.abs(mean2 - b);
        assert.ok(e4 <= .0015 * Math.max(a, 1e-4) + 1e-6, 'Four-stratum energy mismatch');
        assert.ok(e2 <= .0015 * Math.max(b, 1e-4) + 1e-6, 'Live two-sample selector/energy mismatch');
        maxFourError = Math.max(maxFourError, e4);maxTwoError = Math.max(maxTwoError, e2);
        if (one.readUInt16LE(at) !== four.readUInt16LE(at)) changed++;
      }
    }
    assert.ok(changed > 1000);assert.equal(r.partitionPassed, true);assert.equal(r.changed, changed);
    if (label === 'compact') {
      assert.equal(r.oneOraclePassed, true);assert.equal(r.twoOraclePassed, true);
      assert.equal(r.maxFourError, maxFourError);assert.equal(r.maxTwoError, maxTwoError);
    } else {assert.equal(r.maxError, maxFourError);assert.equal(r.oneOraclePassed, undefined);}
    oracle = {oneExactBits:true, twoSelectedMean:true, maxFourError, maxTwoError, changed,
      liveSelectorCheck:label === 'original' ? 'offline-only; original driver omitted this assertion' : 'executed and independently reconstructed'};
  } else if (label === 'coherent') {
    assert.equal(r.exactBitmatch, true);assert.deepEqual(files.get('coherent--1.bin'), four);
    const replacements = {
      classify:['let lane = index * 4u + u32(i);', 'let lane = u32(i) * (indirectSkyTile.size.x * indirectSkyTile.size.y) + index;'],
      resolve:['let lane = index * 4u + i;', 'let lane = i * (indirectSkyTile.size.x * indirectSkyTile.size.y) + index;'],
    };
    for (const s of stages) {
      const original = files.get('four-indirect-continuation-' + s + '.wgsl').toString();
      const edit = replacements[s] ?? (['traceLane', 'hitGather', 'hitResolve'].includes(s)
        ? ['indirectSkyState.pixels[lane / 4u]', 'indirectSkyState.pixels[lane % (indirectSkyTile.size.x * indirectSkyTile.size.y)]'] : null);
      if (edit) assert.equal(original.split(edit[0]).length, 2);
      assert.equal(files.get('coherent-indirect-continuation-' + s + '.wgsl').toString(), edit ? original.replace(...edit) : original);
    }
    oracle = {exactBitmatch:true};
  } else {
    assert.equal(r.disabledMatchesBase, true);assert.deepEqual(files.get('disabled--1.bin'), base);
    for (const s of stages) assert.deepEqual(files.get('disabled-indirect-continuation-' + s + '.wgsl'), files.get('four-indirect-continuation-' + s + '.wgsl'));
    const driver = files.get('source-tools__indirect-sample-budget-gpu.mjs').toString();
    assert.ok(driver.includes("if(role==='disabled')uniforms[63]=0;"));
    oracle = {disabledMatchesZeroRGBBase:true, interpretation:'Inactive clear/pass/traversal floor, not faster lighting or isolated barrier cost'};
  }
  return {timing, oracle, reportSha256:sha(files.get('report.json'))};
}

function readRun(directory) {
  const raw = readFileSync(join(directory, 'report.json')), r = json(raw), files = new Map([['report.json', raw]]);
  for (const name of Object.keys(r.pins)) {assert.match(name, /^[a-zA-Z0-9_.-]+$/);files.set(name, readFileSync(join(directory, name)));}
  for (const name of readdirSync(directory)) {
    if (files.has(name)) continue;assert.equal(name, 'progress.json');files.set(name, readFileSync(join(directory, name)));
  }
  for (const name of ['stdout.log', 'stderr.log']) files.set(name, readFileSync(join(dirname(directory), name)));
  return files;
}

export function authenticateIndirectSampleBlob(pin, stored) {
  assert.match(pin.sha256, /^[a-f0-9]{64}$/);assert.match(pin.storedSha256, /^[a-f0-9]{64}$/);
  assert.ok(pin.file === `blobs/${pin.sha256}.gz` || siblings.some(s => pin.file === `../${s}/blobs/${pin.sha256}.gz`));
  assert.ok(Number.isSafeInteger(pin.bytes) && pin.bytes >= 0 && pin.bytes <= limit);
  assert.ok(Number.isSafeInteger(pin.storedBytes) && pin.storedBytes > 0 && pin.storedBytes <= limit);
  assert.equal(stored.length, pin.storedBytes);assert.equal(sha(stored), pin.storedSha256);
  const bytes = gunzipSync(stored, {maxOutputLength:limit});assert.equal(bytes.length, pin.bytes);assert.equal(sha(bytes), pin.sha256);return bytes;
}

function readPin(root, pin) {
  // Validate path before reading, including when the file does not exist.
  assert.match(pin.sha256, /^[a-f0-9]{64}$/);
  assert.ok(pin.file === `blobs/${pin.sha256}.gz` || siblings.some(s => pin.file === `../${s}/blobs/${pin.sha256}.gz`));
  return authenticateIndirectSampleBlob(pin, readFileSync(join(root, pin.file)));
}

export function readIndirectSampleEvidence(root) {
  const index = json(readFileSync(join(root, 'index.json'))), cache = new Map();
  assert.equal(index.version, 1);assert.deepEqual(Object.keys(index.runs), labels);
  const read = pin => {
    if (!cache.has(pin.sha256)) cache.set(pin.sha256, {pin, bytes:readPin(root, pin)});
    const entry = cache.get(pin.sha256);assert.deepEqual(pin, entry.pin);return entry.bytes;
  };
  for (const pin of Object.values(index.support)) read(pin);
  const runs = Object.fromEntries(labels.map(label => [label, new Map(Object.entries(index.runs[label].artifacts).map(([name, pin]) => {
    assert.match(name, /^[a-zA-Z0-9_.-]+$/);return [name, read(pin)];
  }))]));
  return {index, runs, pins:[...cache.values()].map(v => v.pin)};
}

/** Lossless packaging only. No GPU, build, shader regeneration or source substitution. */
export function packIndirectSampleEvidence(inputs, output) {
  assert.deepEqual(Object.keys(inputs), labels);assert.ok([output, ...Object.values(inputs)].every(isAbsolute));
  const runs = Object.fromEntries(labels.map(label => [label, readRun(inputs[label])])), verified = {};
  for (const label of labels) verified[label] = verifyIndirectSampleRun(label, runs[label]);
  for (const label of labels.slice(1)) for (const name of runs.original.keys()) {
    if (name.startsWith('input-') || name.startsWith('scene-') || ['frame.bin', 'fixture.json', 'material.bin', 'four--1.bin'].includes(name)
      || name.startsWith('four-indirect-continuation-')) assert.deepEqual(runs[label].get(name), runs.original.get(name), 'Cross-run baseline drift: ' + label + '/' + name);
  }
  const reusable = new Map(), prior = {};
  for (const sibling of siblings) {
    const root = join(dirname(output), sibling), bytes = readFileSync(join(root, 'index.json'));prior[sibling] = bytes;
    const index = json(bytes);
    for (const pin of [...Object.values(index.support ?? {}), ...Object.values(index.runs).flatMap(r => Object.values(r.artifacts))]) {
      if (pin.file !== `blobs/${pin.sha256}.gz`) continue;
      if (!reusable.has(pin.sha256)) reusable.set(pin.sha256, {root, sibling, pin});
    }
  }
  mkdirSync(output);mkdirSync(join(output, 'blobs'));
  const blobs = new Map();
  const archive = bytes => {
    assert.ok(bytes.length <= limit);const hash = sha(bytes);if (blobs.has(hash)) return blobs.get(hash);
    const old = reusable.get(hash);let pin;
    if (old) {assert.deepEqual(readPin(old.root, old.pin), bytes);pin = {...old.pin, file:`../${old.sibling}/blobs/${hash}.gz`};}
    else {
      const stored = gzipSync(bytes, {level:9}), file = `blobs/${hash}.gz`;writeFileSync(join(output, file), stored, {flag:'wx'});
      pin = {file, bytes:bytes.length, sha256:hash, storedBytes:stored.length, storedSha256:sha(stored)};
    }
    blobs.set(hash, pin);return pin;
  };
  const support = Object.fromEntries(Object.entries(prior).map(([s, bytes]) => ['prior-' + s + '-index.json', archive(bytes)]));
  const packed = Object.fromEntries(labels.map(label => [label, {
    artifacts:Object.fromEntries([...runs[label]].map(([name, bytes]) => [name, archive(bytes)])),
    verified:verified[label], sourceGenerations:Object.fromEntries([...runs[label]].filter(([name]) => name.startsWith('source-')).map(([name, bytes]) => [name, sha(bytes)])),
  }]));
  const all = [...blobs.values()], local = all.filter(p => p.file.startsWith('blobs/'));
  const index = {version:1, decision:'reject-default',
    scope:'Four completed D3D12 fixed-primary experiments; separately retained executed source generations. No new GPU work.',
    limits:['Original run omitted the live-selector assertion; offline raw-image selection is checked now, not retroactively executed.',
      'Reduced one/two estimators change variance; partition/selection energy checks are not image or temporal quality acceptance.',
      'Coherent four-sample output is exact for this fixture, but its small warmed gain and longer trace compilation do not qualify default promotion.',
      'Overhead disables GI in the same four-sample pipelines; it measures an inactive execution floor, not lighting speed or isolated dispatch/barrier cost.',
      'Six warmed rounds per role, one fixed 512x320 Earth view; no ordinary browser FPS, cold start, moving camera, native parity or domain-wide acceptance.',
      'Empty stdout/stderr and completed report bytes do not independently authenticate coordinator-reported exit codes or wall times.'],
    support, runs:packed, blobs:all.length, localBlobs:local.length, reusedBlobs:all.length-local.length,
    localStoredBytes:local.reduce((n,p) => n+p.storedBytes, 0), referencedStoredBytes:all.reduce((n,p) => n+p.storedBytes, 0)};
  writeFileSync(join(output, 'index.json'), JSON.stringify(index, null, 2), {flag:'wx'});
  return {blobs:index.blobs, localBlobs:index.localBlobs, reusedBlobs:index.reusedBlobs, localStoredBytes:index.localStoredBytes,
    verified, sourceGenerations:Object.fromEntries(labels.map(label => [label, packed[label].sourceGenerations]))};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [original, compact, coherent, overhead, output] = process.argv.slice(2);
  console.log(JSON.stringify(packIndirectSampleEvidence({original, compact, coherent, overhead}, output), null, 2));
}
