import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import vm from 'node:vm';

export function verifyOrbitalRenderDimensions({ringSource,physicsSource,shaderSource}){
  const context=vm.createContext({window:{}});
  vm.runInContext(ringSource,context);vm.runInContext(physicsSource,context);
  const ring=context.window.EngineRing,shell=context.window.EngineRingShell;
  const matches=[...shaderSource.matchAll(/fn orbitalRingTubeRadius\(\) -> f32\s*\{\s*return ([\d.]+);\s*\}/g)];
  assert.equal(matches.length,1,'orbital renderer must expose one explicit tube radius');
  assert.equal(+matches[0][1],ring.TUBE_RADIUS,'orbital render/spawn tube radius mismatch');
  assert.equal(+matches[0][1],shell.PRODUCTION_TUBE_RADIUS,'orbital render/Jolt tube radius mismatch');
  assert.equal(ring.ORBITAL_RING_ALTITUDE,shell.PRODUCTION_ALTITUDE,'orbital spawn/Jolt altitude mismatch');
  assert.match(shaderSource,/const ORBITAL_RIB_DEPTH: f32 = 0\.32;/,'rib depth must remain 0.32m');
  assert.match(shaderSource,/return orbitalRingTubeRadius\(\) - ORBITAL_RIB_DEPTH \* 0\.5;/,'rib impostor center must share physical beam depth');
  assert.match(shaderSource,/let inner = orbitalRingTubeRadius\(\) - ORBITAL_RIB_DEPTH;/);
  assert.equal((shaderSource.match(/let ra = orbitalRibCenterRadius\(\);/g)||[]).length,3,'all distant rib paths must share the beam center');
  assert.doesNotMatch(shaderSource,/orbitalRingTubeRadius\(\)\s*\*\s*0\.9/,'orbital geometry must not shrink relative to physics');
  return {radius:ring.TUBE_RADIUS,diameter:ring.TUBE_RADIUS*2};
}

export async function assertOrbitalRenderDimensions(root){
  const files=['engine/ring.js','engine/physics/ring-shell.js','shaders/webgpu/ray-intersections.js'];
  const [ringSource,physicsSource,shaderSource]=await Promise.all(files.map(file=>readFile(join(root,file),'utf8')));
  return verifyOrbitalRenderDimensions({ringSource,physicsSource,shaderSource});
}
