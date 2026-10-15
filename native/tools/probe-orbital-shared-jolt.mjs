import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import initJolt from 'jolt-physics';

const bindings = createRequire(import.meta.url)(resolve(process.argv[2]));
const sourceRoot = resolve(process.argv[3]);
const Jolt = await initJolt();
for (const center of [{x:0,y:-6371000,z:0},{x:1.5e11,y:-7e10,z:9e10}]) {
  const context = vm.createContext({window:{},console,Math});
  for (const file of ['engine/ring.js','engine/physics/ring-shell.js','engine/physics/jolt-body.js']) {
    vm.runInContext(readFileSync(resolve(sourceRoot,file),'utf8'),context);
  }
  const api = context.window;
  let meshCalls = 0;
  api.EngineRingShell.tessellateRingShellMesh = (ring,range,anchor) => {
    for (const i of [range.i0,range.i1]) assert.ok(Number.isInteger(i) && i>=-2147483648 && i<=2147483647);
    const mesh = new bindings.OrbitalShellMesh(ring.majorRadius,ring.tubeRadius,
      ring.center.x-anchor.x,ring.center.y-anchor.y,ring.center.z-anchor.z,range.i0,range.i1);
    meshCalls++;
    try { return {positions:mesh.positions(),indices:mesh.indices()}; } finally { mesh.free(); }
  };
  const ring = api.EngineRing.createOrbitalRing({center,radius:6371000,mass:5.9722e24});
  const player = {pos:api.EngineRing.spawnInside(ring,0.36),vel:{x:0,y:0,z:0},radius:0.36,mass:1,restitution:0,friction:0.85};
  const up = p => {
    const x=p.x-center.x,y=p.y-center.y,z=p.z-center.z,l=Math.hypot(x,y,z);
    return {x:x/l,y:y/l,z:z/l};
  };
  const args = {player,spheres:[player],playerIndex:0,sceneObjects:[],bodyCenter:center,
    bodyRadius:6371000,flatGravity:false,getBodyUp:up,orbitalRing:ring,dt:1/60,g:9.81,
    locoDelta:{deltaVx:0,deltaVy:0,deltaVz:0}};
  const adapter=api.EngineJoltBody.createJoltBodyAdapter(Jolt);
  let maxGap=0,grounded=0;
  try {
    for(let i=0;i<240;i++){args.playerUp=up(player.pos);adapter.stepBody(args);}
    for(let i=0;i<2400;i++){
      const a=api.EngineRingShell.ringAngle(ring,player.pos),tx=-Math.sin(a),tz=Math.cos(a);
      const speed=player.vel.x*tx+player.vel.z*tz;
      args.locoDelta={deltaVx:tx*(8-speed),deltaVy:0,deltaVz:tz*(8-speed)};
      args.dt=[1/120,1/60,1/30][i%3];args.playerUp=up(player.pos);
      const result=adapter.stepBody(args);
      assert.equal(result.backend,'jolt');assert.equal(result.shellOwned,true);
      if(result.grounded)grounded++;
      const gap=ring.tubeRadius-api.EngineRingShell.tubeDistance(ring,player.pos)-player.radius;
      assert.ok(Number.isFinite(gap));maxGap=Math.max(maxGap,Math.abs(gap));
    }
    assert.ok(meshCalls>1,'exercise shared-WASM geometry on real patch rebuilds');
    assert.equal(grounded,2400);
    assert.ok(maxGap<=0.005,`unchanged 5mm gate: ${maxGap}`);
    assert.equal(adapter.getStats().shellCreateFailures,0);
    console.log(JSON.stringify({center,maxGap,grounded,meshCalls,scope:'shared Rust WASM geometry + production JS Jolt adapter; not browser host/image acceptance'}));
  } finally {adapter.destroy();}
}
