import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { createCharacterRayBoundsPacker } from '../rhi/character-ray-bounds.mjs';
import { executeGpuBufferFixture, readExecutedGpuBufferFixture } from './gpu-fixture-execution.mjs';
const MARKER = 0x43524231;
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const bytes = data => Buffer.from(data.buffer, data.byteOffset, data.byteLength);

export async function createCharacterRayBoundsFixture(meshDirectory, { cost = false, control = false } = {}) {
  if (cost && control) throw Error('Separate control and cost');
  const raw = {};
  for (const name of ['position', 'indices', 'uv']) {
    const data = await readFile(join(meshDirectory, name + '.bin'));
    if (data.length < 12 || data.length > 32 * 1024 * 1024 || data.length % 4) throw Error('Character source budget');
    raw[name] = data;
  }
  const array = (name, Type) => new Type(raw[name].buffer.slice(raw[name].byteOffset, raw[name].byteOffset + raw[name].byteLength));
  const positions = array('position', Float32Array), indices = array('indices', Uint32Array), uvs = array('uv', Float32Array);
  if (positions.length % 3 || indices.length % 3 || uvs.length !== positions.length / 3 * 2
    || positions.some(v => !Number.isFinite(v)) || indices.some(v => v >= positions.length / 3)) throw Error('Character source shape');
  const context = vm.createContext({ window: {}, Float32Array });
  vm.runInContext(await readFile(new URL('../engine/character/ray-lod.js', import.meta.url), 'utf8'), context);
  let minY = Infinity, maxY = -Infinity, minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    minX = Math.min(minX, positions[i]); maxX = Math.max(maxX, positions[i]);
    minY = Math.min(minY, positions[i+1]); maxY = Math.max(maxY, positions[i+1]);
    minZ = Math.min(minZ, positions[i+2]); maxZ = Math.max(maxZ, positions[i+2]);
  }
  const scale = 1.76 / (maxY - minY);
  if (!Number.isFinite(scale) || scale <= 0) throw Error('Character source extent');
  const model = new Float32Array([scale,0,0,0,0,scale,0,0,0,0,scale,0,-(minX+maxX)*.5*scale,-minY*scale,-(minZ+maxZ)*.5*scale,1]);
  const mesh = context.window.EngineCharacterRayLod.build({ positions, uvs, indices, modelMatrix: model,
    screenPx: 240, heightM: 1.76, center: {x:0,y:0,z:0}, renderOrigin:{x:0,y:0,z:0},
    up:{x:0,y:1,z:0}, right:{x:1,y:0,z:0}, forward:{x:0,y:0,z:-1} });
  const { ray, builder } = await loadRayTransport('specular');
  const character = ray.createRayCharacterWGSL(), layout = ray.characterRayBoundsLayout;
  const geometry = new Float32Array(mesh.data.subarray(0, mesh.triCount * 16));
  if (!createCharacterRayBoundsPacker(layout)(geometry, mesh.triCount)) throw Error('Missing exact bounds');
  const functions = ['charTriPos', 'intersectTriangle', 'characterRayBoundsMayHit'].map(name => builder.functionRange(character,name).text).join('\n');
  const normalized = v => { const length=Math.hypot(...v); return v.map(x=>x/length); };
  const rows = [], add=(name,ro,rd)=>rows.push({name,ro:ro.map(Math.fround),rd:rd.map(Math.fround)});
  for (let y=0;y<41;y++) for(let x=0;x<41;x++) {
    const target=[(x-20)*.15,(y-10)*.15,0];
    add('forward-grid',[0,.88,-8],normalized(target.map((v,i)=>v-[0,.88,-8][i])));
    add('reverse-grid',[0,.88,8],normalized(target.map((v,i)=>v-[0,.88,8][i])));
  }
  for(let triangle=0;triangle<mesh.triCount;triangle+=16) {
    const base=triangle*16, vertex=Array.from(geometry.subarray(base,base+3));
    add('vertex-graze',vertex.map((v,i)=>v+[0,0,-3][i]),[0,0,1]);
    add('nonunit',vertex.map((v,i)=>v+[0,0,-3][i]),[0,0,2.5]);
  }
  for(const x of [-10000.1,-10000,-10,-1,0,1,10,10000,10000.1]) for(const direction of [[0,0,1],[1,0,0],[0,1,0],[1e-35,0,1],[0,0,0]])add('parallel/fallback',[x,.88,-3],direction);
  const rays = Buffer.alloc(rows.length*32);
  rows.forEach((row,i)=>[...row.ro,0,...row.rd,0].forEach((v,j)=>rays.writeFloatLE(v,i*32+j*4)));
  const uniform=Buffer.alloc(16); uniform.writeFloatLE(mesh.triCount);
  const makeCode = candidate => `
@group(0) @binding(0) var<uniform> params:vec4f;
@group(0) @binding(7) var<storage,read> characterTris:array<f32>;
fn characterTriCount()->i32{return i32(params.x+0.5);}
${functions}
struct ProbeRay {origin:vec4f,direction:vec4f}
struct ProbeResult {hit:vec4f,witness:vec4f,stamp:vec4u}
@group(3) @binding(0) var<storage,read> rays:array<ProbeRay>;
@group(3) @binding(1) var<storage,read_write> results:array<ProbeResult>;
fn query(ro:vec3f,rd:vec3f,admit:bool)->vec4f{
 var best=vec4f(-1.0,0.0,0.0,-1.0);if(!admit){return best;}
 for(var i=0;i<characterTriCount();i++){
  let h=intersectTriangle(ro,rd,charTriPos(i,0),charTriPos(i,1),charTriPos(i,2));
  if(h.x>0.0&&(best.x<0.0||h.x<best.x)){best=vec4f(h.xyz,f32(i));}
 }return best;
}
@compute @workgroup_size(32)
fn probe(@builtin(global_invocation_id) id:vec3u){
 if(id.x>=arrayLength(&rays)){return;}let input=rays[id.x];
 let admit=${candidate ? control ? 'false' : 'characterRayBoundsMayHit(input.origin.xyz,input.direction.xyz)' : 'true'};
 let hit=query(input.origin.xyz,input.direction.xyz,admit);
 results[id.x]=ProbeResult(hit,vec4f(${cost?'1.0':'select(0.0,1.0,admit)'},0.0,0.0,0.0),vec4u(id.x,u32(characterTriCount()),bitcast<u32>(characterTris[0]),${MARKER}u));
}`;
  const fixture={schema:1,entryPoint:'probe',code:makeCode(false),comparisonCode:makeCode(true),
    buffers:[{id:'params',path:'uniform.bin',kind:'uniform'},{id:'character',path:'character.bin',kind:'storage'},{id:'rays',path:'rays.bin',kind:'storage'},{id:'result',size:rows.length*48,kind:'storage'}],
    groups:[[{binding:0,buffer:'params'},{binding:7,buffer:'character'}],[],[],[{binding:0,buffer:'rays'},{binding:1,buffer:'result'}]],
    dispatch:[Math.ceil(rows.length/32),1,1],output:'result',outputBytes:rows.length*48,completion:{strideWords:12,offsetWords:11,value:MARKER}};
  const reference={count:rows.length,triCount:mesh.triCount,geometryTag:new Uint32Array(geometry.buffer)[0],cost,control,
    rows:rows.map(row=>row.name),sourceSHA256:Object.fromEntries(Object.entries(raw).map(([n,b])=>[n,sha(b)])),
    scope:'Authored astronaut bind geometry normalized to1.76m, exact2048triangle production reflection subset; controlled ray corpus. Geometry t/u/v/triangle ownership only, NOT material textures/animation/full scene/FPS.'};
  return {files:{'uniform.bin':uniform,'character.bin':bytes(geometry),'rays.bin':rays,'fixture.json':Buffer.from(JSON.stringify(fixture)),'reference.json':Buffer.from(JSON.stringify(reference,null,2))},reference};
}

