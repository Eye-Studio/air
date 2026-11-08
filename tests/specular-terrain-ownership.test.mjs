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
import { ownedTerrainExpand, ownedTerrainCapture } from '../tools/specular-terrain-ownership.mjs';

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
const query = '  let terrainMinT = terrainExplicitRayMinT(ro);\n  let terrain = intersectTerrainPatch(ro, rd, terrainMinT, 1.0e12);\n';
const guard = '  if (uGravityBodyRadius() < 0.5) { return out; }';
const early = `
  if (terrain.x > terrainMinT && terrainOwnsPrefix(ro, rd, terrain.x)) {
    out.t = terrain.x; out.isTerrain = 1.0; out.normal = terrain.yzw;
    return out;
  }`;

test('entry-v0 historical: three pinned sources change only the hit wrapper and append three ownership helpers', () => {
  assert.equal(new Set(variants.map(v => v.source)).size, 3);
  for (const { name, source, hash } of variants) {
    assert.equal(createHash('sha256').update(source).digest('hex'), hash, name);
    const candidate = ownedTerrainExpand(source, range);
    const old = range(source, 'intersectGravityBodyHit'), changed = range(candidate, 'intersectGravityBodyHit');
    const expected = old.text.replace(query, '').replace(guard, guard + '\n' + query + early);
    assert.equal(changed.text, expected);
    const restoredPrefix = candidate.slice(0, changed.start) + old.text + candidate.slice(changed.end);
    assert.ok(restoredPrefix.startsWith(source), `${name}: every original source byte outside wrapper retained`);
    const appended = restoredPrefix.slice(source.length);
    assert.deepEqual([...appended.matchAll(/\bfn\s+(\w+)\s*\(/g)].map(m => m[1]),
      ['terrainOwnedMaxAbs', 'terrainOwnsPrefixAt', 'terrainOwnsPrefix']);
    for (const match of source.matchAll(/\bfn\s+(\w+)\s*\(/g)) {
      if (match[1] !== 'intersectGravityBodyHit') {
        assert.equal(fn(candidate, match[1]), fn(source, match[1]), `${name}: ${match[1]}`);
      }
    }
    assert.equal((candidate.match(/\bfn\s+intersectGravityBodyDistanceHit\s*\(/g) || []).length,
      (source.match(/\bfn\s+intersectGravityBodyDistanceHit\s*\(/g) || []).length);
    assert.doesNotMatch(candidate, /reliefNearestLimit|queueReliefCached/);
  }
});

test('entry-v0 historical: exact terrain query is hoisted once after radius guard, with strict floor and unchanged fallback', () => {
  for (const { source } of variants) {
    const candidate = ownedTerrainExpand(source, range), body = fn(candidate, 'intersectGravityBodyHit');
    assert.equal(body.split(query).length, 2);
    assert.ok(body.includes(guard + '\n' + query + early));
    assert.ok(body.indexOf(early) < body.indexOf('let usesGlobalRelief = globalReliefEnabled();'));
    for (const fragment of ['intersectGlobalRelief(ro, rd, 0.01, 1.0e12)',
      'relief.x > 0.01 && !gravityBodySphereRootMasked(ro, rd, relief.x)',
      'range.x > 0.01 && !gravityBodySphereRootMasked(ro, rd, range.x)',
      'range.y > 0.01 && !gravityBodySphereRootMasked(ro, rd, range.y)',
      'terrain.x > terrainMinT && (bestT < 0.0 || terrain.x < bestT)']) assert.ok(body.includes(fragment), fragment);
    assert.equal(fn(candidate, 'terrainExplicitRayMinT'), fn(source, 'terrainExplicitRayMinT'));
    assert.ok(fn(candidate, 'terrainExplicitRayMinT').includes('return max(1.0e-4, scale * 1.0e-6);'));
  }
});

test('entry-v0 historical: source guard contract uses bounded finite geometry, same base and existing atlas validation', () => {
  const candidate = ownedTerrainExpand(variants[0].source, range);
  const component = fn(candidate, 'terrainOwnsPrefixAt'), prefix = fn(candidate, 'terrainOwnsPrefix');
  for (const fragment of ['if (!terrainPatchPayloadOkAt(base)) { return false; }',
    'all(abs(ro) <= vec3f(1e6))', 'all(abs(delta) <= vec3f(1e6))',
    'all(abs(origin) <= vec3f(1e6))', 'all(abs(center) <= vec3f(1e8))',
    'all(abs(east) <= vec3f(2.0))', 'all(abs(up) <= vec3f(2.0))', 'all(abs(south) <= vec3f(2.0))',
    'if (!all(abs(bounds) <= vec4f(1e6))) { return false; }',
    'terrainOwnedMaxAbs(ro) + terrainOwnedMaxAbs(delta) + terrainOwnedMaxAbs(origin)',
    'let margin = max(1.0, localScale * 1e-4);',
    'terrainOwnedMaxAbs(ro) + terrainOwnedMaxAbs(delta) + terrainOwnedMaxAbs(center)',
    'let hemisphereMargin = bodyScale * 1e-4;',
    'let local0 = sceneToTerrainLocalAt(base, ro);', 'let local1 = sceneToTerrainLocalAt(base, end);',
    'dot(ro - center, up) > hemisphereMargin && dot(end - center, up) > hemisphereMargin']) {
    assert.ok(component.includes(fragment), fragment);
  }
  assert.ok(prefix.includes('if (!(t > 0.0 && t < 1e6)) { return false; }'));
  assert.ok(prefix.includes('if (!terrainAtlasActive()) { return terrainOwnsPrefixAt(0, ro, delta); }'));
  assert.ok(prefix.includes('let base = terrainAtlasPatchBase(p);'));
  assert.ok(prefix.includes('if (base >= 0 && terrainOwnsPrefixAt(base, ro, delta)) { return true; }'));
  assert.ok(fn(candidate, 'terrainAtlasPatchBase').includes('if (!terrainPatchPayloadOkAt(base)) { return -1; }'));
  assert.ok(fn(candidate, 'terrainAtlasPatchBase').includes('> used) { return -1; }'));
});

// Independent selected CPU/f32 controls. These do not execute WGSL and are not a portable certificate.
const F = Math.fround;
const add = (a, b) => a.map((x, i) => F(x + b[i]));
const sub = (a, b) => a.map((x, i) => F(x - b[i]));
const mul = (a, t) => a.map(x => F(x * t));
const dot = (a, b) => F(F(F(a[0] * b[0]) + F(a[1] * b[1])) + F(a[2] * b[2]));
const maxabs = a => Math.max(...a.map(Math.abs));
const scale = (...vectors) => Math.max(1, vectors.map(maxabs).reduce((a, b) => F(a + b), 0));
const patch = (overrides = {}) => ({ payloadOk: true, origin: [0, 0, 0], east: [1, 0, 0],
  up: [0, 1, 0], south: [0, 0, 1], bounds: [-100, 100, -100, 100], ...overrides });
function certificate(p, ro, rd, t, center = [0, -10000, 0]) {
  if (!(t > 0 && t < 1e6) || !p.payloadOk) return false;
  const delta = mul(rd, t);
  for (const [v, limit] of [[ro, 1e6], [delta, 1e6], [p.origin, 1e6], [center, 1e8],
    [p.east, 2], [p.up, 2], [p.south, 2], [p.bounds, 1e6]]) {
    if (!v.every(x => Math.abs(x) <= limit)) return false;
  }
  const end = add(ro, delta), m = Math.max(1, F(scale(ro, delta, p.origin) * F(1e-4)));
  for (const [axis, lo, hi] of [[p.east, p.bounds[0], p.bounds[1]], [p.south, p.bounds[2], p.bounds[3]]]) {
    const a = dot(sub(ro, p.origin), axis), b = dot(sub(end, p.origin), axis);
    if (!(Math.min(a, b) > F(lo + m) && Math.max(a, b) < F(hi - m))) return false;
  }
  const h = F(scale(ro, delta, center) * F(1e-4));
  return dot(sub(ro, center), p.up) > h && dot(sub(end, center), p.up) > h;
}
function actualMask(p, ro, rd, t, center = [0, -10000, 0]) {
  if (t <= 0.01) return true;
  const pos = add(ro, mul(rd, t)), local = sub(pos, p.origin), radial = sub(pos, center);
  const length = F(Math.sqrt(dot(radial, radial))), normalized = radial.map(x => F(x / length));
  return p.payloadOk && dot(normalized, p.up) > 0
    && dot(local, p.east) >= p.bounds[0] && dot(local, p.east) <= p.bounds[1]
    && dot(local, p.south) >= p.bounds[2] && dot(local, p.south) <= p.bounds[3];
}

test('entry-v0 historical: selected f32 certified prefixes satisfy separately evaluated normalized mask at sampled parameters', () => {
  const fixtures = [
    [patch(), [0, 0, 0], [1, 0, 0], 50, [0, -10000, 0]],
    [patch(), [0, 0, 0], [-1, 0.5, 0.25], 50, [0, -10000, 0]],
    [patch({ origin: [900000, 900000, 0], east: [1, -1, 0], up: [0, 0, 1],
      south: [0.5, 0.5, 0], bounds: [-1000, 1000, -1000, 1000] }),
    [900000, 900000, 10000], [1, -1, 0], 100, [0, 0, 0]],
    [patch(), [0, 0, 0], [0, 0, 0], 1, [0, -1e8, 0]],
  ];
  let samples = 0;
  for (const [p, ro, rd, t, center] of fixtures) {
    assert.equal(certificate(p, ro, rd, t, center), true);
    for (let i = 0; i <= 256; i++) {
      assert.equal(actualMask(p, ro, rd, F(t * i / 256), center), true);
      samples++;
    }
  }
  assert.equal(samples, 1028);
});

test('entry-v0 historical: rectangle margins, hemisphere crossings and cancellation reject conservatively in selected controls', () => {
  for (const x of [-100, -99, 99, 100]) {
    assert.equal(certificate(patch(), [x, 0, 0], [0, 0, 0], 1), false);
  }
  assert.equal(certificate(patch(), [98, 0, 0], [0, 0, 0], 1), true);
  assert.equal(certificate(patch(), [0, 10, 0], [0, -20, 0], 1, [0, 0, 0]), false);
  assert.equal(certificate(patch(), [0, 0, 0], [0, 0, 0], 1, [0, 0, 0]), false);
  assert.equal(certificate(patch({ up: [1, -1, 0] }), [900000, 900000, 0],
    [0, 0, 0], 1, [0, 0, 0]), false);
  assert.equal(certificate(patch({ up: [0, 0, 0] }), [0, 0, 0], [0, 0, 0], 1), false);
});

test('entry-v0 historical: two endpoint-owning components separated by a gap cannot jointly certify a prefix', () => {
  const patches = [patch({ bounds: [-100, -10, -100, 100] }), patch({ bounds: [10, 100, -100, 100] })];
  const ro = [-50, 0, 0], rd = [1, 0, 0], t = 100;
  assert.equal(actualMask(patches[0], ro, rd, 1), true);
  assert.equal(actualMask(patches[1], ro, rd, t), true);
  assert.equal(patches.some(p => actualMask(p, ro, rd, 50)), false);
  assert.equal(patches.some(p => certificate(p, ro, rd, t)), false);
});

test('entry-v0 historical: invalid headers/payloads, nonfinite geometry and range guard violations fall back in CPU controls', () => {
  const invalid = [patch({ payloadOk: false }), patch({ bounds: [100, -100, -100, 100] })];
  for (const field of ['origin', 'east', 'up', 'south', 'bounds']) {
    for (const value of [NaN, Infinity, -Infinity]) {
      const p = patch(); p[field] = [...p[field]]; p[field][0] = value; invalid.push(p);
    }
  }
  for (const p of invalid) assert.equal(certificate(p, [0, 0, 0], [1, 0, 0], 1), false);
  for (const t of [NaN, Infinity, -1, 0, 1e6]) assert.equal(certificate(patch(), [0, 0, 0], [1, 0, 0], t), false);
  for (const [ro, rd, center] of [[[1000001, 0, 0], [0, 0, 0], [0, -10000, 0]],
    [[0, 0, 0], [1000001, 0, 0], [0, -10000, 0]], [[0, 0, 0], [1, 0, 0], [0, -100000001, 0]],
    [[NaN, 0, 0], [1, 0, 0], [0, -10000, 0]]]) {
    assert.equal(certificate(patch(), ro, rd, 1, center), false);
  }
});

test('entry-v0 historical: strict position-scaled terrain floor, root self threshold and ties preserve selected distance controls', () => {
  const floor = ro => Math.max(F(1e-4), F(Math.max(1, maxabs(ro)) * F(1e-6)));
  for (const ro of [[0, 0, 0], [100000, 0, 0], [1000000, 0, 0]]) {
    const minT = floor(ro);
    assert.equal(minT > 0, true);
    for (const tP of [F(minT / 2), minT, F(minT * 2), F(10)]) {
      for (const root of [-1, 0, 0.01, tP, F(tP + 1)]) {
        const owned = tP > minT;
        const mask = t => owned && t <= tP;
        const sphereT = root > 0.01 && !mask(root) ? root : -1;
        const original = tP > minT && (sphereT < 0 || tP < sphereT) ? tP : sphereT;
        const candidate = owned ? tP : original;
        assert.equal(candidate, original);
      }
    }
    if (ro[0] >= 100000) assert.ok(minT > 0.01);
  }
});

const ids = ['specularPrepare', 'specularExpand', 'specularLighting', 'specularSolarLighting', 'specularCompose'];
const files = ['specular-prepare.wgsl', 'specular-expand.wgsl', 'specular-lighting.wgsl',
  'specular-solar-lighting.wgsl', 'specular-compose.wgsl'];
const payload = Buffer.from(Array.from({ length: 4099 }, (_, i) => (i * 73 + (i >> 8)) & 255));
function fixture(graph = variants[0].graph) {
  return { schemaVersion: 1, kind: 'single-frame-specular-capture', validationErrors: [],
    transport: { plan: { recordStride: 384 }, passGrouping: 'grouped' }, retainedSettings: { frame: 217 },
    manifest: { stages: ids.map((id, i) => ({ id, entryPoint: 'specularMain', code: graph.files[files[i]] })) } };
}
function encode(meta) {
  const json = Buffer.from(JSON.stringify(meta)), header = Buffer.alloc(16);
  header.write('AIRSPC01'); header.writeUInt32LE(json.length, 8); header.writeUInt32LE(payload.length, 12);
  return Buffer.concat([header, json, payload]);
}

test('entry-v0 historical: refactored capture preserves input, full payload and every field except Expand code', () => {
  for (const { graph } of variants) {
    const meta = fixture(graph), input = encode(meta), saved = Buffer.from(input);
    const output = ownedTerrainCapture(input, range), size = output.readUInt32LE(8);
    assert.deepEqual(input, saved);
    assert.deepEqual(output.subarray(0, 8), input.subarray(0, 8));
    assert.equal(output.readUInt32LE(12), payload.length);
    assert.equal(output.length, 16 + size + payload.length);
    assert.deepEqual(output.subarray(16 + size), payload);
    const actual = JSON.parse(output.subarray(16, 16 + size));
    assert.equal(actual.manifest.stages[1].code, ownedTerrainExpand(meta.manifest.stages[1].code, range));
    actual.manifest.stages[1].code = meta.manifest.stages[1].code;
    assert.deepEqual(actual, meta);
  }
});

test('entry-v0 historical: source drift, reinjection, boundary drift and bad capture admission fail closed', () => {
  for (const { source } of variants) {
    for (const input of [null, '', source + '\n', ownedTerrainExpand(source, range)]) {
      assert.throws(() => ownedTerrainExpand(input, () => assert.fail('range called on source drift')),
        /Audited single-ray Expand source required/);
    }
    for (const anchor of [query, guard]) {
      assert.throws(() => ownedTerrainExpand(source, (s, name) => ({
        ...range(s, name), text: range(s, name).text.replace(anchor, ''),
      })), /Body ownership boundary changed/);
    }
  }
  const bytes = encode(fixture()), malformed = Buffer.from(bytes); malformed[16] = 0;
  const rejected = [null, Buffer.alloc(15), bytes.subarray(0, -1), malformed, encode(null)];
  for (const mutate of [m => { m.qaDiagnostic = true; }, m => { m.transport.plan.recordStride = 1024; },
    m => { m.manifest.stages.reverse(); }, m => { m.manifest.stages[1] = null; },
    m => { m.validationErrors = ['poison']; }]) {
    const meta = fixture(); mutate(meta); rejected.push(encode(meta));
  }
  for (const input of rejected) {
    let calls = 0;
    assert.throws(() => ownedTerrainCapture(input, () => { calls++; return {}; }));
    assert.equal(calls, 0);
  }
});

const validator = process.env.AIR_WGSL_VALIDATOR || process.env.AIR_WGSL_VALIDATE
  || [fileURLToPath(new URL('../native/target/debug/wgsl-validate.exe', import.meta.url)),
    'C:/Users/f-sai/dev/gl/.air-agents/native-source-cargo-target-20261017/debug/wgsl-validate.exe',
    'C:/Users/f-sai/.codex/worktrees/rocket-world-release/gl/native/target/debug/wgsl-validate.exe']
    .find(path => existsSync(path));
for (const { name, source } of variants) {
  test(`actual Naga validates terrain-ownership ${name} Expand`, { skip: !validator || !existsSync(validator) }, () => {
    const result = spawnSync(validator, [], { input: ownedTerrainExpand(source, range),
      encoding: 'utf8', windowsHide: true, timeout: 30000 });
    assert.ifError(result.error);
    assert.equal(result.status, 0, `${name}: ${result.stdout}${result.stderr}`);
  });
}
