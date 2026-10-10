import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import vm from 'node:vm';

const context = { window: {} };
for (const path of ['ray-glass-transport-builder.js','ray-intersections.js','ray-atmosphere.js','ray-sky.js']) {
  vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/' + path, import.meta.url), 'utf8'), context);
}
const source = context.window.EngineShaderChunks.webgpuRay.createRayIntersectionsWGSL();
const range = name => context.window.EngineGlassTransportBuilder.functionRange(source, name).text;

test('boolean solar visibility preserves nearest terrain and root ownership bodies', () => {
  for (const [name, hash] of Object.entries({
    intersectGravityBodyHit: '70b693e3186064e9d1bc180c7c38c92806b134cedccb4cca5e3c55902368d241',
    intersectTerrainPatch: 'b11ea5d0af9ea0785536f97fa309d472b51b35b04b45c76fe178fdcdee96ba24',
    gravityBodySphereRootMasked: 'fa06a07e43e15998f22a104a7f2a84d0eb78e31962eb8e7b0969e89a13cc4940',
  })) assert.equal(createHash('sha256').update(range(name)).digest('hex'), hash, name);
  assert.match(context.window.EngineShaderChunks.webgpuRay.createRayAtmosphereWGSL(),
    /if \(gravityBodyOccludes\(pos \+ up \* SURFACE_RAY_BIAS, sunDir\)\)/);
  const sky = context.window.EngineShaderChunks.webgpuRay.createRaySkyWGSL();
  assert.match(sky, /let bodyBlocked = gravityBodyOccludes\(uCamPos\(\) \+ localUp \* SURFACE_RAY_BIAS, rd\);/);
  assert.match(sky, /let skyVisible = select\(1\.0, 0\.0, bodyBlocked\);/);
});

test('actual boolean branch body matches nearest-hit policy and skips only proven blocked rays', () => {
  const body = range('gravityBodyOccludes').replace(/^fn gravityBodyOccludes\(ro: vec3f, rd: vec3f\) -> bool/, 'function query(ro, rd)');
  let radius, roots, masks, terrain, reads;
  const env = {
    uGravityBodyRadius: () => radius,
    intersectGravityBodyShellRange: () => roots,
    gravityBodySphereRootMasked: (ro,rd,t) => t === roots.x ? masks[0] : masks[1],
    terrainExplicitRayMinT: () => 0.0001,
    intersectTerrainPatch: () => { reads++; return { x: terrain }; },
  };
  const query = vm.runInNewContext('(' + body + ')', env);
  for (radius of [0,0.49,0.5,6371000]) {
    for (const x of [-1,0,0.01,0.010001,4]) for (const y of [-1,0.01,0.010001,8]) {
      roots = {x,y};
      for (masks of [[false,false],[false,true],[true,false],[true,true]]) {
        if (x === y && masks[0] !== masks[1]) continue;
        for (terrain of [-1,0,0.000099,0.0001,0.000101,12]) {
          const sphere = x > 0.01 && !masks[0] ? x : y > 0.01 && !masks[1] ? y : -1;
          let nearest = sphere;
          if (terrain > 0.0001 && (nearest < 0 || terrain < nearest)) nearest = terrain;
          reads = 0;
          assert.equal(query({},{}), radius >= 0.5 && nearest > 0);
          assert.equal(reads, radius < 0.5 || sphere > 0 ? 0 : 1);
        }
      }
    }
  }
});
