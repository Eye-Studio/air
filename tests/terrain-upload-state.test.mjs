import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const scope={window:{},Float32Array,Float64Array};
vm.runInNewContext(readFileSync(new URL('../engine/terrain/gpu-packet.js',import.meta.url),'utf8'),scope);
const api=scope.window.EngineTerrainGpuPacket;
const origin={x:1e12,y:2,z:3};
function patch(x=origin.x){
  return {grid:{cells:1,spacing:1,halfExtent:.5},mesh:{positions:new Float64Array(12)},
    frame:{origin:{x,y:2,z:3},east:{x:1,y:0,z:0},up:{x:0,y:1,z:0},south:{x:0,y:0,z:1}},
    body:{radius:6371000,center:{x:0,y:0,z:0}},verticalDatum:{input:'EGM2008',application:'radial'}};
}
const words=data=>Array.from(new Uint32Array(data.buffer,data.byteOffset,data.length));

test('static terrain sends once, rebases once per changed f32 header and returns to the original bytes',()=>{
  const state=api.createUploadState(),p=patch(),writes=[],write=data=>writes.push(data.slice());
  state.update(p,origin,0,write);
  for(let i=0;i<240;i++)state.update(p,{...origin},0,write);
  assert.equal(writes.length,1);assert.equal(state.stats().headerUploads,0);
  const moved={...origin,x:origin.x+5};state.update(p,moved,0,write);
  for(let i=0;i<240;i++)state.update(p,moved,0,write);
  assert.equal(writes.length,2);assert.equal(writes[1].byteLength,128);
  assert.deepEqual(words(writes[1]),words(api.pack(p,moved).subarray(0,32)));
  state.update(p,origin,0,write);assert.equal(writes.length,3);
  assert.deepEqual(words(writes[2]),words(writes[0].subarray(0,32)));
  state.update(p,origin,1,write);assert.equal(writes.length,4);
  assert.equal(state.stats().fullUploads,2);
});

test('failed header writes retry unchanged and invalid origins never become cached',()=>{
  const state=api.createUploadState(),p=patch();let calls=0;
  state.update(p,origin,0,()=>{});
  const moved={...origin,y:5};
  assert.throws(()=>state.update(p,moved,0,()=>{throw Error('queue failure');}),/queue failure/);
  assert.equal(state.stats().headerUploads,0);
  state.update(p,moved,0,()=>calls++);assert.equal(calls,1);
  state.update(p,moved,0,()=>calls++);assert.equal(calls,1);
  for(const bad of [null,{...origin,x:NaN},{...origin,y:1e40}])
    assert.throws(()=>state.update(p,bad,0,()=>calls++));
  assert.equal(calls,1);
});

test('f32-equivalent movement skips, signed zero remains byte-exact, disabled revision still publishes',()=>{
  const p=patch(),state=api.createUploadState();let writes=0;
  const base={...origin,y:2-2**24};state.update(p,base,0,()=>writes++);
  state.update(p,{...base,y:base.y-.1},0,()=>writes++);assert.equal(writes,1);
  state.update(p,{...base,y:base.y-2},0,()=>writes++);assert.equal(writes,2);
  const zero=patch(0),z=api.createUploadState(),data=[];
  zero.frame.origin.x=-0;z.update(zero,{x:0,y:2,z:3},0,d=>data.push(d.slice()));
  z.update(zero,{x:-0,y:2,z:3},0,d=>data.push(d.slice()));
  assert.equal(data.length,2);assert.equal(Object.is(data[0][10],-0),true);assert.equal(Object.is(data[1][10],0),true);
  const disabled=api.createUploadState();let count=0;
  disabled.update(null,null,0,()=>count++);
  for(let i=0;i<240;i++)disabled.update(null,null,0,()=>count++);
  assert.equal(count,1);disabled.update(null,null,1,()=>count++);assert.equal(count,2);
  disabled.update(p,origin,1,()=>count++);assert.equal(count,3);
  disabled.update(null,null,1,()=>count++);assert.equal(count,4);
  disabled.update(null,null,1,()=>count++);assert.equal(count,4);
  disabled.update(p,origin,1,()=>count++);
  disabled.update(patch(),origin,1,()=>count++);assert.equal(count,6);
});

test('atlas skips stable member headers but preserves directory offsets, membership and retries',()=>{
  const state=api.createCollectionUploadState(),a=patch(),b=patch(origin.x+4),writes=[];
  const write=(data,offset)=>writes.push({data:data.slice(),offset});
  state.update([a,b],origin,0,write);
  const full=writes[0].data;
  for(let i=0;i<240;i++)state.update([a,b],origin,0,write);
  assert.equal(writes.length,1);
  const moved={...origin,z:7};state.update([a,b],moved,0,write);
  assert.deepEqual(writes.slice(1).map(w=>w.offset),[full[8]*4,full[9]*4]);
  const expected=api.packCollection([a,b],moved);
  for(const w of writes.slice(1))assert.deepEqual(words(w.data),words(expected.subarray(w.offset/4,w.offset/4+32)));
  state.update([a,b],moved,0,write);assert.equal(writes.length,3);
  let attempts=0;
  assert.throws(()=>state.update([a,b],origin,0,(data,offset)=>{
    attempts++;if(attempts===2)throw Error('second member');write(data,offset);
  }),/second member/);
  const before=writes.length;state.update([a,b],origin,0,write);
  assert.equal(writes.length,before+1);assert.equal(writes.at(-1).offset,full[9]*4);
  state.update([b,a],origin,0,write);assert.equal(writes.at(-1).offset,0);
  assert.equal(state.stats().fullUploads,2);
});

test('callback-owned arrays cannot mutate the cached successful header',()=>{
  const state=api.createUploadState(),p=patch(),moved={...origin,y:4};let held,writes=0;
  state.update(p,origin,0,data=>{held=data;writes++;});held[10]=100;
  state.update(p,origin,0,()=>writes++);assert.equal(writes,1);
  state.update(p,moved,0,data=>{held=data;writes++;});held[11]=900;
  state.update(p,moved,0,()=>writes++);assert.equal(writes,2);
  state.update(p,origin,0,data=>{assert.equal(data[11],0);writes++;});assert.equal(writes,3);
});

test('failed first publication and empty/one/two atlas transitions retain correct storage',()=>{
  const state=api.createUploadState(),p=patch();let calls=0;
  assert.throws(()=>state.update(p,origin,0,()=>{throw Error('first write');}),/first write/);
  assert.equal(state.stats().fullUploads,0);
  state.update(p,origin,0,()=>calls++);assert.equal(calls,1);
  const atlas=api.createCollectionUploadState(),a=patch(),b=patch(origin.x+5),writes=[];
  for(const members of [[],[a],[a,b],[b],[]]){
    atlas.update(members,origin,0,(data,offset)=>writes.push({data:data.slice(),offset}));
    const n=writes.length;atlas.update(members,origin,0,()=>assert.fail('stable atlas wrote'));
    assert.equal(writes.length,n);assert.equal(writes.at(-1).offset,0);
    assert.deepEqual(words(writes.at(-1).data),words(members.length?api.packCollection(members,origin):api.packDisabled()));
  }
  assert.equal(atlas.stats().fullUploads,5);
});
