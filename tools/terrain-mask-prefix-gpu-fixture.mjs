import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { createTerrainMaskPrefixWGSL } from '../shaders/webgpu/terrain-mask-prefix.mjs';
import { executeGpuBufferFixture, readExecutedGpuBufferFixture } from './gpu-fixture-execution.mjs';
const MARKER = 0x544d5031;
export async function createTerrainPrefixFixture({ forceAdmit = false } = {}) {
  const terrain = Buffer.alloc((32 + 4 * 36) * 4), uniforms = Buffer.alloc(496);
  uniforms.writeFloatLE(-6371000, (14 * 4 + 1) * 4);
  const set = (index, value) => terrain.writeFloatLE(value, index * 4);
  set(0, 2); set(1, 1); set(2, 4); set(3, terrain.length / 4);
  for (let index = 0; index < 4; index++) {
    const base = 32 + index * 36, origin = [0, 1e6, 2 ** 24, Math.fround(1e12)][index];
    set(8 + index, base);
    [1, 1, 1, 2, -1, 1, -1, 1, 0, 0, origin, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1].forEach((v, i) => set(base + i, v));
  }
  const cases = [], add = (name, origin, direction, end, mustAdmit = false, mustReject = false) => cases.push({ name, origin, direction, end, mustAdmit, mustReject });
  for (let x = -.75; x <= .75; x += .25) for (let z = -.75; z <= .75; z += .25) {
    add('interior', [x, 2, z], [0, -1, 0], 2, true);
    add('moving-interior', [x, 2, z], [.01, -2, -.01], 1, true);
  }
  for (const x of [1, -1, 1.001, -1.001, 2, -2]) add('boundary/outside', [x, 2, 0], [0, -1, 0], 2, false, true);
  add('leaves-footprint', [0, 2, 0], [1, -1, 0], 2, false, true);
  add('opposite-hemisphere-root', [0, 2, 0], [0, -1, 0], 2 * 6371000 + 4, false, true);
  add('unordered-prefix', [0, 2, 0], [0, -1, 0], .005, false, true);
  for (const x of [1e6, 2 ** 24, Math.fround(1e12)]) add('large-coordinate-cancellation', [x, 2, 0], [0, -1, 0], 2, false, true);
  add('outside-origin-domain', [1e16,2,0], [0,-1,0], 2, false, true);
  add('outside-direction-domain', [0,2,0], [1e16,0,0], 1, false, true);
  const rays = Buffer.alloc(cases.length * 48);
  cases.forEach((row, i) => {
    [...row.origin, row.end, ...row.direction, 0].forEach((value, j) => rays.writeFloatLE(value, i * 48 + j * 4));
    rays.writeUInt32LE(i, i * 48 + 32);
  });
  const { ray, manifest, window } = await loadRayTransport('specular');
  const raw = manifest.buildRayPassWGSL(ray, 'specular', { maxSpheres: 32, worldGeometry: true, globalRelief: true, primaryWater: false, cloudTransport: false });
  const code = window.EngineWgslModuleSelector.selectStageModuleSource(raw + createTerrainMaskPrefixWGSL() + `
struct PrefixProbeRay { originEnd:vec4f, direction:vec4f, address:vec4u }
@group(3) @binding(0) var<storage,read> prefixProbeRays:array<PrefixProbeRay>;
@group(3) @binding(1) var<storage,read_write> prefixProbeOutput:array<vec4u>;
@compute @workgroup_size(32)
fn prefixCertificateMain(@builtin(global_invocation_id) id:vec3u) {
 if(id.x>=arrayLength(&prefixProbeRays)){return;}
 let ray=prefixProbeRays[id.x];
 let certificate=terrainPrefixMasked(ray.originEnd.xyz,ray.direction.xyz,ray.originEnd.w);
 let admitted=${forceAdmit ? 'certificate || terrainPatch[0] > 0.0' : 'certificate'};
 var violations=0u;
 if(admitted){for(var step=0u;step<=128u;step++){
   let t=mix(0.01,ray.originEnd.w,f32(step)/128.0);
   if(!gravityBodySphereRootMasked(ray.originEnd.xyz,ray.direction.xyz,t)){violations++;}
 }}
 prefixProbeOutput[id.x]=vec4u(select(0u,1u,admitted),violations,ray.address.x,${MARKER}u);
}`, 'prefixCertificateMain');
  const fixture = { schema: 1, entryPoint: 'prefixCertificateMain', code,
    buffers: [{ id:'uniforms',path:'uniforms.bin',kind:'uniform' },{ id:'terrain',path:'terrain.bin',kind:'storage' },
      { id:'rays',path:'rays.bin',kind:'storage' },{id:'result',size:cases.length*16,kind:'storage'}],
    groups: [[{binding:0,buffer:'uniforms'},{binding:16,buffer:'terrain'}],[],[],[{binding:0,buffer:'rays'},{binding:1,buffer:'result'}]],
    dispatch:[Math.ceil(cases.length/32),1,1],output:'result',outputBytes:cases.length*16,
    completion:{strideWords:4,offsetWords:3,value:MARKER} };
  const reference = { cases, forceAdmit, scope:'Controlled f32 GPU falsification against unchanged canonical mask at129points/ray. Not a continuous portable proof, body-root equivalence, live terrain, frame cost or FPS.' };
  return { files:{'uniforms.bin':uniforms,'terrain.bin':terrain,'rays.bin':rays,
    'fixture.json':Buffer.from(JSON.stringify(fixture)),'reference.json':Buffer.from(JSON.stringify(reference,null,2))},reference };
}
export function verifyTerrainPrefixReport(report, reference) {
  if(report.status!=='PASS'||report.errors?.length!==0||report.completionRecords!==reference.cases.length||report.words?.length!==reference.cases.length*4
    ||report.words.some(w=>!Number.isInteger(w)||w<0||w>0xffffffff))throw Error('Prefix GPU completion/report shape');
  let admitted=0,rejected=0;
  reference.cases.forEach((row,i)=>{
    const [yes,violations,index,marker]=report.words.slice(i*4,i*4+4);
    if(index!==i||marker!==MARKER||yes>1)throw Error('Prefix GPU completion row');
    if(violations||row.mustAdmit&&yes!==1||row.mustReject&&yes!==0)throw Error('Prefix mask certificate failed: '+row.name);
    if(yes)admitted++;else rejected++;
  });
  if(!admitted||!rejected)throw Error('Nondiscriminating prefix corpus');
  return {status:'PASS',rows:reference.cases.length,admitted,rejected,scope:reference.scope};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const [mode,output,arg,...extra]=process.argv.slice(2),forceAdmit=mode?.endsWith('-control');
  if(!output||extra.length||!['generate','run','verify','generate-control','run-control','verify-control'].includes(mode))throw Error('Expected mode directory [executor/report]');
  const data=await createTerrainPrefixFixture({forceAdmit}),dir=resolve(output);
  if(mode.startsWith('generate')){await mkdir(dir,{recursive:true});for(const [n,b]of Object.entries(data.files))await writeFile(join(dir,n),b);console.log(data.reference.cases.length);}
  else if(mode.startsWith('run'))console.log(await executeGpuBufferFixture(dir,arg,data.files));
  else console.log(JSON.stringify(verifyTerrainPrefixReport(await readExecutedGpuBufferFixture(dir,arg,data.files),data.reference)));
}
