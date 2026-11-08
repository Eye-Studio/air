// Historical entry-v0 receipts: hashes and raw outputs remain immutable.
// Current exit-v1 kernel is checked separately; this is not current GPU/image proof.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { loadEntryNormalV0Transport as loadRayTransport } from './helpers/ray-transport.mjs';
import { historicalPreWrapGraph } from './helpers/pre-wrap-relief-fixture.mjs';
import { createGlobalReliefStepper } from '../tools/global-relief-stepper.mjs';
import { queuedReliefExpand, queuedReliefCapture } from '../tools/specular-relief-queue.mjs';

const { manifest, ray, builder } = await loadRayTransport('specular');
const range = builder.functionRange;
const rootName = 'intersectGlobalReliefDistance';
const params = { maxSpheres: 32, worldGeometry: true, globalRelief: true,
  primaryWater: false, cloudTransport: false, reliefDirectionalBounds: true, regionalParentElision: false };
const variants = [
  ['full', {}, '3d1e4e514089cc2e0c5b99b4e19dc226df65ff8a4c4087a3ab35cefa034b0f7d'],
  ['single', { reliefSourceCapability: 'single-point-v3' },
    '64281e0ce67bc4f64b09e70349df1d21eb2aa6a493ae7c09f2647d64732284b3'],
  ['fused', { reliefSourceCapability: 'single-point-v3', pointSampleFusion: true },
    'eda82bedf48ee09b832915e79e70affe7a26bb2dfa9ca8219d93573dc6b80c7e'],
].map(([name, options, hash]) => {
  const graph = historicalPreWrapGraph(
    manifest.buildSpecularTransportWGSL(ray, { ...params, ...options }), range, hash);
  return { name, hash, graph, source: graph.files['specular-expand.wgsl'] };
});
const source = variants[0].source;
const fn = (s, name) => range(s, name).text;
const body = s => s.slice(s.indexOf('{') + 1, -1);

// Preserve offsets and handle WGSL's nested block comments before finding calls.
function codeOnly(source) {
  let out = '', depth = 0, line = false;
  for (let i = 0; i < source.length; i++) {
    const pair = source.slice(i, i + 2), c = source[i];
    if (line) { if (c === '\n' || c === '\r') line = false; else { out += ' '; continue; } }
    if (pair === '/*') { depth++; out += '  '; i++; continue; }
    if (depth && pair === '*/') { depth--; out += '  '; i++; continue; }
    if (depth) { out += /[\r\n]/.test(c) ? c : ' '; continue; }
    if (pair === '//') { line = true; out += '  '; i++; continue; }
    out += c;
  }
  assert.equal(depth, 0);
  return out;
}

