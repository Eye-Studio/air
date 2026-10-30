import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { DIRECTIONAL_SHADOW_FUNNEL_WGSL } from '../tools/candidates/directional-shadow-funnel.mjs';

// Independent pre-funnel WGSL, never reconstructed from the candidate.
const ORIGINAL = `
fn directionalShadow(pos: vec3f, normal: vec3f, lightDir: vec3f, receiverIsGravityBody: f32) -> f32 {
  if (u.flags0.y < 0.5) { return 1.0; }
  let ro = pos + normal * 0.025 + lightDir * 0.002;
  if (u.flags0.z < 0.5) {
    for (var b = 0; b < boxCount(); b = b + 1) {
      let h = intersectBox(ro, lightDir, boxes[b]);
      if (h.t > 0.0) { return 0.0; }
    }
    for (var i = 0; i < sphereCount(); i = i + 1) {
      let s = spheres[i];
      if (receiverIsGravityBody > 0.5) {
        if (directionalSphereBlock(pos, lightDir, s.centerRadius.xyz, s.centerRadius.w)) { return 0.0; }
      } else {
        let tS = intersectSphere(ro, lightDir, s.centerRadius.xyz, s.centerRadius.w);
        if (tS > 0.0) { return 0.0; }
      }
    }
    if (receiverIsGravityBody < 0.5) {
      let tP = intersectGravityBody(ro, lightDir);
      if (tP > 0.0) { return 0.0; }
    }
    if (characterShadowBlocked(ro, lightDir, 1.0e20)) {
      return 0.0;
    }
    return 1.0;
  }
  if (u.flags0.z < 2.5) {
    var visibility = 0.0;
    var sampleCount = 10;
    let sunRadius = max(u.atmosphereParams.y, 0.00001);
    let basis = diskBasis(lightDir);
    let diskRight = basis[0];
    let diskUp = basis[1];
    for (var i = 0; i < 12; i = i + 1) {
      if (i >= sampleCount) { break; }
      var d: vec2f;
      let ds = diskSample(i);
      d = normalize(ds) * sqrt(length(ds));
      let dir = normalize(lightDir + (diskRight * d.x + diskUp * d.y) * sunRadius);
      let sampleRo = pos + normal * 0.025 + dir * 0.002;
      var blocked = false;
      for (var b = 0; b < boxCount(); b = b + 1) {
        let h = intersectBox(sampleRo, dir, boxes[b]);
        if (h.t > 0.015) { blocked = true; break; }
      }
      if (!blocked) {
        for (var sIdx = 0; sIdx < sphereCount(); sIdx = sIdx + 1) {
          let s = spheres[sIdx];
          if (receiverIsGravityBody > 0.5) {
            if (directionalSphereBlock(pos, dir, s.centerRadius.xyz, s.centerRadius.w)) { blocked = true; break; }
          } else {
            let tS = intersectSphere(sampleRo, dir, s.centerRadius.xyz, s.centerRadius.w);
            if (tS > 0.0) { blocked = true; break; }
          }
        }
      }
      if (!blocked && receiverIsGravityBody < 0.5) {
        let tP = intersectGravityBody(sampleRo, dir);
        if (tP > 0.0) { blocked = true; }
      }
      if (!blocked && characterShadowBlocked(sampleRo, dir, 1.0e20)) {
        blocked = true;
      }
      if (!blocked) { visibility = visibility + 1.0; }
    }
    return visibility / f32(sampleCount);
  }
  let sunRadius = max(u.atmosphereParams.y, 0.00001);
  var visibility = 1.0;
  var boxVisibility = 0.0;
  let basis = diskBasis(lightDir);
  let diskRight = basis[0];
  let diskUp = basis[1];
  for (var sampleIdx = 0; sampleIdx < 12; sampleIdx = sampleIdx + 1) {
    let ds = diskSample(sampleIdx);
    let d = normalize(ds) * sqrt(length(ds));
    let dir = normalize(lightDir + (diskRight * d.x + diskUp * d.y) * sunRadius);
    let sampleRo = pos + normal * 0.025 + dir * 0.002;
    var blocked = false;
    for (var b = 0; b < boxCount(); b = b + 1) {
      let h = intersectBox(sampleRo, dir, boxes[b]);
      if (h.t > 0.015) { blocked = true; break; }
    }
    if (!blocked) { boxVisibility = boxVisibility + 1.0; }
  }
  visibility = visibility * (boxVisibility / 12.0);
  if (visibility <= 0.001) { return 0.0; }
  for (var i = 0; i < sphereCount(); i = i + 1) {
    let s = spheres[i];
    let toSphere = s.centerRadius.xyz - ro;
    let dist = length(toSphere);
    let radius = s.centerRadius.w;
    if (dist < radius * 0.85) { continue; }
    let sphereDir = toSphere / dist;
    let forward = dot(sphereDir, lightDir);
    if (forward <= 0.0) { continue; }
    let blockerRadius = radius / max(dist, radius + 0.0001);
    let separation = sqrt(max(0.0, 2.0 * (1.0 - clamp(forward, -1.0, 1.0))));
    let inner = abs(blockerRadius - sunRadius);
    let outer = blockerRadius + sunRadius;
    let covered = 1.0 - smoothstep(inner, outer, separation);
    visibility = visibility * (1.0 - clamp(covered, 0.0, 1.0));
    if (visibility <= 0.001) { return 0.0; }
  }
  if (characterShadowBlocked(ro, lightDir, 1.0e20)) {
    return 0.0;
  }
  return clamp(visibility, 0.0, 1.0);
}
`;
const context = { window: {} };
vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/ray-shadow-directional.js', import.meta.url), 'utf8'), context);
const registered = context.window.EngineShaderChunks.webgpuRay.createRayShadowDirectionalWGSL();
const candidate = '\n' + DIRECTIONAL_SHADOW_FUNNEL_WGSL + '\n';
const tailMarker = '  let sunRadius = max(u.atmosphereParams.y, 0.00001);\n  var visibility = 1.0;';
const prefix = source => source.slice(0, source.indexOf(tailMarker));

