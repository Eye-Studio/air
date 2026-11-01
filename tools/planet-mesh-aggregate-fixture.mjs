import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import vm from 'node:vm';
import { hash } from './planet-mesh-seed-fixture.mjs';
import { buildPlanetMeshSceneFixture, analyzePlanetMeshSceneReport } from './planet-mesh-scene-fixture.mjs';
import { createPlanetMeshAggregateLayout } from '../rhi/planet-mesh-aggregate-layout.mjs';
import { createPlanetMeshAggregateWGSL } from '../shaders/webgpu/planet-mesh-aggregate.mjs';
const ROOT=resolve(import.meta.dirname,'..');
export async function buildPlanetMeshAggregateFixture(){
  const base=await buildPlanetMeshSceneFixture(),scope={window:{}};
  for(const file of ['engine/terrain/gpu-packet.js','shaders/webgpu/ray-character.js'])vm.runInNewContext(await readFile(join(ROOT,file),'utf8'),scope);
  const terrainFloats=scope.window.EngineTerrainGpuPacket.CAPACITY_FLOATS;
  const prefix=new Float32Array(terrainFloats);prefix[10]=3.125;prefix[terrainFloats-1]=-42.5;
  const prefixBytes=new Uint8Array(prefix.buffer),file='terrain-prefix.bin';base.buffers.set(file,prefixBytes);
  const layout=createPlanetMeshAggregateLayout({terrainFloats,geometryFloats:base.fixture.geometry.bytes/4,
    chunkCount:base.fixture.chunkCount,sourceGeneration:base.fixture.generation});
  const code=createPlanetMeshAggregateWGSL(scope.window.EngineShaderChunks.webgpuRay.createRayCharacterWGSL(),{terrainFloats});
  const shader=`struct Params{words:array<vec4f,31>} struct Query{origin:vec4f,direction:vec4f}
@group(0) @binding(0) var<uniform> u:Params;
@group(0) @binding(1) var<storage,read> queries:array<Query>;
@group(0) @binding(2) var<storage,read_write> results:array<vec4f>;
@group(0) @binding(16) var<storage,read> terrainPatch:array<f32>;
${code}
@compute @workgroup_size(32) fn main(@builtin(global_invocation_id) id:vec3u){
if(id.x>=arrayLength(&queries)){return;}let q=queries[id.x];let header=i32(u.words[30].w);
let hit=planetMeshAggregateQuery(q.origin.xyz,q.direction.xyz,q.origin.w,header,false);
let anyHit=planetMeshAggregateQuery(q.origin.xyz,q.direction.xyz,q.origin.w,header,true);
results[id.x*2u]=hit.surface;results[id.x*2u+1u]=vec4f(f32(hit.chunk),1234567.,f32(id.x),select(0.,1.,anyHit.surface.x>0.));}
`;
  const rollback=prefix.slice();rollback[9]=7.75;
  const fixture={...base.fixture,shaderSha256:hash(shader),aggregate:{terrainFloats,totalBytes:layout.totalBytes,
    viewOffsets:layout.viewOffsets.slice(0,2),uniformBytes:496,headerLane:123,prefix:{file,bytes:prefixBytes.length,sha256:hash(prefixBytes)},
    rollbackPrefixSha256:hash(new Uint8Array(rollback.buffer))}};
  return {...base,fixture,shader};
}
export function analyzePlanetMeshAggregateReport(report,built){
  const result=analyzePlanetMeshSceneReport(report,built),a=built.fixture.aggregate,c=report?.controls;
  if(report?.bufferBytes!==a.totalBytes||!isDeepStrictEqual(report?.headerOffsets,a.viewOffsets)
    ||report?.uniformBytes!==496||report?.headerLane!==123)result.errors.push('Aggregate ABI/view slots');
  if(!c?.preparedKeepsActive||!c?.rollbackRestoresActive||!c?.rollbackResponsesExact||!c?.cancelKeepsActive
    ||c?.prefixAfterCommit!==a.prefix.sha256||c?.prefixAfterRollback!==a.rollbackPrefixSha256
    ||c?.disabledMisses!==102||c?.poisonMisses!==102)result.errors.push('Aggregate ownership/prefix/poison controls');
  result.status=result.errors.length?'FAIL':'PASS';result.scope='Actual scene-buffer owner / binding16 suffix / uniform123; not primary renderer or FPS admission';return result;
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const[command,path]=process.argv.slice(2),built=await buildPlanetMeshAggregateFixture();
  if(command==='stage'){
    await mkdir(path,{recursive:true});for(const[file,value]of built.buffers)await writeFile(join(path,file),value);
    await writeFile(join(path,'fixture.json'),JSON.stringify(built.fixture,null,2));await writeFile(join(path,'query.wgsl'),built.shader);
    for(const[from,to]of [['engine/terrain/gpu-packet.js','terrain-packet.js'],['engine/water/gpu-packet.js','water-packet.js'],
      ['rhi/webgpu-scene-buffers.js','scene-buffers.js'],['rhi/planet-mesh-aggregate-resource.mjs','planet-mesh-aggregate-resource.mjs'],
      ['rhi/planet-mesh-aggregate-layout.mjs','planet-mesh-aggregate-layout.mjs'],['tests/planet-mesh-aggregate-gpu.html','planet-mesh-aggregate-gpu.html']]){
      await writeFile(join(path,to),await readFile(join(ROOT,from)));
    }
    console.log(JSON.stringify(built.fixture.aggregate));
  }else if(command==='analyze'){const result=analyzePlanetMeshAggregateReport(JSON.parse(await readFile(path,'utf8')),built);console.log(JSON.stringify(result,null,2));if(result.status!=='PASS')process.exitCode=1;}
  else throw Error('Usage: planet-mesh-aggregate-fixture.mjs stage <existing-HTTPS-dir> | analyze <report>');
}
