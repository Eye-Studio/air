import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createForestGrassInstances,FOREST_GRASS_POLICY as P,FOREST_GRASS_DENSE_POLICY as Q} from '../engine/render/forest-grass-instances.mjs';
import {createForestGrassBladeMesh} from '../shaders/webgpu/forest-grass.mjs';

const view={cameraLocal:[0,2,0]};
const flat=()=>({queryLocal(){assert.fail('Height-only query should be used');},queryHeightLocal(){return .25;},
 mesh:{bounds:{min:{y:.25},max:{y:.25}}}});
const dense=patch=>createForestGrassInstances({patch:patch??flat(),enabled:true,profile:'dense'});
const frame=(layer,options=view)=>{layer.beginFrame();return layer.select(options);};
const digest=tile=>createHash('sha256').update(new Uint8Array(tile.data.buffer)).digest('hex');

test('dense policy is 36 tufts/m2 with unchanged metric, layout and global limits',()=>{
 assert.ok(Object.isFrozen(Q));
 assert.deepEqual(Q,{...P,instancesPerTile:2304,maxNewTiles:1});
 assert.equal(Q.instancesPerTile/Q.tileMeters**2,36);
 assert.equal(Q.instancesPerTile,3*P.instancesPerTile);
 assert.equal(Q.tileMeters,8);assert.equal(Q.nearMeters,12);assert.equal(Q.farMeters,32);
 assert.equal(Q.maxTiles,96);assert.equal(Q.maxInstances,32768);assert.equal(Q.maxInstances*2,65536);
 for(const profile of ['',null,0,{},'Dense','other'])assert.throws(()=>createForestGrassInstances({patch:flat(),profile}),/profile/);
});

test('default and explicit standard preserve original tile bytes and terrain-rejection RNG',()=>{
 // SHA256 captured from the pre-profile implementation, including a tile with holes.
 const expected=['2534b0a80f550a8019700ef3dc8ae60f4a5cc583bbbd92012ddc4f335dbab8d0',
  '68b772e85838ee20c1b4b8d6089e2b1f6947aa9dfb89f28e2d1c02f387f6875c'];
 for(const holes of [false,true])for(const options of [{},{profile:'standard'}]){
  const patch={queryLocal(x,z){return holes&&x+z>0?null:{height:.25+x*.001-z*.002};}};
  const layer=createForestGrassInstances({patch,enabled:true,...options}),result=frame(layer);
  assert.equal(result.builtTiles,2);
  assert.deepEqual(result.tiles.map(({tile})=>tile.key),['-1:-1','0:-1']);
  assert.equal(digest(result.tiles[0].tile),'d2164ecb14f9a51a132781c1a29b4cfe03b6e6827c966c8739bb2223506455b0');
  assert.equal(digest(result.tiles[1].tile),expected[Number(holes)]);
  assert.equal(result.tiles[1].tile.count,holes?426:768);
  layer.dispose();
 }
});

test('dense geometry has 3x candidates, identical prefix positions, taller/wider real mesh vertices and conservative bounds',()=>{
 const patch=flat(),a=dense(patch),b=createForestGrassInstances({patch,enabled:true});
 const bounds=[];
 const result=frame(a,{...view,isVisible:box=>(bounds.push(box),true)}),standard=frame(b).tiles[0].tile;
 const {tile,count}=result.tiles[0];
 assert.equal(result.builtTiles,1);assert.equal(result.instances,2304);assert.equal(result.triangles,4608);
 assert.equal(count,2304);assert.equal(tile.count,3*standard.count);assert.equal(tile.data.byteLength,2304*32);
 assert.equal(tile.domain.profile,'dense');assert.equal(standard.domain.profile,'standard');
 assert.notEqual(tile.domain,standard.domain);assert.equal(tile.key,standard.key);
 const mesh=createForestGrassBladeMesh();
 assert.equal(mesh.indices.length/3,2);
 for(let i=0;i<tile.count;i++){
  const offset=i*8,[x,y,z,height,width,c,s,rank]=tile.data.subarray(offset,offset+8);
  assert.ok(x>=0&&x<8&&z>=0&&z<8);assert.equal(y,.25);
  assert.ok(height>=Math.fround(.22)&&height<=Math.fround(.65));
  assert.ok(width>=Math.fround(.045)&&width<=Math.fround(.09));
  assert.equal(rank,Math.fround((i+.5)/2304));
  assert.ok(Math.abs(c*c+s*s-1)<2e-7);
  if(i<standard.count){
   const old=standard.data.subarray(offset,offset+8);
   for(const k of [0,1,2,5,6])assert.equal(tile.data[offset+k],old[k]);
   // Recover the same random samples from the frozen standard dimensions.
   const heightSample=(old[3]-.14)/.24,widthSample=(old[4]-.018)/.022;
   assert.ok(Math.abs(height-(.22+heightSample*.43))<6e-8);
   assert.ok(Math.abs(width-1.5*(.03+widthSample*.03))<1e-8);
   for(let vertex=0;vertex<mesh.vertices.length;vertex+=8){
    const px=mesh.vertices[vertex],py=mesh.vertices[vertex+1],pz=mesh.vertices[vertex+2];
    // Same transform as the production vertex shader, before distance fading.
    const horizontal=Math.hypot(px*c-pz*s,px*s+pz*c);
    if(horizontal)assert.ok(horizontal*width>horizontal*old[4]);
    if(py)assert.ok(py*height>py*old[3]);
   }
  }
  const box=bounds.find(box=>box.min[0]===tile.origin[0]-.09&&box.min[2]===tile.origin[2]-.09);
  assert.ok(box);assert.equal(box.max[1],.25+.65);assert.ok(y+height<=box.max[1]);
  assert.ok(tile.origin[0]+x-width>=box.min[0]&&tile.origin[0]+x+width<=box.max[0]);
  assert.ok(tile.origin[2]+z-width>=box.min[2]&&tile.origin[2]+z+width<=box.max[2]);
 }
 a.dispose();b.dispose();
});