test('independent analytic tail and entry guard/bias remain byte-identical; shared body site is unique', () => {
  assert.equal(registered, ORIGINAL, 'ordinary generator must retain the independent original exactly');
  assert.equal(candidate.slice(candidate.indexOf(tailMarker)), ORIGINAL.slice(ORIGINAL.indexOf(tailMarker)));
  const entryEnd = ORIGINAL.indexOf('  if (u.flags0.z < 0.5)');
  assert.equal(candidate.slice(0, entryEnd), ORIGINAL.slice(0, entryEnd));
  assert.equal((prefix(candidate).match(/intersectGravityBody\(/g) || []).length, 1);
  assert.equal((prefix(ORIGINAL).match(/intersectGravityBody\(/g) || []).length, 2);
  assert.match(candidate, /let hardShadow = u.flags0.z < 0.5;/);
  assert.match(candidate, /if \(u.flags0.z < 2.5\)/);
  assert.match(candidate, /select\(10, 1, hardShadow\)/);
  assert.match(candidate, /select\(0.015, 0.0, hardShadow\)/);
  assert.match(candidate, /if \(!hardShadow\) \{\s*var d: vec2f;/);
  assert.match(candidate, /if \(!hardShadow\) \{\s*sunRadius = max/);
  for (const expression of ['normalize(ds) * sqrt(length(ds))',
    'normalize(lightDir + (diskRight * d.x + diskUp * d.y) * sunRadius)',
    'pos + normal * 0.025 + dir * 0.002', 'visibility = visibility + 1.0',
    'return visibility / f32(sampleCount);']) {
    assert.ok(prefix(candidate).includes(expression));
    assert.ok(prefix(ORIGINAL).includes(expression));
  }
});

// Execute the actual WGSL control flow after a narrow syntax projection.
// Vector arithmetic and external geometry are modeled identically in both arms;
// this tests query ownership/order, NOT GPU arithmetic equivalence.
function controlFunction(source) {
  let body = prefix(source).replace(/fn directionalShadow\([^\n]+\) -> f32 \{/, 'function run(pos, normal, lightDir, receiverIsGravityBody) {');
  body = body.replace(/pos \+ normal \* 0\.025 \+ (lightDir|dir) \* 0\.002/g, 'bias(pos, normal, $1)')
    .replace(/normalize\(ds\) \* sqrt\(length\(ds\)\)/g, 'warp(ds)')
    .replace(/normalize\(lightDir \+ \(diskRight \* d.x \+ diskUp \* d.y\) \* sunRadius\)/g,
      'sampleDirection(lightDir, diskRight, diskUp, d, sunRadius)')
    .replace(/var d: vec2f;/g, 'var d;').replace(/vec3f\(0.0\)/g, '[0, 0, 0]');
  return body + 'return "analytic"; }';
}
const f = Math.fround;
function execute(source, { mode, receiver = 0, enabled = 1, box = [], sphere = [], body = -1, character = false,
  lightDir = [2, -0, 0.5] }) {
  const log = []; let bodyIndex = 0;
  const record = (kind, args, result) => { log.push([kind, ...args]); return result; };
  const env = { u: { flags0: { y: enabled, z: mode }, atmosphereParams: { y: 0.01 } },
    boxes: box, spheres: sphere.map((t, i) => ({ centerRadius: { xyz: [i, t, 0], w: t } })),
    select: (a, b, condition) => condition ? b : a, f32: f, max: Math.max,
    bias: (p, n, d) => p.map((v, i) => f(f(v + f(n[i] * f(.025))) + f(d[i] * f(.002)))),
    diskBasis: d => record('basis', [d], [[1, 0, 0], [0, 0, 1]]),
    diskSample: i => record('disk', [i], { x: f((i + 1) / 17), y: f((i + 2) / 19) }),
    warp: d => d,
    sampleDirection: (d, _right, _up, sample, radius) => [f(d[0] + f(sample.x * radius)), d[1], f(d[2] + f(sample.y * radius))],
    boxCount: () => box.length, sphereCount: () => sphere.length,
    intersectBox: (ro, rd, t) => record('box', [ro, rd, t], { t }),
    directionalSphereBlock: (pos, rd, center, radius) => record('directionalSphere', [pos, rd, center, radius], radius > 0),
    intersectSphere: (ro, rd, center, radius) => record('sphere', [ro, rd, center, radius], radius),
    intersectGravityBody: (ro, rd) => record('body', [ro, rd], Array.isArray(body) ? body[bodyIndex++] : body),
    characterShadowBlocked: (ro, rd, limit) => record('character', [ro, rd, limit], character),
  };
  vm.runInNewContext(controlFunction(source), env);
  const value = env.run([100, -12, .5], [.2, 1, -.3], lightDir, receiver);
  return { value: typeof value === 'number' ? f(value) : value, log };
}

test('actual hard/soft control flow matches original query order, guards and threshold boundaries', () => {
  const thresholds = [-1, -0, 0, 1e-8, f(.015) - 1e-9, f(.015), f(.015) + 1e-9, 1, NaN];
  const cases = [{}, { box: [-1, 1], sphere: [1] }, { sphere: [-1, 1] },
    { body: 1 }, { character: true }];
  for (const t of thresholds) cases.push({ box: [t] }, { sphere: [t] }, { body: t });
  for (const mode of [-Infinity, -1, -0, .499999, .5, 1, 2.499999, 2.5, Infinity, NaN]) {
    for (const receiver of [0, .5, 1, NaN]) for (const enabled of [0, 1]) for (const scenario of cases) {
      const input = { ...scenario, mode, receiver, enabled };
      assert.deepEqual(execute(candidate, input), execute(ORIGINAL, input), JSON.stringify(input));
    }
  }
});

test('hard rays remain unnormalized, disabled rays do no work, sampled rays accumulate all ten in order', () => {
  for (const lightDir of [[2, -0, .5], [0, 0, 0]]) {
    const hard = execute(candidate, { mode: 0, lightDir });
    assert.equal(hard.value, 1);
    assert.deepEqual(hard.log.map(call => call[0]), ['body', 'character']);
    assert.deepEqual(hard.log[0][2], lightDir);
  }
  assert.deepEqual(execute(candidate, { mode: 0, enabled: 0 }).log, []);
  const soft = execute(candidate, { mode: 1 });
  assert.equal(soft.value, 1);
  assert.deepEqual(soft.log.filter(call => call[0] === 'disk').map(call => call[1]), Array.from({ length: 10 }, (_, i) => i));
  assert.equal(soft.log.filter(call => call[0] === 'body').length, 10);
  for (let clear = 0; clear <= 10; clear++) {
    const input = { mode: 1, body: Array.from({ length: 10 }, (_, i) => i < clear ? -1 : 1) };
    const result = execute(candidate, input);
    assert.deepEqual(result, execute(ORIGINAL, input));
    assert.equal(result.value, f(clear / 10));
  }
});

const fallbackValidator = fileURLToPath(new URL('../../../native/target/debug/wgsl-validate.exe', new URL('../', import.meta.url)));
const validator = process.env.AIR_WGSL_VALIDATOR || (existsSync(fallbackValidator) ? fallbackValidator : null);
test('Naga validates old/new dry/wet clear/cloud Direct visibility, Glass and Specular solar assemblies', {
  skip: !validator,
}, async () => {
  for (const kind of ['direct', 'glass', 'specular']) {
    const { manifest, ray } = await loadRayTransport(kind);
    for (const primaryWater of [false, true]) for (const cloudTransport of [false, true]) {
      const family = kind[0].toUpperCase() + kind.slice(1);
      const graph = manifest[`build${family}TransportWGSL`](ray,
        { maxSpheres: 32, worldGeometry: true, globalRelief: true, primaryWater, cloudTransport });
      const source = graph.files[`${kind}-solar-${kind === 'direct' ? 'visibility' : 'lighting'}.wgsl`];
      assert.ok(source.includes(ORIGINAL.trim()), 'actual consumer must contain the original function');
      for (const input of [source, source.replace(ORIGINAL.trim(), candidate.trim())]) {
        const result = spawnSync(validator, [], { input, encoding: 'utf8', windowsHide: true, timeout: 30000 });
        assert.ifError(result.error);
        assert.equal(result.status, 0, `${kind}/water=${primaryWater}/cloud=${cloudTransport}: ${result.stdout}${result.stderr}`);
      }
    }
  }
});
