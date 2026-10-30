import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createResumableGlobalReliefSource } from '../tools/candidates/resumable-global-relief.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';
const { manifest, ray, builder } = await loadRayTransport('specular');
const graph = manifest.buildSpecularTransportWGSL(ray,
  { maxSpheres: 32, worldGeometry: true, globalRelief: true, primaryWater: false });
const source = graph.files['specular-expand.wgsl'];
const candidate = createResumableGlobalReliefSource(source, builder.functionRange);
const fn = (text, name) => builder.functionRange(text, name).text;

function javascript(text, name, args) {
  const body = fn(text, name).slice(fn(text, name).indexOf('{'))
    .replace(/\b(var|let) (\w+): (f32|i32|bool)/g, '$1 $2')
    .replace(/\b(\d+)u\b/g, '$1').replace('var state = initial;', 'var state = structuredClone(initial);');
  return new Function('env', ...args, `with(env) ${body}`);
}
const baseline = javascript(source, 'intersectGlobalReliefDistance', ['ro', 'rd', 'minT', 'maxT']);
const begin = javascript(candidate, 'beginGlobalReliefTrace', ['ro', 'rd', 'minT', 'maxT']);
const advance = javascript(candidate, 'advanceGlobalReliefTrace', ['initial', 'ro', 'rd']);
function environment({ field = () => 1, version = 3, enabled = true, shell = [0, 100], cap = .001 } = {}) {
  const samples = [];
  return { samples, env: {
    structuredClone, GlobalReliefCursor: () => ({ iteration: 0 }),
    globalReliefEnabled: () => enabled, uGravityBodyRadius: () => 100000,
    globalRelief: [version, 1, 2, 2, 0, 100, 1],
    intersectGravityBodyShellRange: () => ({ x: shell[0], y: shell[1] }),
    uCamPos: () => 0, uBodyCenter: () => -1, uCameraHeight: () => 0,
    normalize: () => 1, cross: () => 0, length: Math.abs, u32: Math.trunc,
    min: Math.min, max: Math.max, abs: Math.abs, sqrt: Math.sqrt,
    clamp: (x, a, b) => Math.max(a, Math.min(b, x)), select: (a, b, c) => c ? b : a,
    GLOBAL_RELIEF_MAX_STEPS: 192, GLOBAL_RELIEF_OVERRELAX: 1.5,
    globalReliefTraceSample: p => { samples.push(p); return { x: field(p), y: 1, z: cap, w: 0 }; },
  } };
}

test('derived source changes only the pinned scalar function and introduces no resources', () => {
  const block = candidate.slice(candidate.indexOf('struct GlobalReliefCursor'),
    builder.functionRange(candidate, 'intersectGlobalReliefDistance').end);
  assert.equal(candidate.replace(block, fn(source, 'intersectGlobalReliefDistance')), source);
  assert.doesNotMatch(block, /@binding|var<storage|atomic|texture/);
  assert.throws(() => createResumableGlobalReliefSource(candidate, builder.functionRange), /Unmodified/);
  assert.throws(() => createResumableGlobalReliefSource(source.replace('tExit - 1.0e-12', 'tExit - 0.1'), builder.functionRange), /drift/);
});

test('one-step continuation preserves canonical samples/roots across arbitrary yields and budgets', () => {
  const cases = [{ enabled: false }, { shell: [-2, -1] }, { rd: 0 }, { field: () => .01 },
    { field: t => 1 - t, cap: 1e30 }, { field: t => 1 - 2 * t, cap: 1e30 },
    { field: t => Math.sin(t * 30) + .2, cap: .1 }, { shell: [0, .012] },
    { version: 1 }, { version: 2 }, { version: 3 }, { version: 4 }];
  for (const config of cases) for (const quantum of [1, 7, 32, 128]) {
    const old = environment(config), current = environment(config), rd = config.rd ?? 1;
    const root = baseline(old.env, 0, rd, .01, 1e12);
    let state = begin(current.env, 0, rd, .01, 1e12), steps = 0;
    while (state.status === 0) {
      for (let i = 0; i < quantum && state.status === 0; i++) {
        state = advance(current.env, state, 0, rd);
        assert.ok(++steps <= 1025, 'bounded continuation must terminate');
      }
      state = structuredClone(state); // A yield must retain retry and trace certificates.
    }
    assert.equal(state.result, root);
    assert.deepEqual(current.samples, old.samples);
    assert.deepEqual(advance(current.env, state, 0, rd), state, 'terminal states are idempotent');
  }
});

const validator = process.env.AIR_WGSL_VALIDATOR;
test('complete resumable Expand passes real Naga, not runtime/performance acceptance', {
  skip: !validator || !existsSync(validator) ? 'AIR_WGSL_VALIDATOR unavailable' : false,
}, () => {
  const result = spawnSync(validator, [], { input: candidate, encoding: 'utf8', windowsHide: true, timeout: 30000 });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stdout + result.stderr);
});
