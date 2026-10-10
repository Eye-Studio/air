import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { buildRefitRayProbeSource } from '../qa/character-geometry-refit.mjs';

test('refit QA consumes exact shared triangle/BVH functions and guards rejected packets before reads',()=>{
  const window={};vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/ray-character.js',import.meta.url),'utf8'),{window});
  const shared=window.EngineShaderChunks.webgpuRay.createRayCharacterWGSL(),probe=buildRefitRayProbeSource(shared);
  const query=shared.slice(shared.indexOf('fn characterBvhQuery('),shared.indexOf('fn characterShadowHitDistance('));
  const triangle=shared.slice(shared.indexOf('fn intersectTriangle('),shared.indexOf('fn applyCharacterNormal('));
  assert.ok(probe.includes(query)&&probe.includes(triangle));
  const kernel=probe.slice(probe.indexOf('fn probeMain('));
  assert.ok(kernel.indexOf('if(frameFlag[0]!=0u)')<kernel.indexOf('characterBvhHit('));
  assert.doesNotMatch(probe,/capsule|sphere|characterBvhLineVisibility/);
  assert.throws(()=>buildRefitRayProbeSource('unrelated source'),/shared ray functions missing/);
});
