// Historical entry-v0 receipts: hashes and raw outputs remain immutable.
// Current exit-v1 kernel is checked separately; this is not current GPU/image proof.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadEntryNormalV0Transport as loadRayTransport } from './helpers/ray-transport.mjs';
import { historicalPreWrapGraph } from './helpers/pre-wrap-relief-fixture.mjs';
import { visibleReliefNormalExpand, visibleReliefNormalCapture } from '../tools/specular-visible-relief-normal.mjs';
import { transformDryExpandCapture } from '../tools/dry-specular-capture.mjs';

const { manifest, ray, builder } = await loadRayTransport('specular');
const range = builder.functionRange;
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
const fn = (source, name) => range(source, name).text;
const before = `    let relief = intersectGlobalRelief(ro, rd, 0.01, 1.0e12);
    if (relief.x > 0.01 && !gravityBodySphereRootMasked(ro, rd, relief.x)) {
      sphereT = relief.x;
      globalNormal = relief.yzw;
    }`;
const after = `    let reliefT = intersectGlobalReliefDistance(ro, rd, 0.01, 1.0e12);
    if (reliefT > 0.01 && !gravityBodySphereRootMasked(ro, rd, reliefT)) {
      sphereT = reliefT;
      globalNormal = globalReliefNormal(ro + rd * reliefT);
    }`;

