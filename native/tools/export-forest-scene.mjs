import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import vm from 'node:vm';
import {PNG} from 'pngjs';
import {createForestScene} from '../../engine/game/forest-scene.mjs';
import {packRigidVertices} from '../../rhi/rigid-surface-pass.mjs';
import {
  buildForestVisibleHierarchy,
  buildForestVisibleUnits,
  FOREST_VISIBLE_RANGES_POLICY,
} from '../../engine/render/forest-visible-ranges.mjs';

const xyz=p=>[p.x,p.y,p.z];
const finite=v=>{if(!Number.isFinite(v))throw RangeError('Nonfinite forest packet');return Object.is(v,-0)?0:v;};
const read=name=>readFileSync(new URL('../../'+name,import.meta.url),'utf8');
const rgba=hex=>[0,2,4].map(i=>parseInt(hex.slice(i,i+2),16)).concat(255);
const OPTION_KEYS=new Set(['seed','bodyRadius','visibilityCompanion']);

/** QA companion only: shared JS hierarchy bake as ordered units + node SoA.
 * Not embedded in the default forest-scene ABI; never activates culling. */
export function bakeForestVisibilityCompanion(forest,{boundsMode='authored',maxLeafUnits=FOREST_VISIBLE_RANGES_POLICY.hierarchyMaxLeafUnits}={}){
 if(!forest?.mesh||!Array.isArray(forest.trees)||!forest.grassRange)throw TypeError('Shared forest mesh/trees/grassRange required');
 if(boundsMode!=='authored'&&boundsMode!=='conservative')throw TypeError('boundsMode must be authored or conservative');
 const units=buildForestVisibleUnits({
  mesh:forest.mesh,trees:forest.trees,grassRange:forest.grassRange,boundsMode,
 });
 const hierarchy=buildForestVisibleHierarchy(units,{maxLeafUnits});
 const indexCount=forest.mesh.indices.length;
 let covered=0;
 for(let i=0;i<units.length;i++){
  const u=units[i];
  if(u.firstIndex!==covered)throw RangeError('Visibility units must cover mesh indices without gaps');
  covered=u.firstIndex+u.indexCount;
  const b=u.bounds;
  if(![...b.min,...b.max].every(Number.isFinite)||b.min.some((v,k)=>!(v<=b.max[k])))
   throw RangeError('Finite ordered visibility bounds required');
 }
 if(covered!==indexCount)throw RangeError('Visibility units must cover the full forest index buffer');
 if(hierarchy.order.length!==units.length)throw RangeError('Hierarchy order length must match units');
 const seen=new Uint8Array(units.length);
 for(let i=0;i<hierarchy.order.length;i++){
  const id=hierarchy.order[i];
  if(!Number.isSafeInteger(id)||id<0||id>=units.length||seen[id])throw RangeError('Hierarchy order must be a unit permutation');
  seen[id]=1;
 }
 const f32=arr=>Array.from(arr,v=>finite(v));
 const i32=arr=>Array.from(arr,v=>{
  if(!Number.isSafeInteger(v))throw RangeError('Hierarchy integer channel required');
  return v;
 });
 const companion={
  schema_version:1,
  source:'engine/render/forest-visible-ranges.mjs',
  bounds_mode:boundsMode,
  culling_active:false,
  index_count:indexCount,
  unit_count:units.length,
  max_leaf_units:hierarchy.maxLeafUnits,
  units:units.map(u=>({
   kind:u.kind,
   first_index:u.firstIndex,
   index_count:u.indexCount,
   bounds_min:u.bounds.min.map(finite),
   bounds_max:u.bounds.max.map(finite),
  })),
  hierarchy:{
   root:hierarchy.root,
   node_count:hierarchy.nodeCount,
   leaf_count:hierarchy.leafCount,
   order:i32(hierarchy.order),
   min_x:f32(hierarchy.minX),min_y:f32(hierarchy.minY),min_z:f32(hierarchy.minZ),
   max_x:f32(hierarchy.maxX),max_y:f32(hierarchy.maxY),max_z:f32(hierarchy.maxZ),
   left:i32(hierarchy.left),right:i32(hierarchy.right),
   first:i32(hierarchy.first),count:i32(hierarchy.count),
   bake_ms:finite(hierarchy.bake.bakeMs),
  },
 };
 if(Buffer.byteLength(JSON.stringify(companion))>4*1024**2)throw RangeError('Forest visibility companion exceeds 4MiB');
 return companion;
}

/** Shared browser authoring, not a second native tree generator. Positions and
 * axes remain in world orientation; only centres subtract the F64 anchor.
 * Binary byte_length/sha256 cover the header and both complete payloads.
 * Opt-in `visibilityCompanion:true` returns a separate QA bake packet; default
 * authoring ABI and CLI OUT_DIR paths stay unchanged. */
