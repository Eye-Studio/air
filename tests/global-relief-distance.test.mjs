import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const scope = { window: {} };
for (const name of ['global-relief', 'ray-intersections'])
  vm.runInNewContext(readFileSync(new URL(`../shaders/webgpu/${name}.js`, import.meta.url), 'utf8'), scope);
const ray = scope.window.EngineShaderChunks.webgpuRay;
const source = ray.createRayIntersectionsWGSL({ globalRelief: true });
function body(name) {
  const start = source.indexOf(`fn ${name}(`), open = source.indexOf('{', start);
  assert.ok(start >= 0);
  let end = open + 1, depth = 1;
  while (depth) {
    if (source[end] === '{') depth++;
    if (source[end] === '}') depth--;
    assert.ok(end++ < source.length);
  }
  return source.slice(open, end);
}

test('distance-only body query preserves nearest root, masking and explicit terrain without normals', () => {
  for (const global of [false, true]) for (const masked of [false, true])
    for (const root of [-1, .005, 4, 12]) for (const terrain of [-1, 2, 8]) {
      let normalQueries = 0;
      const context = {
        uGravityBodyRadius: () => 6371000, globalReliefEnabled: () => global,
        intersectGlobalRelief: () => { normalQueries++; return { x: root, yzw: [1, 0, 0] }; },
        intersectGlobalReliefDistance: () => root,
        intersectGravityBodyShellRange: () => ({ x: 5, y: 15 }),
        gravityBodySphereRootMasked: () => masked,
        terrainExplicitRayMinT: () => .01,
        intersectTerrainPatch: () => ({ x: terrain, yzw: [0, 1, 0] }),
        vec3f: (...v) => v,
        vec4f: (x, yzw) => ({ x, yzw }),
        select: (a, b, condition) => condition ? b : a,
      };
      for (const name of ['intersectGravityBodyHit', 'intersectGravityBodyDistanceHit']) {
        const js = body(name).replace('var out: GravityBodyHit;', 'var out = {};')
          .replaceAll(/\blet\b/g, 'const');
        vm.runInNewContext(`result = (function(ro, rd) ${js})(0, 1);`, context);
        if (name === 'intersectGravityBodyHit') context.expected = context.result.t;
        else assert.equal(context.result.t, context.expected);
      }
      assert.equal(normalQueries, global ? 1 : 0);
    }
  assert.match(body('intersectGravityBody'), /intersectGravityBodyDistanceHit/);
  assert.doesNotMatch(body('intersectGlobalReliefDistance'), /globalReliefNormal/);
  assert.match(body('intersectGlobalRelief'), /globalReliefNormal/);
});

test('disabled/worldless variants retain the original cheap body-distance wrapper', () => {
  for (const options of [{}, { worldGeometry: false, globalRelief: true }]) {
    const wgsl = ray.createRayIntersectionsWGSL(options);
    assert.doesNotMatch(wgsl, /fn intersectGravityBodyDistanceHit/);
    assert.match(wgsl, /return intersectGravityBodyHit\(ro, rd\).t;/);
  }
});
