import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const scope = { window: {} };
for (const name of ['global-relief', 'ray-intersections'])
  vm.runInNewContext(readFileSync(new URL(`../shaders/webgpu/${name}.js`, import.meta.url), 'utf8'), scope);
const ray = scope.window.EngineShaderChunks.webgpuRay;
function functionBody(source, name) {
  const start = source.indexOf(`fn ${name}(`), open = source.indexOf('{', start);
  assert.ok(start >= 0);
  let end = open + 1, depth = 1;
  while (depth) {
    if (source[end] === '{') depth++;
    if (source[end] === '}') depth--;
    assert.ok(end++ < source.length);
  }
  return source.slice(open, end).replace('var out: GravityBodyHit;', 'var out = {};')
    .replaceAll(/\blet\b/g, 'const');
}

test('any-hit preserves the exact distance-query predicate across masks and thresholds', () => {
  let cases = 0, savedTraversals = 0;
  for (const globalRelief of [false, true]) {
    const source = ray.createRayIntersectionsWGSL({ globalRelief });
    const distance = functionBody(source, globalRelief ? 'intersectGravityBodyDistanceHit' : 'intersectGravityBodyHit');
    const occlusion = functionBody(source, 'gravityBodyOccluded');
    for (const enabled of [false, true]) for (const radius of [0, 6371000])
      for (const root of [-1, .005, .01, .01001, 4, 1e12])
        for (const near of [-1, .005, .01, 5]) for (const far of [-1, .01, 15])
          for (const mask of [0, 1, 2, 3]) for (const minT of [.0001, .01, .1])
            for (const terrain of [-1, .00005, .0001, .005, .01, .01001, 2]) {
              let traversals = 0;
              const context = {
                uGravityBodyRadius: () => radius, globalReliefEnabled: () => enabled,
                intersectGlobalReliefDistance: () => root,
                intersectGravityBodyShellRange: () => ({ x: near, y: far }),
                gravityBodySphereRootMasked: (_ro, _rd, t) => Boolean(mask & (t === far ? 2 : 1)),
                terrainExplicitRayMinT: () => minT,
                intersectTerrainPatch: () => { traversals++; return { x: terrain, yzw: [0, 1, 0] }; },
                vec3f: (...v) => v, vec4f: (x, yzw) => ({ x, yzw }),
                select: (a, b, condition) => condition ? b : a,
              };
              // Compile once per case context, then call both actual assembled bodies.
              const fn = new Function('context', `with(context) { return [function(ro,rd)${distance}, function(ro,rd)${occlusion}]; }`)(context);
              const expected = fn[0](0, 2).t > 0;
              traversals = 0;
              assert.equal(fn[1](0, 2), expected);
              if (radius && expected && traversals === 0) savedTraversals++;
              cases++;
            }
  }
  assert.ok(cases > 20000);
  assert.ok(savedTraversals > 1000, 'must exercise omitted explicit traversals');
});

test('worldless any-hit is a constant false without terrain dependencies', () => {
  for (const globalRelief of [false, true]) {
    const body = functionBody(ray.createRayIntersectionsWGSL({ worldGeometry: false, globalRelief }), 'gravityBodyOccluded');
    assert.equal(new Function(`return (function(ro,rd)${body})(0,1);`)(), false);
    assert.doesNotMatch(body, /intersect|terrain|globalRelief/);
  }
});
