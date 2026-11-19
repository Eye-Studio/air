import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import {bakeForestVisibilityCompanion,exportForestScene} from '../native/tools/export-forest-scene.mjs';
import {createForestScene} from '../engine/game/forest-scene.mjs';
import {
  buildForestVisibleHierarchy,
  buildForestVisibleUnits,
} from '../engine/render/forest-visible-ranges.mjs';
import {packRigidVertices} from '../rhi/rigid-surface-pass.mjs';
import {PNG} from 'pngjs';

const context=vm.createContext({window:{}});
for(const name of ['world','scene','player','terrain/runtime-patch','terrain/gpu-packet'])vm.runInContext(readFileSync(new URL('../engine/'+name+'.js',import.meta.url),'utf8'),context);
const apis=context.window,xyz=p=>[p.x,p.y,p.z],plain=v=>JSON.parse(JSON.stringify(v));
const authored=(seed=0x464f5253,bodyRadius=6371000)=>createForestScene({apis,bodyCenter:{x:0,y:0,z:0},bodyRadius,
 normalize3:apis.EngineWorld.normalize3,playerCollisionRadius:apis.EnginePlayer.COLLISION_RADIUS,
 playerGroundOffset:apis.EnginePlayer.GROUND_OFFSET,sceneSeed:seed});
const original=authored(),exported=exportForestScene(),{packet,meshBytes}=exported;

test('native packet has strict schema, actual runtime player, all colliders and anchor-relative world frames',()=>{
 assert.deepEqual(Object.keys(packet),['schema_version','body_radius','anchor_body_relative','axes','player_center','player_radius','colliders','mesh','fog','palette','ground_rgba','terrain']);
 assert.equal(packet.schema_version,2);assert.equal(packet.body_radius,6371000);assert.equal(packet.player_radius,.36);
 assert.deepEqual(packet.terrain,Array.from(apis.EngineTerrainGpuPacket.pack(original.terrainPatch,original.forest.anchor),v=>Object.is(v,-0)?0:v));
 assert.equal(packet.player_radius,apis.EnginePlayer.COLLISION_RADIUS);assert.equal(apis.EnginePlayer.GROUND_OFFSET,.36);
 const anchor=xyz(original.forest.anchor),relative=p=>xyz(p).map((v,i)=>v-anchor[i]);
 assert.deepEqual(packet.anchor_body_relative,anchor);assert.deepEqual(packet.axes,plain(original.forest.axes));assert.deepEqual(packet.player_center,relative(original.playerSphere.pos));
 assert.equal(packet.colliders.length,original.forest.trees.length*3);
 packet.colliders.forEach((c,i)=>{const source=original.sceneObjects[i];assert.deepEqual(Object.keys(c),['center','axes','half','friction','restitution']);
  assert.deepEqual(c.center,relative(source.center));assert.deepEqual(c.axes,plain([xyz(source.axisX),xyz(source.axisY),xyz(source.axisZ)]));
  assert.deepEqual(c.half,xyz(source.half));assert.equal(c.friction,source.friction);assert.equal(c.restitution,source.restitution);
  assert.equal(source.renderable,false);assert.equal(source.static,true);
 });
 assert.deepEqual(packet.fog,plain({center:original.forest.fog.center.map((v,i)=>v-anchor[i]),axes:original.forest.fog.axes,
  radii:original.forest.fog.radii,core_radius:original.forest.fog.coreRadius,extinction:original.forest.fog.extinction}));
 assert.deepEqual(packet,plain(packet),'JSON must preserve the full schema without omitted or nonfinite fields');
});

test('mesh binary is exact little-endian packRigidVertices output including all indices and header hash',()=>{
 const packed=packRigidVertices(original.forest.mesh),meta=packet.mesh;
 assert.deepEqual([0,4,8,12].map(i=>meshBytes.readUInt32LE(i)),[0x31524641,1,packed.vertices.length/8,packed.indices.length]);
 assert.equal(meta.vertex_count,88752);assert.equal(meta.index_count,238896);assert.equal(meta.vertex_stride,32);assert.equal(meta.front_face,'ccw');
 assert.equal(meta.byte_length,3795664);assert.ok(meta.byte_length<7*1024**2);
 assert.equal(meta.byte_length,16+packed.vertices.byteLength+packed.indices.byteLength);assert.equal(meshBytes.length,meta.byte_length);
 assert.equal(meta.sha256,createHash('sha256').update(meshBytes).digest('hex'));
 const scalar=Buffer.alloc(4);
 for(let i=0;i<packed.vertices.length;i++){scalar.writeFloatLE(packed.vertices[i]);assert.equal(meshBytes.readUInt32LE(16+i*4),scalar.readUInt32LE(0),`vertex word ${i}`);}
 const offset=16+packed.vertices.byteLength;
 for(let i=0;i<packed.indices.length;i++)assert.equal(meshBytes.readUInt32LE(offset+i*4),packed.indices[i]);
 assert.deepEqual(meta.bounds_min,original.forest.mesh.bounds.min);assert.deepEqual(meta.bounds_max,original.forest.mesh.bounds.max);
});