export function exportForestScene(options={},createScene=createForestScene){
 if(typeof createScene!=='function')throw TypeError('Shared forest authoring factory required');
 if(!options||typeof options!=='object'||Array.isArray(options)||Object.keys(options).some(k=>!OPTION_KEYS.has(k)))throw TypeError('Forest export options');
 const {seed=0x464f5253,bodyRadius=6371000,visibilityCompanion=false}=options;
 if(!Number.isInteger(seed)||seed<0||seed>0xffffffff)throw RangeError('Forest seed must be uint32');
 if(typeof bodyRadius!=='number'||!Number.isFinite(bodyRadius)||bodyRadius<1000||bodyRadius>1e12)throw RangeError('Forest bodyRadius outside shared authoring limits');
 if(visibilityCompanion!==true&&visibilityCompanion!==false)throw TypeError('visibilityCompanion must be boolean');
 const context=vm.createContext({window:{}});
 for(const name of ['world','scene','player','terrain/runtime-patch','terrain/gpu-packet'])vm.runInContext(read('engine/'+name+'.js'),context,{filename:name+'.js'});
 const apis=context.window,scene=createScene({apis,bodyCenter:{x:0,y:0,z:0},bodyRadius,
  normalize3:apis.EngineWorld.normalize3,playerCollisionRadius:apis.EnginePlayer.COLLISION_RADIUS,
  playerGroundOffset:apis.EnginePlayer.GROUND_OFFSET,sceneSeed:seed});
 const forest=scene.forest,anchor=xyz(forest.anchor),relative=p=>xyz(p).map((v,i)=>finite(v-anchor[i]));
 const {vertices,indices}=packRigidVertices(forest.mesh),vertexCount=vertices.length/8;
 const bytes=16+vertices.byteLength+indices.byteLength;
 if(bytes>16*1024**2)throw RangeError('Forest mesh export exceeds 16MiB');
 const meshBytes=Buffer.alloc(bytes);
 [0x31524641,1,vertexCount,indices.length].forEach((v,i)=>meshBytes.writeUInt32LE(v,i*4));
 for(let i=0;i<vertices.length;i++)meshBytes.writeFloatLE(vertices[i],16+i*4);
 const indexOffset=16+vertices.byteLength;
 for(let i=0;i<indices.length;i++)meshBytes.writeUInt32LE(indices[i],indexOffset+i*4);
 const textureURL=forest.mesh.materials?.[0]?.textureURL;
 if(!['assets/forest/bark.png','assets/forest/palette.svg'].includes(textureURL)||forest.textureURL!==textureURL)
  throw Error('Forest material URL must close over the shared atlas');
 let palette;
 if(textureURL==='assets/forest/bark.png'){
  const atlas=PNG.sync.read(readFileSync(new URL('../../'+textureURL,import.meta.url)));
  if(atlas.width!==1024||atlas.height!==512||atlas.data.length!==1024*512*4
   ||!atlas.data.every((v,i)=>i%4!==3||v===255))throw Error('Expected opaque 1024x512 forest bark PNG');
  palette={width:atlas.width,height:atlas.height,texture_url:textureURL};
 }else{
  const colors=[...read(textureURL).matchAll(/fill="#([\da-fA-F]{6})"/g)].map(m=>rgba(m[1]));
  if(colors.length!==8)throw Error('Expected eight actual forest palette fills');
  palette={width:8,height:1,rgba:colors.flat()};
 }
 const ground=read('assets/forest/ground.svg').match(/fill="#([\da-fA-F]{6})"/);
 if(!ground)throw Error('Actual forest ground fill missing');
 const packet={schema_version:1,body_radius:bodyRadius,anchor_body_relative:anchor.map(finite),
  axes:forest.axes.map(a=>a.map(finite)),player_center:relative(scene.playerSphere.pos),player_radius:finite(scene.playerSphere.radius),
  colliders:scene.sceneObjects.map(c=>({center:relative(c.center),axes:[xyz(c.axisX),xyz(c.axisY),xyz(c.axisZ)].map(a=>a.map(finite)),
   half:xyz(c.half).map(finite),friction:finite(c.friction),restitution:finite(c.restitution)})),
  mesh:{vertex_count:vertexCount,index_count:indices.length,byte_length:bytes,sha256:createHash('sha256').update(meshBytes).digest('hex'),
   bounds_min:forest.mesh.bounds.min.map(finite),bounds_max:forest.mesh.bounds.max.map(finite),front_face:'ccw',vertex_stride:32},
  fog:{center:forest.fog.center.map((v,i)=>finite(v-anchor[i])),axes:forest.fog.axes.map(a=>a.map(finite)),radii:forest.fog.radii.map(finite),
   core_radius:finite(forest.fog.coreRadius),extinction:finite(forest.fog.extinction)},
  palette,ground_rgba:rgba(ground[1])};
 if(scene.terrainPatch){
  packet.schema_version=2;
  packet.terrain=Array.from(apis.EngineTerrainGpuPacket.pack(scene.terrainPatch,forest.anchor),finite);
 }
 if(Buffer.byteLength(JSON.stringify(packet))>2*1024**2)throw RangeError('Forest authoring JSON exceeds 2MiB');
 const exported={packet,meshBytes};
 if(visibilityCompanion)exported.visibilityCompanion=bakeForestVisibilityCompanion(forest);
 return exported;
}

// Build-generated outputs deliberately overwrite, matching other scene exporters.
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
 const [jsonPath,meshPath,...extra]=process.argv.slice(2);
 if(!jsonPath||!meshPath||extra.length||resolve(jsonPath)===resolve(meshPath))throw Error('Expected distinct OUT_JSON OUT_MESH paths');
 const {packet,meshBytes}=exportForestScene();writeFileSync(meshPath,meshBytes);writeFileSync(jsonPath,JSON.stringify(packet)+'\n');
}
