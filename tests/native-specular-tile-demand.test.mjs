import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { compactDrySpecular } from '../native/tools/compact-dry-specular.mjs';

const h=await loadRayTransport('specular');
const params={maxSpheres:32,worldGeometry:false,primaryWater:false,lineLighting:true,
  globalSupportStep:false,dryWaterSource:true};
const graph=compactDrySpecular(h.manifest.buildSpecularTransportWGSL(
  h.manifest.createRuntimeRaySourceProvider(h.ray),params),{params,builder:h.builder});
const layouts=graph.manifest.layouts;
const member=(type,name)=>{const field=layouts[type].members.find(v=>v.name===name);assert.ok(field);return field;};
const stride=layouts.SpecularCompactPixel.stride;
const flagOffset=member('SpecularCompactPixel','isSpecular').offset/4;
const reflectionOffset=(member('SpecularCompactPixel','base').offset+member('SpecularStageBase','applyReflection').offset)/4;
const fn=(file,name)=>h.builder.functionRange(graph.files[file],name).text;
const main=fn('specular-expand.wgsl','specularMain');
const gate=main.match(/if \((specularStageRecords\[recordIndex\]\.isSpecular[^\n]+?)\) \{ return; \}/)[1];
const rejected=new Function('s','r','return '+gate.replaceAll('specularStageRecords[recordIndex].isSpecular','s')
  .replaceAll('specularStageRecords[recordIndex].base.applyReflection','r')+';');
const active=(s,r)=>!rejected(s,r);
const tileIndex=fn('specular-expand.wgsl','glassTileRecordIndex').match(/return ([^;]+);/)[1];
const index=new Function('x','y','width','return '+tileIndex.replaceAll('gid.y','y')
  .replaceAll('gid.x','x').replaceAll('glassTile.extent.x','width')+';');
const words=stride/4;
const owner=Object.freeze({token:Object.freeze({}),stride,capacityBytes:128*128*stride});
function records(width,height,choose) {
  const values=new Float32Array(owner.capacityBytes/4);values.fill(NaN);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const [s,r]=choose(x,y);const base=index(x,y,width)*words;
    values[base+flagOffset]=s;values[base+reflectionOffset]=r;
  }
  return values;
}
// CPU specification for the future indirect owner, not a performance candidate.
// Invocation order is irrelevant: atomic stores write identical dimensions.
function dispatch(args,values,tile,view,currentOwner=owner) {
  args.fill(0); // exact12-byte per-use reset, including failed admission
  const valid=[tile.x,tile.y,tile.width,tile.height,view.width,view.height].every(Number.isSafeInteger)
    && currentOwner.token===owner.token&&currentOwner.stride===256
    && tile.width>0&&tile.height>0&&tile.width<=128&&tile.height<=128
    && tile.x>=0&&tile.y>=0&&tile.x+tile.width<=view.width&&tile.y+tile.height<=view.height
    && tile.width*tile.height*stride<=currentOwner.capacityBytes
    && tile.width*tile.height*words<=values.length;
  if(!valid)return {kind:'fallback',dense:['Prepare','Expand','Local','Solar','Compose']};
  for(let y=0;y<tile.height;y++)for(let x=0;x<tile.width;x++){
    const base=index(x,y,tile.width)*words;
    if(active(values[base+flagOffset],values[base+reflectionOffset])){
      args.set([Math.ceil(tile.width/8),Math.ceil(tile.height/8),1]);
    }
  }
  return {kind:'indirect',dense:['Prepare','Compose'],indirect:['Expand','Local','Solar'],args:[...args]};
}
const view={width:610,height:1356};
const tile={x:512,y:1280,width:98,height:76};

