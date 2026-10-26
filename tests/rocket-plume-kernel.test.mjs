import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import init,{RocketPlumeState} from '../assets/physics/rocket-flight/rocket-flight.js';
import {createRocketPlumeKernel} from '../engine/effects/rocket-plume-kernel.mjs';
import {createRocketPlumeState} from '../engine/effects/rocket-plume-state.mjs';
await init({module_or_path:await readFile(new URL('../assets/physics/rocket-flight/rocket-flight_bg.wasm',import.meta.url))});
const config={nozzles:[[0,-22.5,0],[1,-22.5,2]],nominalThrustN:5500000};
const attitude={forward:{x:0,y:1,z:0},right:{x:1,y:0,z:0},up:{x:0,y:0,z:-1}};
function snapshot(air=1){const s=new Float64Array(20);s[0]=1;s[1]=10;s[2]=6371025;s[3]=-40;s[8]=1;s[11]=5500000;s[13]=1;s[14]=air;s[17]=Infinity;return s;}

test('actual WASM plume matches independent JS across air/vacuum/cutoff/ground/expiry',()=>{
  const actual=createRocketPlumeKernel(RocketPlumeState,config),reference=createRocketPlumeState(config);
  try{
    for(let i=0;i<100;i++){
      const s=snapshot(i<35?.8:0);s[2]+=i;s[5]=i*.5;if(i>=70){s[11]=0;s[13]=0;}
      const frame={snapshot:s,attitude,groundRadius:6371000,wind:[1,0,2]};
      actual.advance(.1,frame);reference.advance(.1,frame);
      const a=actual.particles([10,6371000,-40]),b=reference.particles([10,6371000,-40]);
      assert.equal(a.length,b.length);assert.deepEqual(actual.counts(),reference.counts());
      for(let j=0;j<a.length;j++){
        assert.equal(a[j].kind,b[j].kind);
        for(const key of ['position','color'])for(let k=0;k<3;k++)assert.ok(Math.abs(a[j][key][k]-b[j][key][k])<1e-8);
        for(const key of ['radius','opacity'])assert.ok(Math.abs(a[j][key]-b[j][key])<1e-12);
      }
    }
    assert.deepEqual(actual.particles([0,0,0]),[]);
  }finally{actual.dispose();}
});

test('WASM plume keeps bounded owned packets and rejects malformed frames before state mutation',()=>{
  const plume=createRocketPlumeKernel(RocketPlumeState,config);
  try{
    const s=snapshot();for(let i=0;i<100;i++)plume.advance(.25,{snapshot:s,attitude});
    assert.ok(plume.counts().smoke<=192);assert.equal(plume.counts().flame,32);
    const origin=[10,6371000,-40],before=plume.particles(origin);
    for(const dt of [1,NaN,-1])assert.throws(()=>plume.advance(dt,{snapshot:s,attitude}));
    assert.throws(()=>plume.advance(.1,{snapshot:s,attitude,wind:['0',0,0]}));
    const broken=s.slice();broken[2]=NaN;assert.throws(()=>plume.advance(.1,{snapshot:broken,attitude}));
    assert.deepEqual(plume.particles(origin),before);
    const owned=plume.particles(origin);owned[0].position.fill(999);
    assert.deepEqual(plume.particles(origin),before);
    plume.clear();assert.deepEqual(plume.counts(),{smoke:0,flame:0});
    s[1]=1.5e11;plume.advance(.01,{snapshot:s,attitude});
    assert.ok(plume.particles([1.5e11,6371025,-40]).every(p=>Math.abs(p.position[0])<10));
  }finally{plume.dispose();plume.dispose();}
  assert.throws(()=>plume.counts(),/disposed/);
  assert.throws(()=>createRocketPlumeKernel(undefined,config),/rebuild bindings/);
});

test('production web host uses and disposes shared Rust plume state',async()=>{
  const host=await readFile(new URL('../env/browser/rocket-world.mjs',import.meta.url),'utf8');
  assert.match(host,/plume=createRocketPlumeKernel\(RocketPlumeState/);
  assert.match(host,/plume\?\.dispose\(\)/);
});
