import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const context = { window: {} };
vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/ray-scene.js', import.meta.url), 'utf8'), context);
const source = context.window.EngineShaderChunks.webgpuRay.createRaySceneWGSL();
const hoopGuard = '(skipRing < 0.5 || skipRing > 1.5) && uGravityBodyRadius() > 0.5';
const glassGuard = 'skipRing < 0.5 && uGravityBodyRadius() > 0.5';
vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/ray-shading.js', import.meta.url), 'utf8'), context);
const shading = context.window.EngineShaderChunks.webgpuRay.createRayShadingWGSL();

function assertGlassWrapperContract(shader) {
  const wrappers = [...shader.matchAll(/fn resolveSceneHit\(ro: vec3f, rd: vec3f, skipRing: f32\) -> Hit \{([^}]*)\}/g)];
  assert.equal(wrappers.length, 1);
  const body = wrappers[0][1].replace(/\/\/[^\n]*/g, '').replace(/\s+/g, ' ').trim();
  assert.equal(body, 'let exclusion = select(skipRing, ORBITAL_GLASS_ONLY_SKIP, skipRing == 1.0); return traceSceneEx(ro, rd, exclusion);');
}

const hoopBody = `    let tHoop = intersectOrbitalHoops(ro, rd);
    if (tHoop > 0.0 && (hit.t < 0.0 || tHoop < hit.t)) {
      hit.t = tHoop;
      hit.normal = orbitalHoopNormalAt(ro + rd * tHoop, rd);
      hit.color = vec3f(0.34, 0.46, 0.58);
      hit.reflectivity = 0.22;
      hit.roughness = 0.16;
      hit.emission = 0.035;
      hit.isGravityBody = 0.0;
      hit.isCharacter = 0.0;
      hit.isRing = 0.0;
      hit.uv = vec2f(0.0);
      hit.sphereId = -1.0;
    }`;
const glassBody = `    let tRing = intersectOrbitalTube(ro, rd);
    if (tRing > 0.0 && (hit.t < 0.0 || tRing < hit.t)) {
      hit.t = tRing;
      hit.normal = orbitalTubeNormalAt(ro + rd * tRing, rd);
      hit.color = vec3f(0.96, 0.985, 1.0);
      hit.reflectivity = 0.08;
      hit.roughness = 0.008;
      hit.emission = 0.0;
      hit.isGravityBody = 0.0;
      hit.isCharacter = 0.0;
      hit.isRing = 1.0;
      hit.uv = vec2f(0.0);
      hit.sphereId = -1.0;
    }`;

function assertSceneContract(shader) {
  assert.match(shader, /const ORBITAL_GLASS_ONLY_SKIP: f32 = 2\.0;/);
  const orbitalBlocks = `  if (${hoopGuard}) {\n${hoopBody}\n  }\n  if (${glassGuard}) {\n${glassBody}\n  }`;
  assert.ok(shader.includes(orbitalBlocks), 'independent guards, nearest-hit policy and materials must remain exact');
  for (const name of ['intersectOrbitalHoops', 'intersectOrbitalTube']) {
    assert.equal(shader.split(`${name}(ro, rd)`).length - 1, 1, `${name} must not be duplicated`);
  }
  assert.match(shader, /var hit = traceOpaqueSceneEx\(ro, rd, skipRing\);/);
  assert.match(shader, /return traceSceneEx\(ro, rd, 0\.0\);/);
}

test('scene exposes glass-only skip with independent guards and exact retained hit materials', () => {
  assertSceneContract(source);
});

test('only the orbital glass wrapper remaps legacy mode 1; direct scene queries retain skip-both', () => {
  // resolveSceneHit is the glass-only policy boundary, not a new traceSceneEx policy.
  assertGlassWrapperContract(shading);
  assertSceneContract(source);
  assert.doesNotMatch(source, /select\(skipRing, ORBITAL_GLASS_ONLY_SKIP/);
  const mode = Number(source.match(/const ORBITAL_GLASS_ONLY_SKIP: f32 = ([\d.]+);/)[1]);
  const selection = shading.match(/let exclusion = select\((skipRing), (ORBITAL_GLASS_ONLY_SKIP), (skipRing == 1\.0)\);/);
  assert.ok(selection);
  // Scalar routing check only, not WGSL execution or a visibility simulation.
  const condition = new Function('skipRing', `return ${selection[3]};`);
  for (const input of [-1, 0, 0.5, 0.999999, 1, 1.000001, 1.5, 2, 3]) {
    assert.equal(condition(input) ? mode : input, input === 1 ? 2 : input);
  }
});

test('wrapper routing negative controls reject broad remapping, swapped select and bypass', () => {
  for (const [before, after] of [
    ['skipRing == 1.0', 'skipRing >= 1.0'],
    ['select(skipRing, ORBITAL_GLASS_ONLY_SKIP,', 'select(ORBITAL_GLASS_ONLY_SKIP, skipRing,'],
    ['return traceSceneEx(ro, rd, exclusion);', 'return traceSceneEx(ro, rd, skipRing);'],
  ]) {
    const mutated = shading.replace(before, after);
    assert.notEqual(mutated, shading);
    assert.throws(() => assertGlassWrapperContract(mutated), assert.AssertionError);
  }
});

test('source admission predicates retain exact mode and gravity threshold ranges', () => {
  assertSceneContract(source);
  // Evaluate only the asserted scalar predicates, not intersections or GPU visibility.
  const predicates = [...source.matchAll(/if \(([^\n]+)\) \{\n    let t(?:Hoop|Ring) = intersectOrbital/g)]
    .map(match => new Function('skipRing', 'radius', `return ${match[1].replace('uGravityBodyRadius()', 'radius')};`));
  assert.equal(predicates.length, 2);
  for (const [mode, expected] of [
    [-1, [true, true]], [0, [true, true]], [0.499999, [true, true]],
    [0.5, [false, false]], [1, [false, false]], [1.5, [false, false]],
    [1.500001, [true, false]], [2, [true, false]], [3, [true, false]],
  ]) {
    for (const radius of [0, 0.5, 0.500001, 6371000]) {
      assert.deepEqual(predicates.map(predicate => predicate(mode, radius)),
        radius > 0.5 ? expected : [false, false], `mode=${mode}, radius=${radius}`);
    }
  }
});

test('negative controls reject merged guards, threshold drift, lost blockers and changed materials', () => {
  for (const [before, after] of [
    [hoopGuard, glassGuard],
    [hoopGuard, '(skipRing < 0.5 || skipRing >= 1.5) && uGravityBodyRadius() > 0.5'],
    [hoopGuard, '(skipRing < 0.5 || skipRing > 1.5) || uGravityBodyRadius() > 0.5'],
    [`if (${glassGuard}) {\n${glassBody}`, `if (${hoopGuard}) {\n${glassBody}`],
    ['hit.reflectivity = 0.22;', 'hit.reflectivity = 0.0;'],
    ['hit.reflectivity = 0.08;', 'hit.reflectivity = 0.04;'],
    ['tHoop < hit.t', 'tHoop > hit.t'],
    ['const ORBITAL_GLASS_ONLY_SKIP: f32 = 2.0;', 'const ORBITAL_GLASS_ONLY_SKIP: f32 = 1.0;'],
  ]) {
    const mutated = source.replace(before, after);
    assert.notEqual(mutated, source);
    assert.throws(() => assertSceneContract(mutated), assert.AssertionError);
  }
});


