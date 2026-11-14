import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { compactDrySpecular } from '../native/tools/compact-dry-specular.mjs';

// All sources/layouts are assembled in memory: no generated checkout snapshots.
const h=await loadRayTransport('specular');
const params={maxSpheres:32,worldGeometry:false,primaryWater:false,lineLighting:true,
  globalSupportStep:false,dryWaterSource:true};
const graph=compactDrySpecular(h.manifest.buildSpecularTransportWGSL(
  h.manifest.createRuntimeRaySourceProvider(h.ray),params),{params,builder:h.builder});
const layouts=graph.manifest.layouts;
function field(type,path) {
  let offset=0;
  for(const name of path.split('.')) {
    const member=layouts[type].members.find(v=>v.name===name);assert.ok(member,`${type}.${name}`);
    offset+=member.offset;type=member.type;
  }
  assert.equal(type,'f32');return offset;
}
const stride=layouts.SpecularCompactPixel.stride;
const offsets=['isSpecular','base.applyReflection','leaf.hit.t'].map(path=>field('SpecularCompactPixel',path));
const fn=(source,name)=>h.builder.functionRange(source,name).text;
const main=fn(graph.files['specular-lighting.wgsl'],'specularMain');
const indexSource=fn(graph.files['specular-lighting.wgsl'],'glassTileRecordIndex');
const expression=indexSource.match(/return ([^;]+);/)[1]
  .replaceAll('gid.y','y').replaceAll('gid.x','x').replaceAll('glassTile.extent.x','width');
const recordIndex=new Function('x','y','width',`return ${expression};`);
const early=main.match(/if \((specularStageRecords\[recordIndex\]\.isSpecular[^\n]+?)\) \{ return; \}/)[1];
const earlyReturn=new Function('isSpecular','applyReflection','return '+early
  .replaceAll('specularStageRecords[recordIndex].isSpecular','isSpecular')
  .replaceAll('specularStageRecords[recordIndex].base.applyReflection','applyReflection')+';');
const geActive=(s,r)=>s>=.5&&r>=.5;
const active=(s,r)=>!earlyReturn(s,r); // exact canonical shader gate, including invalid words
const empty=()=>({pixels:0,active:0,hit:0,sky:0,nonfinite:0,activeNonfiniteHit:0});
function accumulate(out,s,r,t) {
  out.pixels++;
  const enabled=active(s,r);
  if(!Number.isFinite(s)||!Number.isFinite(r)||(enabled&&!Number.isFinite(t)))out.nonfinite++;
  if(!enabled)return;
  out.active++;
  if(!Number.isFinite(t)){out.activeNonfiniteHit++;return;}
  if(t<0)out.sky++;else out.hit++;
}
// Invalid flags are diagnostic inputs, not production-admitted shader values.
const cases=[[0,1,1],[1,0,1],[1,1,2],[1,1,-1],[.5,.5,-0],
  [NaN,1,1],[1,Infinity,1],[1,1,NaN]];

test('compact256 scalar offsets are derived through actual dependent typed layouts',()=>{
  assert.equal(stride,256);assert.deepEqual(offsets,[0,16,112]);
  assert.equal(graph.manifest.bytesPerPixel,stride);
  assert.match(main,/let recordIndex = glassTileRecordIndex\(gid\);/);
  assert.match(indexSource,/return gid.y \* glassTile.extent.x \+ gid.x;/);
  assert.equal(recordIndex(0,1,98),98);
  assert.notEqual(recordIndex(0,1,98),128,'right partial tile does not use allocation pitch');
});

test('density uses exact shader gate; >= gates are equivalent only for ordered values',()=>{
  const below=new Float32Array(new Uint32Array([0x3effffff]).buffer)[0];
  for(const s of [-1,-0,0,below,.5,1])for(const r of [-1,0,below,.5,1]) {
    assert.equal(active(s,r),geActive(s,r));
  }
  assert.equal(geActive(NaN,1),false);
  assert.equal(active(NaN,1),true);
  assert.equal(earlyReturn(NaN,1),false,'NaN shader gate would enter: must report invalid input separately');
  assert.equal(active(1,Infinity),true,'ordered gate is not a finiteness check');
  const leaf=fn(graph.files['specular-lighting.wgsl'],'specularLightLeaf');
  const solar=fn(graph.files['specular-solar-lighting.wgsl'],'specularSolarLight');
  assert.match(leaf,/if \(leaf.hit.t < 0.0\) \{ return vec3f\(0.0\); \}/);
  assert.match(solar,/sky = leaf.hit.t < 0.0;/);
  assert.equal(-0<0,false,'zero/negative-zero takes non-sky shader path');
});

test('55 tightly packed partial tiles cover610x1356 once and count exact synthetic density',()=>{
  const width=610,height=1356,edge=graph.manifest.tileABI.defaultExtent[0];
  assert.equal(edge,128);
  const coverage=new Uint8Array(width*height), expected=empty(),actual=empty();
  const edges={right:empty(),bottom:empty(),corner:empty()};
  const scratch=new Float32Array(edge*edge*stride/4);
  const wordOffsets=offsets.map(v=>v/4), words=stride/4;
  let tiles=0,last;
  for(let oy=0;oy<height;oy+=edge)for(let ox=0;ox<width;ox+=edge){
    const tw=Math.min(edge,width-ox),th=Math.min(edge,height-oy);
    tiles++;last=[ox,oy,tw,th];scratch.fill(NaN); // poison unused allocation tail
    for(let y=0;y<th;y++)for(let x=0;x<tw;x++){
      const global=(oy+y)*width+ox+x;
      assert.equal(coverage[global],0);coverage[global]++;
      const tuple=cases[global%cases.length];
      const index=recordIndex(x,y,tw);assert.ok(index<tw*th);
      tuple.forEach((v,i)=>{scratch[index*words+wordOffsets[i]]=v;});
      accumulate(expected,...tuple);
    }
    // Read only valid tile extent; never scan the entire128x128 allocation.
    for(let y=0;y<th;y++)for(let x=0;x<tw;x++){
      const base=recordIndex(x,y,tw)*words;
      const tuple=wordOffsets.map(offset=>scratch[base+offset]);
      accumulate(actual,...tuple);
      if(ox===512)accumulate(edges.right,...tuple);
      if(oy===1280)accumulate(edges.bottom,...tuple);
      if(ox===512&&oy===1280)accumulate(edges.corner,...tuple);
    }
  }
  assert.equal(tiles,55);assert.deepEqual(last,[512,1280,98,76]);
  assert.ok(coverage.every(v=>v===1));assert.deepEqual(actual,expected);
  assert.deepEqual(actual,{pixels:827160,active:620370,hit:413580,sky:103395,
    nonfinite:310185,activeNonfiniteHit:103395});
  assert.deepEqual(Object.fromEntries(Object.entries(edges).map(([k,v])=>[k,[v.pixels,v.active]])),{
    right:[132888,99666],bottom:[46360,34770],corner:[7448,5586],
  });
});

test('invalid headers and active hit distance are counted separately from inactive stale leaf',()=>{
  const out=empty();
  accumulate(out,0,1,NaN); // inactive leaf has not necessarily been initialized
  assert.equal(out.nonfinite,0);
  accumulate(out,0,NaN,1); // invalid header counts even when other flag rejects work
  assert.equal(out.nonfinite,1);
  accumulate(out,1,1,Infinity);
  assert.equal(out.nonfinite,2);assert.equal(out.activeNonfiniteHit,1);
  assert.notEqual(out.nonfinite,0,'this density batch cannot authorize future compaction');
});