export function verifyCharacterRayBounds(report, reference) {
  if(!Number.isSafeInteger(reference.count)||reference.count<1||reference.rows?.length!==reference.count
    ||report.status!=='PASS'||report.errors?.length!==0||report.completionRecords!==reference.count
    ||report.words?.length!==reference.count*12||report.comparisonWords?.length!==reference.count*12)throw Error('Character probe completion');
  const view=new DataView(new ArrayBuffer(4)),f=w=>{view.setUint32(0,w,true);return view.getFloat32(0,true);};
  let hits=0,misses=0,rejected=0,admitted=0,differences=0;
  for(let i=0;i<reference.count;i++){
    const at=i*12;
    for(const words of [report.words,report.comparisonWords])if(words.slice(at,at+12).some(w=>!Number.isInteger(w)||w<0||w>0xffffffff)
      ||words[at+8]!==i||words[at+9]!==reference.triCount||words[at+10]!==reference.geometryTag||words[at+11]!==MARKER
      ||words.slice(at,at+8).some(w=>!Number.isFinite(f(w))))throw Error('Character probe row');
    const witness=f(report.comparisonWords[at+4]);
    if(f(report.words[at+4])!==1||![0,1].includes(witness)||reference.cost&&witness!==1)throw Error('Character probe witness');
    if(witness)admitted++;else rejected++;
    if(f(report.words[at])>=0)hits++;else misses++;
    for(let j=0;j<12;j++)if(j!==4&&report.words[at+j]!==report.comparisonWords[at+j])differences++;
  }
  if(!hits||!misses||!reference.cost&&!reference.control&&(!admitted||!rejected))throw Error('Nondiscriminating character corpus');
  return{status:differences?'FAIL':'PASS',differences,hits,misses,admitted,rejected,scope:reference.scope,scenePerformanceAccepted:false};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const[mode,mesh,output,arg,...extra]=process.argv.slice(2);
 if(!mesh||!output||extra.length||!['generate','run','verify','generate-control','run-control','verify-control','generate-cost','run-cost','verify-cost'].includes(mode))throw Error('Expected mode mesh-dir output-dir [executor/report]');
 const data=await createCharacterRayBoundsFixture(resolve(mesh),{cost:mode.endsWith('-cost'),control:mode.endsWith('-control')}),directory=resolve(output);
 if(mode.startsWith('generate')){await mkdir(directory,{recursive:true});for(const[name,b]of Object.entries(data.files))await writeFile(join(directory,name),b);console.log(JSON.stringify({count:data.reference.count,triCount:data.reference.triCount}));}
 else if(mode.startsWith('run'))console.log(await executeGpuBufferFixture(directory,arg,data.files));
 else{const report=await readExecutedGpuBufferFixture(directory,arg,data.files),result=verifyCharacterRayBounds(report,data.reference);console.log(JSON.stringify({result,timing:data.reference.cost?report.timing:undefined}));if(result.status!=='PASS')process.exitCode=1;}
}