test('atlas pixels decode the shared material PNG exactly; ground color stays unchanged',()=>{
 const rgba=hex=>[0,2,4].map(i=>parseInt(hex.slice(i,i+2),16)).concat(255);
 const url=original.forest.mesh.materials[0].textureURL;
 assert.equal(url,original.forest.textureURL);assert.equal(url,'assets/forest/bark.png');
 const atlas=PNG.sync.read(readFileSync(new URL('../'+url,import.meta.url)));
 assert.deepEqual(packet.palette,{width:atlas.width,height:atlas.height,texture_url:url});
 assert.equal(atlas.width,1024);assert.equal(atlas.height,512);
 assert.ok(!Object.hasOwn(packet.palette,'rgba'),'PNG pixels must never be serialized as JSON numbers');
 assert.ok(Buffer.byteLength(JSON.stringify(packet))<2*1024**2);
 const ground=readFileSync(new URL('../assets/forest/ground.svg',import.meta.url),'utf8').match(/fill="#([\da-fA-F]{6})"/)[1];
 assert.deepEqual(packet.ground_rgba,rgba(ground));assert.equal(atlas.data.length,2097152);
 for(const mutate of [s=>s.forest.textureURL='assets/forest/palette.svg',
  s=>s.forest.mesh.materials[0].textureURL='assets/forest/palette.svg',
  s=>s.forest.mesh.materials[0].textureURL='../bark.png'])
  assert.throws(()=>exportForestScene({},options=>{const s=createForestScene(options);mutate(s);return s;}),/material URL/);
 // Deferred: gfx route wiring (ray_init forest mesh bind + forest_capture_gpu_tests) is a later stage on this port branch.
});

test('seed/radius inputs are strict and bounded; repeat exports own independent bytes and metadata',()=>{
 const again=exportForestScene({seed:0x464f5253,bodyRadius:6371000});assert.deepEqual(again,exported);
 assert.equal(Object.hasOwn(again,'visibilityCompanion'),false);
 again.meshBytes[16]^=1;again.packet.axes[0][0]=42;assert.notDeepEqual(again.meshBytes,meshBytes);assert.notEqual(packet.axes[0][0],42);
 const options={seed:42,bodyRadius:1000},before={...options},different=exportForestScene(options),expected=authored(42,1000);
 assert.deepEqual(options,before);assert.notEqual(different.packet.mesh.sha256,packet.mesh.sha256);
 assert.deepEqual(different.packet.anchor_body_relative,xyz(expected.forest.anchor));assert.equal(different.packet.body_radius,1000);
 for(const bad of [null,[],{unknown:1},{seed:-1},{seed:2**32},{seed:1.5},{seed:'42'},
  {bodyRadius:999},{bodyRadius:1e12+1},{bodyRadius:Infinity},{bodyRadius:NaN},{bodyRadius:'6371000'},
  {visibilityCompanion:1},{visibilityCompanion:'true'}])assert.throws(()=>exportForestScene(bad));
});

test('opt-in visibility companion matches shared hierarchy bake coverage and leaves default ABI unchanged',()=>{
 assert.equal(Object.hasOwn(exported,'visibilityCompanion'),false);
 assert.deepEqual(Object.keys(packet),['schema_version','body_radius','anchor_body_relative','axes','player_center','player_radius','colliders','mesh','fog','palette','ground_rgba','terrain']);
 const withCompanion=exportForestScene({visibilityCompanion:true});
 assert.deepEqual(withCompanion.packet,packet);
 assert.deepEqual(withCompanion.meshBytes,meshBytes);
 const companion=withCompanion.visibilityCompanion;
 assert.equal(companion.schema_version,1);
 assert.equal(companion.source,'engine/render/forest-visible-ranges.mjs');
 assert.equal(companion.bounds_mode,'authored');
 assert.equal(companion.culling_active,false);
 assert.equal(companion.index_count,original.forest.mesh.indices.length);
 assert.equal(companion.unit_count,original.forest.trees.length+1);
 assert.equal(companion.units.length,companion.unit_count);
 assert.equal(companion.units.at(-1).kind,'grass');
 let covered=0;
 for(const unit of companion.units){
  assert.equal(unit.first_index,covered);
  assert.equal(unit.first_index%3,0);
  assert.ok(unit.index_count>0&&unit.index_count%3===0);
  assert.ok([...unit.bounds_min,...unit.bounds_max].every(Number.isFinite));
  assert.ok(unit.bounds_min.every((v,i)=>v<=unit.bounds_max[i]));
  covered+=unit.index_count;
 }
 assert.equal(covered,companion.index_count);
 const units=buildForestVisibleUnits({
  mesh:original.forest.mesh,trees:original.forest.trees,grassRange:original.forest.grassRange,boundsMode:'authored',
 });
 const hierarchy=buildForestVisibleHierarchy(units);
 assert.deepEqual(companion.units.map(u=>({kind:u.kind,first_index:u.first_index,index_count:u.index_count,
  bounds_min:u.bounds_min,bounds_max:u.bounds_max})),units.map(u=>({kind:u.kind,first_index:u.firstIndex,index_count:u.indexCount,
  bounds_min:[...u.bounds.min],bounds_max:[...u.bounds.max]})));
 assert.deepEqual(companion.hierarchy.order,Array.from(hierarchy.order));
 assert.equal(companion.hierarchy.node_count,hierarchy.nodeCount);
 assert.equal(companion.hierarchy.leaf_count,hierarchy.leafCount);
 assert.equal(companion.hierarchy.root,hierarchy.root);
 assert.deepEqual(companion.hierarchy.min_x,Array.from(hierarchy.minX));
 assert.deepEqual(companion.hierarchy.left,Array.from(hierarchy.left));
 const rebaked=bakeForestVisibilityCompanion(original.forest);
 const stripBake=c=>{const h={...c.hierarchy};delete h.bake_ms;return {...c,hierarchy:h};};
 assert.deepEqual(stripBake(rebaked),stripBake(companion));
 assert.ok(Number.isFinite(companion.hierarchy.bake_ms)&&companion.hierarchy.bake_ms>=0);
 assert.ok(Buffer.byteLength(JSON.stringify(companion))<4*1024**2);
});