function functions(s) {
  const names = [...codeOnly(s).matchAll(/\bfn\s+(\w+)\s*\(/g)].map(m => m[1]);
  assert.equal(new Set(names).size, names.length, 'unique function declarations');
  return new Map(names.map(name => [name, fn(s, name)]));
}

function rootPaths(s) {
  const defs = functions(s), paths = [];
  function visit(name, path) {
    assert.ok(!path.includes(name), `recursive closure: ${path},${name}`);
    const next = [...path, name];
    if (name === rootName) { paths.push(next); return; }
    const calls = [...codeOnly(body(defs.get(name))).matchAll(/\b(\w+)\s*\(/g)]
      .map(m => m[1]).filter(callee => defs.has(callee));
    for (const callee of calls) visit(callee, next);
  }
  visit('specularMain', []);
  return paths;
}

test('entry-v0 historical: three whitelisted actual sources have exactly the same single-ray root closure', () => {
  const expected = [['specularMain', 'traceScene', 'traceSceneEx', 'traceSceneResult',
    'traceOpaqueSceneResult', 'intersectGravityBodyHit', 'intersectGlobalRelief', rootName]];
  assert.equal(new Set(variants.map(v => v.source)).size, 3);
  for (const { name, source: s, hash } of variants) {
    assert.equal(createHash('sha256').update(s).digest('hex'), hash, name);
    assert.deepEqual(rootPaths(s), expected, name);
    for (const [caller, call] of [
      ['specularMain', 'traceScene(base.reflOrigin, base.reflDir)'],
      ['traceScene', 'traceSceneEx(ro, rd, 0.0)'],
      ['traceSceneEx', 'traceSceneResult(ro, rd, skipRing)'],
      ['traceSceneResult', 'traceOpaqueSceneResult(ro, rd, skipRing)'],
      ['traceOpaqueSceneResult', 'intersectGravityBodyHit(ro, rd)'],
      ['intersectGravityBodyHit', 'intersectGlobalRelief(ro, rd, 0.01, 1.0e12)'],
      ['intersectGlobalRelief', 'intersectGlobalReliefDistance(ro, rd, minT, maxT)'],
    ]) assert.ok(fn(s, caller).includes(call), `${name}: ${caller} preserves ray/interval`);
  }
});

test('entry-v0 historical: only canonical scalar root and entry change; original geometry and extracted stepper survive', () => {
  for (const { name, source: s } of variants) {
    const queued = queuedReliefExpand(s, range);
    assert.equal(body(fn(queued, rootName)).trim(), 'return queueReliefCached;', name);
    assert.equal(fn(queued, 'queueReliefResume'), fn(s, 'specularMain').replace(
      'fn specularMain(@builtin(global_invocation_id) gid: vec3u)',
      'fn queueReliefResume(gid: vec3u)'), name);
    for (const [helper, text] of functions(s)) {
      if (![rootName, 'specularMain'].includes(helper)) assert.equal(fn(queued, helper), text, `${name}: ${helper}`);
    }
    const helpers = createGlobalReliefStepper(s, range).slice(s.length);
    assert.ok(queued.includes(helpers), `${name}: exact source-derived helpers`);
    assert.match(fn(queued, 'specularMain'), /initGlobalReliefStepper\(base\.reflOrigin, base\.reflDir, 0\.01, 1\.0e12\)/);
    assert.doesNotMatch(fn(queued, 'initGlobalReliefStepper'), /queueReliefCached/);
    assert.doesNotMatch(fn(queued, 'advanceGlobalReliefStepper'), /queueReliefCached/);
  }
});

test('entry-v0 historical: whole-source drift rejects before range lookup, including an additional different-ray helper call', () => {
  for (const { source: s } of variants) {
    const helper = range(s, 'globalReliefNormal');
    const extra = helper.text.replace('{', '{\n let poison = intersectGlobalReliefDistance(pos, vec3f(0.0, 1.0, 0.0), 0.01, 1.0e12);');
    const changed = s.slice(0, helper.start) + extra + s.slice(helper.end);
    for (const input of [null, '', s + '\n', s.replace('0.01, 1.0e12', '0.02, 1.0e12'), changed,
      queuedReliefExpand(s, range)]) {
      assert.throws(() => queuedReliefExpand(input, () => assert.fail('hash gate must run first')),
        /Audited single-ray Expand source required/);
    }
    assert.equal(rootPaths(changed).length, 2, 'negative control really adds a reachable root');
  }
});

test('entry-v0 historical: entry admission rejects invalid ranges even for an audited source', () => {
  assert.throws(() => queuedReliefExpand(source, () => null), /Canonical compact dry Expand required/);
  const badRange = (s, name) => name === 'specularMain'
    ? { ...range(s, name), text: range(s, name).text.replace('traceScene(', 'traceWater(') } : range(s, name);
  assert.throws(() => queuedReliefExpand(source, badRange), /Canonical compact dry Expand required/);
});

test('entry-v0 historical: eligibility preserves original threshold and NaN semantics', () => {
  const queued = queuedReliefExpand(source, range);
  const eligible = fn(queued, 'queueReliefEligible');
  const expression = eligible.slice(eligible.indexOf('  return ')).replace(/^\s*return /, '').replace(/;\s*}$/, '')
    .replaceAll('specularStageRecords[index].base.applyReflection', 'apply')
    .replaceAll('specularStageRecords[index].isSpecular', 'flag');
  const actual = new Function('flag', 'apply', `return ${expression};`);
  for (const flag of [NaN, -Infinity, 0, 0.499, 0.5, 1, Infinity]) {
    for (const apply of [NaN, -Infinity, 0, 0.499, 0.5, 1, Infinity]) {
      assert.equal(actual(flag, apply), !(flag < 0.5 || apply < 0.5));
    }
  }
});

test('entry-v0 historical: original 8x8 dispatch covers odd tiles once with 64 lanes/256 jobs, clipped to view and image', () => {
  const queued = queuedReliefExpand(source, range), entry = fn(queued, 'specularMain');
  assert.match(entry, /wid\.x % 2u != 0u \|\| wid\.y % 2u != 0u \|\| wid\.z != 0u/);
  assert.match(entry, /let block = wid\.xy \* 8u;/);
  assert.match(entry, /var slot = lane; slot < 256u; slot \+= 64u/);
  assert.match(fn(queued, 'queueReliefGid'), /block \+ vec2u\(job % 16u, job \/ 16u\)/);
  assert.match(fn(queued, 'queueReliefEligible'), /gid\.x >= glassTile\.extent\.x \|\| gid\.y >= glassTile\.extent\.y/);
  assert.match(fn(queued, 'queueReliefEligible'), /u32\(pixel\.x\) >= dims\.x \|\| u32\(pixel\.y\) >= dims\.y/);
  assert.match(fn(queued, 'queueReliefEligible'), /index >= arrayLength\(&specularStageRecords\)/);
  for (const [w, h] of [[1, 1], [7, 9], [8, 8], [9, 17], [15, 31], [16, 16], [17, 33], [127, 129]]) {
    for (const { origin, view, dims, eye, capacity } of [
      { origin: [0, 0], view: [w, h], dims: [w, h], eye: 0, capacity: w * h },
      { origin: [3, 5], view: [w + 1, h + 2], dims: [w + 7, h + 1], eye: 5, capacity: w * h - 1 },
    ]) {
      const valid = (x, y) => x < w && y < h && x + origin[0] < view[0]
        && y + origin[1] < view[1] && x + origin[0] + eye < dims[0]
        && y + origin[1] < dims[1] && y * w + x < capacity;
      const scheduled = new Map(), resumed = new Map();
      for (let gy = 0; gy < Math.ceil(h / 8); gy++) for (let gx = 0; gx < Math.ceil(w / 8); gx++) {
        if (gx % 2 || gy % 2) continue;
        const jobs = new Set();
        for (let lane = 0; lane < 64; lane++) for (let slot = lane; slot < 256; slot += 64) {
          assert.ok(!jobs.has(slot)); jobs.add(slot);
          const x = gx * 8 + slot % 16, y = gy * 8 + Math.floor(slot / 16);
          if (x < w && y < h) {
            const index = y * w + x;
            resumed.set(index, (resumed.get(index) || 0) + 1);
            if (valid(x, y)) scheduled.set(index, (scheduled.get(index) || 0) + 1);
          }
        }
        assert.equal(jobs.size, 256);
      }
      assert.equal(resumed.size, w * h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        assert.equal(resumed.get(y * w + x), 1);
        assert.equal(scheduled.get(y * w + x) || 0, Number(valid(x, y)));
      }
    }
  }
});

const ids = ['specularPrepare', 'specularExpand', 'specularLighting', 'specularSolarLighting', 'specularCompose'];
const files = ['specular-prepare.wgsl', 'specular-expand.wgsl', 'specular-lighting.wgsl',
  'specular-solar-lighting.wgsl', 'specular-compose.wgsl'];
function fixture(graph = variants[0].graph) {
  return { schemaVersion: 1, kind: 'single-frame-specular-capture',
    transport: { plan: { recordStride: 384 }, passGrouping: 'grouped' }, validationErrors: [],
    retainedSettings: { frame: 217, dispatch: [13, 7, 1] },
    manifest: { stages: ids.map((id, i) => ({ id, entryPoint: 'specularMain',
      code: graph.files[files[i]], workgroup: [8, 8, 1] })) } };
}
const payload = Buffer.from(Array.from({ length: 257 }, (_, i) => i & 255));
function encode(meta) {
  const json = Buffer.from(JSON.stringify(meta)), header = Buffer.alloc(16);
  header.write('AIRSPC01'); header.writeUInt32LE(json.length, 8); header.writeUInt32LE(payload.length, 12);
  return Buffer.concat([header, json, payload]);
}
const decode = bytes => JSON.parse(bytes.subarray(16, 16 + bytes.readUInt32LE(8)));

test('entry-v0 historical: capture changes only Expand code, leaving input, payload and all other metadata immutable', () => {
  for (const { graph } of variants) {
    const meta = fixture(graph), input = encode(meta), original = Buffer.from(input);
    const output = queuedReliefCapture(input, range), actual = decode(output);
    assert.deepEqual(input, original);
    assert.equal(output.subarray(0, 8).toString(), 'AIRSPC01');
    assert.equal(output.readUInt32LE(12), payload.length);
    assert.equal(output.length, 16 + output.readUInt32LE(8) + payload.length);
    assert.deepEqual(output.subarray(16 + output.readUInt32LE(8)), payload);
    assert.equal(actual.manifest.stages[1].code, queuedReliefExpand(meta.manifest.stages[1].code, range));
    assert.notEqual(actual.manifest.stages[1].code, meta.manifest.stages[1].code);
    actual.manifest.stages[1].code = meta.manifest.stages[1].code;
    assert.deepEqual(actual, meta);
  }
});

test('entry-v0 historical: capture framing, extents, metadata, stage ordering and source admission fail closed', () => {
  const bytes = encode(fixture());
  for (const input of [null, new Uint8Array(bytes), Buffer.alloc(15), Buffer.from(bytes).fill(0, 0, 8)]) {
    assert.throws(() => queuedReliefCapture(input, range), /Capture framing/);
  }
  const oversized = Buffer.from(bytes); oversized.writeUInt32LE(16 * 1024 * 1024 + 1, 8);
  for (const input of [bytes.subarray(0, -1), Buffer.concat([bytes, Buffer.alloc(1)]), oversized]) {
    assert.throws(() => queuedReliefCapture(input, range), /Capture extent/);
  }
  for (const mutate of [
    m => { m.schemaVersion = 2; }, m => { m.kind = 'other'; },
    m => { m.transport.plan.recordStride = 1024; }, m => { m.transport.passGrouping = 'separate'; },
    m => { delete m.transport; }, m => { m.validationErrors = ['poison']; },
    m => { delete m.validationErrors; }, m => { m.manifest.stages.pop(); },
    m => { m.manifest.stages.reverse(); }, m => { m.manifest.stages[1].entryPoint = 'other'; },
    m => { m.manifest.stages = null; },
  ]) {
    const meta = fixture(); mutate(meta);
    assert.throws(() => queuedReliefCapture(encode(meta), range), /Canonical dry capture required/);
  }
  const meta = fixture(); meta.manifest.stages[1].code += '\n// dependency drift';
  assert.throws(() => queuedReliefCapture(encode(meta), range), /Audited single-ray Expand source required/);
});

const validator = process.env.AIR_WGSL_VALIDATOR || process.env.AIR_WGSL_VALIDATE
  || [fileURLToPath(new URL('../native/target/debug/wgsl-validate.exe', import.meta.url)),
    'C:/Users/f-sai/dev/gl/.air-agents/native-source-cargo-target-20261017/debug/wgsl-validate.exe',
    'C:/Users/f-sai/.codex/worktrees/rocket-world-release/gl/native/target/debug/wgsl-validate.exe']
    .find(path => existsSync(path));
for (const { name, source: s } of variants) {
  test(`actual Naga validates queued ${name} Expand`, { skip: !validator || !existsSync(validator) }, () => {
    const result = spawnSync(validator, [], { input: queuedReliefExpand(s, range),
      encoding: 'utf8', windowsHide: true, timeout: 30000 });
    assert.ifError(result.error);
    assert.equal(result.status, 0, `${name}: ${result.stdout}${result.stderr}`);
  });
}
