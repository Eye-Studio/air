import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const context = { window: {} };
vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/ray-atmosphere.js', import.meta.url), 'utf8'), context);
const wgsl = context.window.EngineShaderChunks.webgpuRay.createRayAtmosphereWGSL();
const start = wgsl.indexOf('fn integrateAtmosphereSegment('), open = wgsl.indexOf('{', start);
const stop = wgsl.indexOf('  let betaR =', open);
assert.ok(start >= 0 && stop > open);
const rangeBody = wgsl.slice(open, stop).replace(/\blet\b/g, 'const');

function segment({ enabled = true, maxDist = 1000, traceBody = true, range = [0, 1000], body = 1000 } = {}) {
  let queries = 0;
  const scope = {
    u: { atmosphereParams: { z: enabled ? 1 : 0 }, atmosphereColor: { x: 1 }, sunDirIntensity: { xyz: 1 } },
    uCamPos: () => 1, uBodyCenter: () => 0, uGravityBodyRadius: () => 6371000,
    normalize: x => x, intersectGravityBodyShellRange: () => ({ x: range[0], y: range[1] }),
    intersectGravityBody: () => { queries++; return body; },
    BODY_ATMOSPHERE_THICKNESS: 100000, BODY_ATMOSPHERE_SCALE_HEIGHT: 8500, SURFACE_RAY_BIAS: 2,
    max: Math.max, min: Math.min, vec4f: () => 0,
  };
  vm.runInNewContext(`result=(function(rd,maxDist,traceBody)${rangeBody}return path; })(1,${maxDist},${traceBody});`, scope);
  return { path: scope.result, queries };
}

test('resolved primary segment retains the same extent without repeating the body query', () => {
  for (const range of [[0, 1000], [100, 900], [-500, 3000]]) {
    const normal = segment({ range }), known = segment({ range, traceBody: false });
    assert.equal(normal.path, known.path);
    assert.equal(normal.queries, 1);
    assert.equal(known.queries, 0);
  }
});

test('unknown/sky paths retain body clipping; invalid or absent air segments issue no body query', () => {
  assert.deepEqual(segment({ body: 250 }), { path: 250, queries: 1 });
  assert.deepEqual(segment({ body: 250, maxDist: -1 }), { path: 250, queries: 1 });
  assert.deepEqual(segment({ traceBody: false, body: 250 }), { path: 1000, queries: 0 });
  for (const options of [{ enabled: false }, { range: [1, -1] }, { range: [500, 1500], maxDist: 100 }])
    assert.deepEqual(segment(options), { path: 0, queries: 0 });
});

test('only the exact primary G-buffer entry opts into resolved segments', () => {
  const read = file => readFileSync(new URL(`../shaders/webgpu/${file}.js`, import.meta.url), 'utf8');
  assert.match(read('ray-effects-atmos-entry'), /applyProEffectsAtmos\(rd, hit, color, hit.t, true\)/);
  assert.match(read('ray-pro-effects'), /applyProEffectsAtmos\(rd, hit1, color, atmosphereDist, false\)/);
  assert.match(wgsl, /integrateAtmosphereSegment\(rd, maxDist, true\)/);
  assert.match(wgsl, /if \(!\(surfaceDist > 0.0\)\) \{ return vec4f\(0.0\); \}/);
});
