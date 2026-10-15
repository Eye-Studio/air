import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import initJolt from 'jolt-physics';

const root = fileURLToPath(new URL('../../', import.meta.url));
const wasm = await import(pathToFileURL(resolve(root,'pkg/physics_wasm.js')));
await wasm.default({module_or_path:readFileSync(resolve(root,'pkg/physics_wasm_bg.wasm'))});
for (const center of [{x:0,y:-6371000,z:0},{x:1.5e11,y:-7e10,z:9e10}]) {
  const context=vm.createContext({window:{},console,Math});
  for (const file of ['engine/ring.js','engine/physics/ring-shell.js','engine/body-physics.js',
    'engine/physics/orbital-mesh.js','engine/physics/jolt-body.js','engine/physics/engine.js']) {
    vm.runInContext(readFileSync(resolve(root,file),'utf8'),context);
  }
  const api=context.window;
  api.EngineRingShell.tessellateRingShellMesh=()=>{throw new Error('Legacy JS geometry was used');};
  const engine=api.EnginePhysics.createPhysicsEngine({maxSpheres:32,floatsPerSphere:10,useWasmBodyPhysics:true,
    loadWasmModule:async()=>({...wasm,default:async()=>{}}),loadJoltModule:async()=>({default:initJolt})});
  assert.equal(await engine.loadJolt(),true);
  assert.equal(engine.getStatus().backend,'jolt');
  const oldView=engine.wasm.bufferView;
  engine.wasm.memory.grow(1);
  assert.equal(oldView.byteLength,0,'force the real production memory-growth path');
  const ring=api.EngineRing.createOrbitalRing({center,radius:6371000,mass:5.9722e24});
  const player={pos:api.EngineRing.spawnInside(ring,0.36),vel:{x:0,y:0,z:0},radius:0.36,mass:1,restitution:0,friction:0.85};
  const up=p=>{const x=p.x-center.x,y=p.y-center.y,z=p.z-center.z,l=Math.hypot(x,y,z);return{x:x/l,y:y/l,z:z/l};};
  let delta={deltaVx:0,deltaVy:0,deltaVz:0};
  const ctrl={applyLocomotion:()=>delta,isGrounded:false};
  const args={player,spheres:[player],playerIndex:0,playerCtrl:ctrl,sceneObjects:[],bodyCenter:center,
    bodyRadius:6371000,flatGravity:false,getBodyUp:up,orbitalRing:ring,dt:1/60,g:9.81};
  let maxGap=0,grounded=0;
  const ownedAdapter=engine.jolt.body;
  try {
    for(let i=0;i<240;i++){args.playerUp=up(player.pos);engine.stepPlayer(args);}
    for(let i=0;i<2400;i++){
      const a=api.EngineRingShell.ringAngle(ring,player.pos),tx=-Math.sin(a),tz=Math.cos(a);
      const speed=player.vel.x*tx+player.vel.z*tz;
      delta={deltaVx:tx*(8-speed),deltaVy:0,deltaVz:tz*(8-speed)};
      args.dt=[1/120,1/60,1/30][i%3];args.playerUp=up(player.pos);
      const result=engine.stepPlayer(args);
      assert.equal(result.backendUsed,'jolt');assert.equal(result.ringCollisionOwner,'jolt');
      if(result.playerGrounded)grounded++;
      const gap=ring.tubeRadius-api.EngineRingShell.tubeDistance(ring,player.pos)-player.radius;
      assert.ok(Number.isFinite(gap));maxGap=Math.max(maxGap,Math.abs(gap));
      assert.equal(engine.wasm.bufferView.buffer,engine.wasm.memory.buffer);
    }
    assert.equal(grounded,2400);assert.ok(maxGap<=0.005,`unchanged gate ${maxGap}`);
    console.log(JSON.stringify({center,maxGap,grounded,geometry:'shared Rust WASM via production physics facade',scope:'real Jolt/optimized web WASM; not rendered browser/GPU/FPS acceptance'}));
  } finally {engine.dispose();engine.dispose();}
  assert.equal(engine.getStatus().backend,'disposed');
  assert.equal(engine.wasm.bufferView,null);assert.equal(engine.jolt.body,null);
  assert.throws(()=>engine.stepPlayer(args),/disposed/);
  assert.equal(ownedAdapter.ready,false);
  assert.throws(()=>ownedAdapter.stepBody(args),/disposed/);
}