test('actual compact graph shares the exact canonical gate for all three demand consumers',()=>{
  assert.equal(stride,256);assert.equal(flagOffset,0);assert.equal(reflectionOffset,4);
  for(const file of ['specular-expand.wgsl','specular-lighting.wgsl','specular-solar-lighting.wgsl']){
    assert.ok(fn(file,'specularMain').includes(`if (${gate}) { return; }`),file);
  }
  const prepare=fn('specular-prepare.wgsl','specularMain');
  assert.match(prepare,/specularStageRecords\[recordIndex\].isSpecular = continuation.isSpecular;/);
  assert.match(prepare,/specularStageRecords\[recordIndex\].base = continuation.base;/);
  assert.ok(!prepare.includes(`if (${gate}) { return; }`),'Prepare remains dense before demand');
  assert.doesNotMatch(fn('specular-compose.wgsl','specularMain'),new RegExp('if \\('+gate.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'\\)'));
  assert.equal(index(0,1,98),98,'partial tile pitch is98, not128');
  assert.equal(active(NaN,1),true,'NaN must retain canonical any-work behavior');
});

test('zero, full, single-last-pixel and partial98x76 tiles produce exact indirect dimensions',()=>{
  const args=new Uint32Array(3);
  assert.deepEqual(dispatch(args,records(98,76,()=>[0,0]),tile,view).args,[0,0,0]);
  assert.deepEqual(dispatch(args,records(98,76,()=>[1,1]),tile,view).args,[13,10,1]);
  assert.deepEqual(dispatch(args,records(98,76,(x,y)=>x===97&&y===75?[.5,.5]:[0,0]),tile,view).args,[13,10,1]);
  assert.deepEqual(dispatch(args,records(98,76,(x,y)=>x===0&&y===1?[NaN,1]:[0,0]),tile,view).args,[13,10,1]);
  const full={x:0,y:0,width:128,height:128};
  assert.deepEqual(dispatch(args,records(128,128,()=>[1,1]),full,view).args,[16,16,1]);
  // Unused capacity remains NaN: scanning a128pitch/full allocation would spuriously set demand.
  assert.deepEqual(dispatch(args,records(98,76,()=>[0,1]),tile,view).args,[0,0,0]);
});

test('frame, tile and stereo view reuse reset all12 argument bytes without a static tile mask',()=>{
  const args=new Uint32Array(3);args.fill(0xffffffff);
  const yes=records(98,76,()=>[1,1]),no=records(98,76,()=>[0,0]);
  assert.deepEqual(dispatch(args,yes,tile,view).args,[13,10,1]);
  assert.deepEqual(dispatch(args,no,tile,view).args,[0,0,0]); // next frame same tile
  const other={x:0,y:0,width:61,height:33},rightEye={width:305,height:678,offsetX:305};
  assert.deepEqual(dispatch(args,records(61,33,()=>[1,1]),other,rightEye).args,[8,5,1]);
  assert.deepEqual(dispatch(args,records(61,33,()=>[0,0]),other,{...rightEye,offsetX:0}).args,[0,0,0]);
  assert.deepEqual(dispatch(args,yes,tile,view).args,[13,10,1]); // changed per-frame flags admit work again
});

test('stale owner, capacity, dimensions and short inputs preserve canonical dense fallback',()=>{
  const args=new Uint32Array(3),values=records(98,76,()=>[0,0]);
  for(const [t,v,o,data] of [
    [tile,view,{...owner,token:Object.freeze({})},values],
    [tile,view,{...owner,capacityBytes:1},values],
    [tile,view,{...owner,stride:384},values],
    [{...tile,x:NaN},view,owner,values],
    [{...tile,width:129},view,owner,values],
    [{...tile,width:0},view,owner,values],
    [tile,{width:609,height:1356},owner,values],
    [tile,view,owner,new Float32Array(1)],
  ]){
    args.set([16,16,1]);
    assert.deepEqual(dispatch(args,data,t,v,o),{kind:'fallback',dense:['Prepare','Expand','Local','Solar','Compose']});
    assert.deepEqual([...args],[0,0,0]);
  }
});