test('dense build allowance is shared by repeated selections and sibling views in a frame',()=>{
 let calls=0;const patch=flat();patch.queryHeightLocal=()=>{calls++;return .25;};
 const layer=dense(patch);layer.beginFrame();
 const first=layer.select(view),again=layer.select(view),sibling=layer.select({cameraLocal:[80,2,80]});
 assert.equal(first.builtTiles+again.builtTiles+sibling.builtTiles,1);assert.equal(calls,2304);
 assert.equal(first.tiles[0].tile,again.tiles[0].tile);assert.equal(sibling.instances,0);
 assert.equal(frame(layer,{cameraLocal:[80,2,80]}).builtTiles,1);assert.equal(calls,4608);
 const hidden=layer.select({...view,visibilityMeters:0});assert.equal(hidden.residentBytes,2*2304*32);
 layer.dispose();
});

test('dense tile data is deterministic across independent owners, terrain holes and eviction',()=>{
 const patch=flat();patch.queryHeightLocal=(x,z)=>(x+z>0?null:.25+x*.001-z*.002);
 const a=dense(patch),b=dense(patch),saved=frame(a).tiles[0].tile,other=frame(b).tiles[0].tile;
 assert.deepEqual(saved.data,other.data);assert.notEqual(saved.domain,other.domain);
 for(let i=0;i<110;i++)frame(a,{cameraLocal:[-100-i*64,2,0]});
 const regenerated=frame(a).tiles[0].tile;
 assert.equal(regenerated.key,saved.key);assert.equal(regenerated.domain,saved.domain);
 assert.notEqual(regenerated,saved);assert.deepEqual(regenerated.data,saved.data);
 // The second tile contains holes: rejected candidates do not shift RNG/ranks.
 const holeA=frame(a).tiles.find(({tile})=>tile.key==='0:-1').tile;
 const holeB=frame(b).tiles.find(({tile})=>tile.key==='0:-1').tile;
 assert.ok(holeA.count>0&&holeA.count<2304);assert.deepEqual(holeA.data,holeB.data);
 for(let i=0;i<holeA.count;i++)assert.ok(holeA.origin[0]+holeA.data[i*8]+holeA.origin[2]+holeA.data[i*8+2]<=0);
 a.dispose();b.dispose();
});

test('dense active draw, triangle and resident cache budgets remain bounded through warmup and travel',()=>{
 const layer=dense();let peakInstances=0,peakBytes=0;
 for(let i=0;i<300;i++){
  layer.beginFrame();const cameraLocal=i<100?[0,2,0]:[Math.floor((i-100)/4)*24,2,0];
  const results=[layer.select({cameraLocal}),layer.select({cameraLocal:[cameraLocal[0]+.032,2,0]})];
  assert.ok(results.reduce((sum,r)=>sum+r.builtTiles,0)<=1);
  for(const result of results){
   assert.ok(result.tiles.length<=96);assert.ok(result.instances<=32768);assert.ok(result.triangles<=65536);
   assert.equal(result.triangles,result.instances*2);
   assert.equal(result.instances,result.tiles.reduce((sum,entry)=>sum+entry.count,0));
   assert.ok(result.residentBytes<=96*2304*32);
   for(const {tile,count}of result.tiles){assert.ok(count<=tile.count&&tile.count===2304);assert.equal(tile.domain.profile,'dense');}
   peakInstances=Math.max(peakInstances,result.instances);peakBytes=Math.max(peakBytes,result.residentBytes);
  }
 }
 assert.equal(peakInstances,32768);assert.equal(peakBytes,96*2304*32);
 layer.dispose();
});

test('disabled dense profile performs no terrain or visibility queries before and after enabling',()=>{
 let calls=0;const layer=createForestGrassInstances({profile:'dense',patch:{queryLocal(){calls++;return {height:0};}}});
 const options={...view,isVisible(){assert.fail('Disabled visibility query');}};
 assert.equal(layer.select(options).instances,0);layer.beginFrame();assert.equal(layer.select(options).builtTiles,0);
 assert.equal(calls,0);layer.setEnabled(true);assert.equal(frame(layer).builtTiles,1);assert.equal(calls,2304);
 layer.setEnabled(false);assert.equal(layer.select(options).instances,0);assert.equal(calls,2304);
 layer.dispose();
});