test('entry-v0 historical: three actual source pins permit exactly one reversible hit-wrapper block replacement', () => {
  assert.equal(new Set(variants.map(v => v.source)).size, 3);
  for (const { name, hash, source } of variants) {
    assert.equal(createHash('sha256').update(source).digest('hex'), hash, name);
    const candidate = visibleReliefNormalExpand(source, range);
    assert.equal(source.split(before).length, 2);
    assert.equal(candidate.split(after).length, 2);
    assert.equal(candidate.replace(after, before), source, `${name}: entire source round trip`);
    assert.equal(fn(candidate, 'intersectGravityBodyHit'), fn(source, 'intersectGravityBodyHit').replace(before, after));
    for (const match of source.matchAll(/\bfn\s+(\w+)\s*\(/g)) {
      if (match[1] !== 'intersectGravityBodyHit') {
        assert.equal(fn(candidate, match[1]), fn(source, match[1]), `${name}: ${match[1]}`);
      }
    }
    for (const helper of ['intersectGlobalReliefDistance', 'globalReliefNormal',
      'gravityBodySphereRootMasked', 'intersectTerrainPatch']) {
      assert.equal(fn(candidate, helper), fn(source, helper), `${name}: explicit invariant ${helper}`);
    }
    const distanceDefinition = /\bfn\s+intersectGravityBodyDistanceHit\s*\(/;
    assert.equal(distanceDefinition.test(candidate), distanceDefinition.test(source), 'retain pruned distance-helper status');
    if (distanceDefinition.test(source)) {
      assert.equal(fn(candidate, 'intersectGravityBodyDistanceHit'), fn(source, 'intersectGravityBodyDistanceHit'));
    }
    assert.doesNotMatch(candidate, /terrainOwnsPrefix|reliefNearestLimit|queueReliefCached/);
  }
});

test('entry-v0 historical: root interval and normal position are exactly those in the original wrapper', () => {
  for (const { source } of variants) {
    const wrapper = fn(source, 'intersectGlobalRelief');
    assert.match(wrapper, /let t = intersectGlobalReliefDistance\(ro, rd, minT, maxT\);/);
    assert.match(wrapper, /if \(t < 0\.0\) \{ return vec4f\(-1\.0\); \}/);
    assert.match(wrapper, /return vec4f\(t, globalReliefNormal\(ro \+ rd \* t\)\);/);
    const candidate = fn(visibleReliefNormalExpand(source, range), 'intersectGravityBodyHit');
    assert.equal(candidate.split('intersectGlobalReliefDistance(ro, rd, 0.01, 1.0e12)').length, 2);
    assert.equal(candidate.split('globalReliefNormal(ro + rd * reliefT)').length, 2);
    assert.ok(candidate.includes(after));
    assert.ok(candidate.includes('let terrainMinT = terrainExplicitRayMinT(ro);'));
    assert.ok(candidate.includes('terrain.x > terrainMinT && (bestT < 0.0 || terrain.x < bestT)'));
  }
});

test('entry-v0 historical: selected scalar block controls preserve outputs and omit only unused normal evaluations', () => {
  // Execute the extracted block with scalar positions; not a GPU or vector-arithmetic oracle.
  const compile = block => new Function('intersectGlobalRelief', 'intersectGlobalReliefDistance',
    'gravityBodySphereRootMasked', 'globalReliefNormal', 'ro', 'rd',
    `let sphereT = -1, globalNormal = [0, 0, 0]; ${block}; return {sphereT, globalNormal};`);
  const originalBlock = fn(variants[0].source, 'intersectGravityBodyHit');
  const changedBlock = fn(visibleReliefNormalExpand(variants[0].source, range), 'intersectGravityBodyHit');
  assert.ok(originalBlock.includes(before)); assert.ok(changedBlock.includes(after));
  const oldRun = compile(before), newRun = compile(after);
  for (const t of [-Infinity, -1, -0, 0.001, 0.01, Math.fround(0.01), 0.010001, 1, 1e12, Infinity, NaN]) {
    for (const masked of [false, true]) {
      const execute = run => {
        const calls = { root: [], mask: [], normal: [] };
        const distance = (...args) => { calls.root.push(args); return t; };
        const normal = pos => { calls.normal.push(pos); return [pos, 2, 3]; };
        const relief = (...args) => {
          const hit = distance(...args);
          return hit < 0 ? { x: -1, yzw: [-1, -1, -1] }
            : { x: hit, yzw: normal(7 + 3 * hit) };
        };
        const mask = (...args) => { calls.mask.push(args); return masked; };
        return { output: run(relief, distance, mask, normal, 7, 3), calls };
      };
      const old = execute(oldRun), actual = execute(newRun);
      assert.deepEqual(actual.output, old.output);
      assert.deepEqual(actual.calls.root, old.calls.root);
      assert.deepEqual(actual.calls.mask, old.calls.mask);
      assert.equal(actual.calls.normal.length, Number(t > 0.01 && !masked));
      if (actual.calls.normal.length) assert.deepEqual(actual.calls.normal, old.calls.normal);
    }
  }
});

test('entry-v0 historical: source drift and reinjection reject before range callback; block drift rejects explicitly', () => {
  for (const { source } of variants) {
    for (const input of [null, '', source + '\n', source.replace('0.01, 1.0e12', '0.02, 1.0e12'),
      visibleReliefNormalExpand(source, range)]) {
      assert.throws(() => visibleReliefNormalExpand(input, () => assert.fail('unexpected range callback')),
        /Audited single-ray Expand source required/);
    }
    assert.throws(() => visibleReliefNormalExpand(source, (s, name) => ({
      ...range(s, name), text: range(s, name).text.replace(before, ''),
    })), /Masked normal boundary changed/);
  }
});

const ids = ['specularPrepare', 'specularExpand', 'specularLighting', 'specularSolarLighting', 'specularCompose'];
const files = ['specular-prepare.wgsl', 'specular-expand.wgsl', 'specular-lighting.wgsl',
  'specular-solar-lighting.wgsl', 'specular-compose.wgsl'];
const payload = Buffer.from(Array.from({ length: 4099 }, (_, i) => (i * 73 + (i >> 8)) & 255));
function fixture(graph = variants[0].graph) {
  return { schemaVersion: 1, kind: 'single-frame-specular-capture', validationErrors: [],
    transport: { plan: { recordStride: 384 }, passGrouping: 'grouped' },
    retainedSettings: { frame: 217, dispatch: [13, 7, 1] },
    manifest: { stages: ids.map((id, i) => ({ id, entryPoint: 'specularMain',
      code: graph.files[files[i]], workgroup: [8, 8, 1] })) } };
}
function encode(meta) {
  const json = Buffer.from(JSON.stringify(meta)), header = Buffer.alloc(16);
  header.write('AIRSPC01'); header.writeUInt32LE(json.length, 8); header.writeUInt32LE(payload.length, 12);
  return Buffer.concat([header, json, payload]);
}

test('entry-v0 historical: capture input, full binary payload, four other stages and all other metadata remain identical', () => {
  for (const { graph } of variants) {
    const meta = fixture(graph), input = encode(meta), saved = Buffer.from(input);
    const output = visibleReliefNormalCapture(input, range), size = output.readUInt32LE(8);
    assert.deepEqual(input, saved);
    assert.deepEqual(output.subarray(0, 8), input.subarray(0, 8));
    assert.equal(output.readUInt32LE(12), payload.length);
    assert.equal(output.length, 16 + size + payload.length);
    assert.deepEqual(output.subarray(16 + size), payload);
    const actual = JSON.parse(output.subarray(16, 16 + size));
    assert.equal(actual.manifest.stages[1].code, visibleReliefNormalExpand(meta.manifest.stages[1].code, range));
    assert.notEqual(actual.manifest.stages[1].code, meta.manifest.stages[1].code);
    actual.manifest.stages[1].code = meta.manifest.stages[1].code;
    assert.deepEqual(actual, meta);
  }
});

test('entry-v0 historical: bad framing, JSON and canonical metadata never invoke transform or range callbacks', () => {
  const bytes = encode(fixture()), oversized = Buffer.from(bytes);
  oversized.writeUInt32LE(16 * 1024 * 1024 + 1, 8);
  const malformed = Buffer.from(bytes); malformed[16] = 0;
  const rejected = [null, new Uint8Array(bytes), Buffer.alloc(15), Buffer.from(bytes).fill(0, 0, 8),
    bytes.subarray(0, -1), Buffer.concat([bytes, Buffer.alloc(1)]), oversized, malformed, encode(null)];
  for (const mutate of [
    m => { m.qaDiagnostic = true; }, m => { m.schemaVersion = 2; }, m => { m.kind = 'other'; },
    m => { delete m.transport; }, m => { m.transport.plan.recordStride = 1024; },
    m => { m.transport.passGrouping = 'separate'; }, m => { delete m.validationErrors; },
    m => { m.validationErrors = ['poison']; }, m => { delete m.manifest; },
    m => { m.manifest.stages.pop(); }, m => { m.manifest.stages.reverse(); },
    m => { m.manifest.stages[1] = null; }, m => { m.manifest.stages[1].entryPoint = 'other'; },
  ]) { const meta = fixture(); mutate(meta); rejected.push(encode(meta)); }
  for (const input of rejected) {
    const saved = Buffer.isBuffer(input) ? Buffer.from(input) : null;
    let callbacks = 0;
    assert.throws(() => transformDryExpandCapture(input, () => { callbacks++; return 'unexpected'; }));
    assert.throws(() => visibleReliefNormalCapture(input, () => { callbacks++; return {}; }));
    assert.equal(callbacks, 0);
    if (saved) assert.deepEqual(input, saved);
  }
  const drift = fixture(); drift.manifest.stages[1].code += '\n// drift';
  assert.throws(() => visibleReliefNormalCapture(encode(drift), () => assert.fail('range called on source drift')),
    /Audited single-ray Expand source required/);
});

test('entry-v0 historical: shared capture transform validates callback and its returned code without mutating input', () => {
  const bytes = encode(fixture()), saved = Buffer.from(bytes);
  assert.throws(() => transformDryExpandCapture(bytes, null), /Expand transform required/);
  for (const value of [null, undefined, '', 1, {}]) {
    assert.throws(() => transformDryExpandCapture(bytes, () => value), /Transformed Expand source required/);
    assert.deepEqual(bytes, saved);
  }
  assert.throws(() => transformDryExpandCapture(bytes, () => { throw Error('sentinel'); }), /sentinel/);
  assert.deepEqual(bytes, saved);
});

const validator = process.env.AIR_WGSL_VALIDATOR || process.env.AIR_WGSL_VALIDATE
  || [fileURLToPath(new URL('../native/target/debug/wgsl-validate.exe', import.meta.url)),
    'C:/Users/f-sai/dev/gl/.air-agents/native-source-cargo-target-20261017/debug/wgsl-validate.exe',
    'C:/Users/f-sai/.codex/worktrees/rocket-world-release/gl/native/target/debug/wgsl-validate.exe']
    .find(path => existsSync(path));
for (const { name, source } of variants) {
  test(`actual Naga validates visible-normal ${name} Expand`, { skip: !validator || !existsSync(validator) }, () => {
    const result = spawnSync(validator, [], { input: visibleReliefNormalExpand(source, range),
      encoding: 'utf8', windowsHide: true, timeout: 30000 });
    assert.ifError(result.error);
    assert.equal(result.status, 0, `${name}: ${result.stdout}${result.stderr}`);
  });
}
