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
import { nearestReliefExpand, nearestReliefCapture } from '../tools/specular-relief-nearest.mjs';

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
const entryCheck = '  if (tEnter >= reliefNearestLimit) { return miss; }\n';
const loopCheck = '    if (t > reliefNearestLimit + max(0.1, abs(t) * 2.0e-6)) { return miss; }\n';
const assignment = '  reliefNearestLimit = select(1.0e12, hit.t, hit.t > 0.0 && hit.t < 1.0e12);\n';
const declaration = '\nvar<private> reliefNearestLimit: f32;\n';

test('entry-v0 historical: all three actual pinned sources have exactly four reversible injections', () => {
  assert.equal(new Set(variants.map(v => v.source)).size, 3);
  for (const { name, source, hash } of variants) {
    assert.equal(createHash('sha256').update(source).digest('hex'), hash, name);
    const candidate = nearestReliefExpand(source, range);
    let restored = candidate;
    for (const injection of [entryCheck, loopCheck, assignment, declaration]) {
      assert.equal(restored.split(injection).length, 2, `${name}: unique injection`);
      restored = restored.replace(injection, '');
    }
    assert.equal(restored, source, name);
    assert.equal(fn(candidate, 'intersectGlobalReliefDistance').replace(entryCheck, '').replace(loopCheck, ''),
      fn(source, 'intersectGlobalReliefDistance'));
    assert.equal(fn(candidate, 'traceOpaqueSceneResult').replace(assignment, ''), fn(source, 'traceOpaqueSceneResult'));
    for (const match of source.matchAll(/\bfn\s+(\w+)\s*\(/g)) {
      if (!['intersectGlobalReliefDistance', 'traceOpaqueSceneResult'].includes(match[1])) {
        assert.equal(fn(candidate, match[1]), fn(source, match[1]), `${name}: ${match[1]}`);
      }
    }
  }
});

test('entry-v0 historical: source pins reject drift, extra root consumers and reinjection before range access', () => {
  for (const { source } of variants) {
    const extraConsumer = source.replace('fn globalReliefNormal(pos: vec3f) -> vec3f {',
      'fn globalReliefNormal(pos: vec3f) -> vec3f {\n let extra = intersectGlobalReliefDistance(pos, pos, 0.01, 1.0e12);');
    assert.notEqual(extraConsumer, source);
    for (const input of [null, '', source + '\n', extraConsumer,
      source.replace('0.01, 1.0e12', '0.02, 1.0e12'), nearestReliefExpand(source, range)]) {
      assert.throws(() => nearestReliefExpand(input, () => assert.fail('hash gate must run first')),
        /Audited single-ray Expand source required/);
    }
  }
});

test('entry-v0 historical: cutoff placement retains canonical interval, budget, retry progress and patch/bodyDistance chain', () => {
  for (const { source } of variants) {
    const candidate = nearestReliefExpand(source, range);
    const root = fn(candidate, 'intersectGlobalReliefDistance');
    assert.ok(root.includes(entryCheck + '  var trace = globalReliefTraceSample(ro + rd * t, rd, tangentSpeed);'));
    assert.ok(root.includes('for (var i = 0; i < stepLimit; i = i + 1) {\n' + loopCheck));
    for (const text of [
      'let tExit = min(maxT, shell.y);',
      'retryConservative = true;\n      continue;',
      'tHit = clamp(tHit, tEnter, tExit);',
      't = tNext;\n    f = fNext;\n    trace = nextTrace;',
    ]) assert.ok(root.includes(text), text);
    const originalBudget = fn(source, 'intersectGlobalReliefDistance').match(/  let stepLimit = [^;]+;/);
    assert.ok(originalBudget);
    assert.ok(root.includes(originalBudget[0]), 'retain each specialized canonical budget');
    assert.ok(fn(candidate, 'traceOpaqueSceneResult').includes(assignment + '  let bodyHit = intersectGravityBodyHit(ro, rd);'));
    assert.ok(fn(candidate, 'traceOpaqueSceneResult').includes('return SceneTraceResult(hit, tBody);'));
    assert.ok(fn(candidate, 'intersectGravityBodyHit').includes('intersectTerrainPatch(ro, rd, terrainMinT, 1.0e12)'));
    assert.ok(fn(candidate, 'traceSceneResult').includes('return SceneTraceResult(hit, opaque.bodyDistance);'));
    assert.ok(fn(candidate, 'traceSceneEx').includes('return traceSceneResult(ro, rd, skipRing).hit;'));
    assert.ok(fn(candidate, 'specularMain').includes('traceScene(base.reflOrigin, base.reflDir)'));
    assert.equal((candidate.match(/reliefNearestLimit\s*=/g) || []).length, 1);
  }
});

const ids = ['specularPrepare', 'specularExpand', 'specularLighting', 'specularSolarLighting', 'specularCompose'];
const files = ['specular-prepare.wgsl', 'specular-expand.wgsl', 'specular-lighting.wgsl',
  'specular-solar-lighting.wgsl', 'specular-compose.wgsl'];
const payload = Buffer.from(Array.from({ length: 257 }, (_, i) => i & 255));
function fixture(graph = variants[0].graph) {
  return { schemaVersion: 1, kind: 'single-frame-specular-capture',
    transport: { plan: { recordStride: 384 }, passGrouping: 'grouped' }, validationErrors: [],
    retainedSettings: { frame: 217, dispatch: [13, 7, 1] },
    manifest: { stages: ids.map((id, i) => ({ id, entryPoint: 'specularMain',
      code: graph.files[files[i]], workgroup: [8, 8, 1] })) } };
}
function encode(meta) {
  const json = Buffer.from(JSON.stringify(meta)), header = Buffer.alloc(16);
  header.write('AIRSPC01');
  header.writeUInt32LE(json.length, 8);
  header.writeUInt32LE(payload.length, 12);
  return Buffer.concat([header, json, payload]);
}

test('entry-v0 historical: capture preserves input, payload, Solar and every metadata field except Expand code', () => {
  for (const { graph } of variants) {
    const meta = fixture(graph), input = encode(meta), saved = Buffer.from(input);
    const output = nearestReliefCapture(input, range);
    assert.deepEqual(input, saved);
    assert.deepEqual(output.subarray(0, 8), input.subarray(0, 8));
    assert.equal(output.readUInt32LE(12), payload.length);
    const size = output.readUInt32LE(8);
    assert.equal(output.length, 16 + size + payload.length);
    assert.deepEqual(output.subarray(16 + size), payload);
    const actual = JSON.parse(output.subarray(16, 16 + size));
    assert.equal(actual.manifest.stages[1].code, nearestReliefExpand(meta.manifest.stages[1].code, range));
    actual.manifest.stages[1].code = meta.manifest.stages[1].code;
    assert.deepEqual(actual, meta);
  }
});

test('entry-v0 historical: capture framing, metadata, stage ordering and source drift fail closed', () => {
  const bytes = encode(fixture());
  for (const input of [null, new Uint8Array(bytes), Buffer.alloc(15), Buffer.from(bytes).fill(0, 0, 8)]) {
    assert.throws(() => nearestReliefCapture(input, range), /Capture framing/);
  }
  const oversized = Buffer.from(bytes);
  oversized.writeUInt32LE(16 * 1024 * 1024 + 1, 8);
  for (const input of [bytes.subarray(0, -1), Buffer.concat([bytes, Buffer.alloc(1)]), oversized]) {
    assert.throws(() => nearestReliefCapture(input, range), /Capture extent/);
  }
  for (const mutate of [
    m => { m.qaDiagnostic = true; }, m => { m.schemaVersion = 2; }, m => { m.kind = 'other'; },
    m => { m.transport.plan.recordStride = 1024; }, m => { m.transport.passGrouping = 'separate'; },
    m => { delete m.transport; }, m => { m.validationErrors = ['poison']; },
    m => { delete m.validationErrors; }, m => { m.manifest.stages.pop(); },
    m => { m.manifest.stages.reverse(); }, m => { m.manifest.stages[1].entryPoint = 'other'; },
    m => { m.manifest.stages = null; },
  ]) {
    const meta = fixture(); mutate(meta);
    assert.throws(() => nearestReliefCapture(encode(meta), range), /Canonical dry capture required/);
  }
  const meta = fixture(); meta.manifest.stages[1].code += '\n// drift';
  assert.throws(() => nearestReliefCapture(encode(meta), range), /Audited single-ray Expand source required/);
});

// Selected rounded arithmetic controls, not a universal WGSL/compiler proof.
test('entry-v0 historical: F32 finite forward opposite-sign brackets do not interpolate below current t in selected controls', () => {
  const F = Math.fround;
  let cases = 0;
  for (const start of [0.01, 1, 1000, 1e7, 1e12 - 1e6]) {
    for (const delta of [0.001, 0.1, 10, 1e6]) {
      const t = F(start), tNext = F(t + F(delta));
      if (!(tNext > t)) continue;
      for (const a of [0.051, 1, 100, 1e7]) for (const b of [0.051, 1, 100, 1e7]) {
        for (const sign of [-1, 1]) {
          const f = F(sign * a), fNext = F(-sign * b);
          if (!(Math.abs(f) > Math.max(0.05, Math.abs(t) * 1e-6)
            && Math.abs(fNext) > Math.max(0.05, Math.abs(tNext) * 1e-6))) continue;
          const dt = F(tNext - t), denom = F(fNext - f);
          const correction = F(F(f * dt) / denom);
          assert.ok(correction <= 0);
          const hit = F(t - correction);
          assert.ok(Number.isFinite(hit) && hit >= t);
          assert.ok(Math.min(tNext, Math.max(F(0.01), hit)) >= t);
          assert.ok(F(Math.abs(f) * Math.abs(fNext)) > 0, 'same-sign magnitudes cannot underflow here');
          cases++;
        }
      }
    }
  }
  assert.ok(cases > 100);
});

test('entry-v0 historical: selected positive-rate nonnegative-domain steps are monotonic', () => {
  const F = Math.fround;
  for (const t of [F(0.01), F(1), F(1e7)]) for (const f of [F(-100), F(0.051), F(100)]) {
    for (const rate of [F(0.01), F(1), F(1e6)]) for (const domain of [F(0), F(1), F(1e6)]) {
      for (const factor of [F(1), F(1.5)]) {
        const step = Math.min(F(F(Math.abs(f) / rate) * factor), domain);
        const next = Math.min(F(t + step), F(1e12));
        assert.ok(step >= 0 && next >= t);
      }
    }
  }
});

const validator = process.env.AIR_WGSL_VALIDATOR || process.env.AIR_WGSL_VALIDATE
  || [fileURLToPath(new URL('../native/target/debug/wgsl-validate.exe', import.meta.url)),
    'C:/Users/f-sai/dev/gl/.air-agents/native-source-cargo-target-20261017/debug/wgsl-validate.exe',
    'C:/Users/f-sai/.codex/worktrees/rocket-world-release/gl/native/target/debug/wgsl-validate.exe']
    .find(path => existsSync(path));
for (const { name, source } of variants) {
  test(`actual Naga validates nearest ${name} Expand`, { skip: !validator || !existsSync(validator) }, () => {
    const result = spawnSync(validator, [], { input: nearestReliefExpand(source, range),
      encoding: 'utf8', windowsHide: true, timeout: 30000 });
    assert.ifError(result.error);
    assert.equal(result.status, 0, `${name}: ${result.stdout}${result.stderr}`);
  });
}
