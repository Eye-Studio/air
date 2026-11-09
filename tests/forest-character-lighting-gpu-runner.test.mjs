import test from 'node:test';
import assert from 'node:assert/strict';
import {checkReadbacks} from '../tools/forest-character-lighting-gpu.mjs';
import {createLocalFogVolume,localFogTransmittance} from '../engine/world/local-fog-volume.mjs';

// Synthetic CPU inputs test the acceptance/rejection logic ONLY. They are not
// receipts, shader execution, or evidence that the actual GPU fixture passes.
function half(value){
 if(value===0)return 0;
 const sign=value<0?32768:0,v=Math.abs(value);let e=Math.floor(Math.log2(v)),m=Math.round((v/2**e-1)*1024);
 if(m===1024){e++;m=0;}return sign|((e+15)<<10)|m;
}
function fixture(){
 const volume=createLocalFogVolume({center:[0,0,4],radii:[6,6,6],visibilityMeters:5,visibilityTransmission:.2});
 const raw={};
 for(const name of ['direct','shadow','caster-omitted','fog','shadow-fog','receiver-omitted']){
  const color=Buffer.alloc(64*64*8),hit=Buffer.alloc(64*64*16),material=Buffer.alloc(64*64*8);
  for(let i=0;i<64*64;i++){
   const x=i%64,y=Math.floor(i/64),position=[4*(x+.5)/64-2,2-4*(y+.5)/64,4];
   let rgb=[6,5,4,3],h=[9,8,7,-2],m=[4,3,2,1];
   if(name!=='receiver-omitted'&&x>=8&&x<56&&y>=8&&y<56){
    const t=name.includes('fog')?localFogTransmittance(volume,position,[0,.6,-.8],1e9):1;
    const s=(name==='shadow'||name==='shadow-fog')&&x<32?0:1;
    rgb=[.5*s*t,.45*s*t,.4*s*t,2];h=[0,0,-1,Math.hypot(...position)];m=[0,0,18,-1];
   }
   for(let c=0;c<4;c++){color.writeUInt16LE(half(rgb[c]),i*8+c*2);hit.writeFloatLE(h[c],i*16+c*4);material.writeUInt16LE(half(m[c]),i*8+c*2);}
  }
  raw[name]={color,hit,material};
  if(['shadow','caster-omitted','shadow-fog'].includes(name)){
   const map=Buffer.alloc(128*128*4);for(let i=0;i<128*128;i++)map.writeFloatLE(i<(name==='caster-omitted'?10:20)?.5:1,i*4);
   raw[name].shadow=map;
  }
 }
 return raw;
}
test('offline GPU runner readback gates accept controlled synthetic CPU oracle',()=>{
 const result=checkReadbacks(fixture());
 assert.equal(result.receiverPixels,48*48);assert.ok(result.shadowWitnesses>=4&&result.litWitnesses>=4);
});
test('offline runner rejects omitted receiver, no-op shadow/fog, poisoned borders and unchanged caster map',()=>{
 for(const mutate of [
  x=>{x.direct=x['receiver-omitted'];},
  x=>{x.shadow.color=x.direct.color;},
  x=>{x.fog.color=x.direct.color;},
  x=>{x['caster-omitted'].color=x.shadow.color;},
  x=>{x.direct.color.writeUInt16LE(0,0);},
  x=>{x.direct.hit.writeFloatLE(NaN,12);},
  x=>{x['caster-omitted'].shadow=x.shadow.shadow;},
 ]){const raw=fixture();mutate(raw);assert.throws(()=>checkReadbacks(raw));}
});
