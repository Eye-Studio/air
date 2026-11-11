import assert from 'node:assert/strict';

// Exact half encodings for this fixture's small authored palette only.
const half=new Map([[0,0],[.25,0x3400],[.5,0x3800],[.75,0x3a00],[1,0x3c00],[2,0x4000],
  [4,0x4400],[8,0x4800],[-1,0xbc00]]);
export function seedDirectLocalEmitterRecords(manifest){
  assert.equal(manifest.entryPoint,'directMain');assert.equal(manifest.primaryWater,false);
  assert.equal(manifest.bytesPerPixel,16);assert.equal(manifest.layouts.DirectCompactPixel.stride,16);
  const fields=manifest.layouts.DirectCompactPixel.members;
  assert.equal(fields.find(f=>f.name==='color').offset,0);assert.equal(fields.find(f=>f.name==='solarVisibility').offset,12);
  const data=new Float32Array(64*4),h0=new Float32Array(64*4),h1=new Uint16Array(64*4),h2=new Uint16Array(64*4),h3=new Uint16Array(64*4);
  const activeLeaves=[];
  const setHalf=(array,index,values)=>values.forEach((v,k)=>{assert.ok(half.has(v));array[index+k]=half.get(v);});
  for(let i=0;i<64;i++){
    const k=i%16,miss=k===2||k===7,ring=k===8||k===11;
    data.set([91+i,92+i,93+i,.375+i/256],i*4);
    h0.set([0,k===9?-1:1,0,miss?-1:4],i*4);
    setHalf(h1,i*4,k===13?[.75,.5,.25,0]:[.25,.5,.75,0]);
    setHalf(h2,i*4,[.5,k===1?2:0,ring?4:k===5?2:k===6?1:0,-1]);
    activeLeaves.push(miss||ring?0:1);
  }
  return {data,stride:16,wet:false,family:'direct',colorOffset:0,colorOffsets:[0],leafCapacity:1,activeLeaves,
    gbuffer:[{format:'rgba32float',data:h0},{format:'rgba16float',data:h1},
      {format:'rgba16float',data:h2},{format:'rgba16float',data:h3}]};
}
