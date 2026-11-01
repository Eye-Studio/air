import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import {unpackSolarWitness} from '../rhi/solar-witness-packet.mjs';
import {buildSolarWitnessBodyReplay} from './solar-witness-body-replay.mjs';
import {assertParentFineReliefPacket} from '../engine/terrain/parent-fine-capability.mjs';
import {specializeParentFineReliefSource} from '../shaders/webgpu/overview-relief-source.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
/** Derived parent-only inputs from a retained real packet, not a claim of
 * captured parent-only scene rays or whole-renderer equivalence/performance.
 */
export async function buildParentFineReplay(decoded){
  const replay=await buildSolarWitnessBodyReplay(decoded,'baseline');
  const full=new Float32Array(replay.relief.slice().buffer),d=full[15];
  const expected=16+full[2]*full[3]+602*602;
  if(full[0]!==3||d!==expected||full[d]!==1||full[d+1]!==0)throw Error('Single-point parent-v1/fine source required');
  const relief=full.slice(0,d);relief[0]=1;relief[6]=full[d+3];relief[15]=0;
  assertParentFineReliefPacket(relief);
  const context={window:{}};vm.createContext(context);
  vm.runInContext(await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),context);
  const selector=context.window.EngineWgslModuleSelector;
  const candidate=selector.selectStageModuleSource(specializeParentFineReliefSource(replay.code,selector.functionRange),replay.entryPoint);
  const rays=[Array.from(new Float32Array(replay.directions.buffer).subarray(0,3))];
  for(let i=0;i<64;i++){
    const y=1-2*(i+.5)/64,angle=i*Math.PI*(3-Math.sqrt(5)),r=Math.sqrt(1-y*y);
    rays.push([r*Math.cos(angle),y,r*Math.sin(angle)]);
  }
  for(const delta of [-.01,-.001,-.0001,.0001,.001,.01])for(let axis=0;axis<3;axis++){
    const ray=rays[0].slice();ray[axis]+=delta;const n=Math.hypot(...ray);rays.push(ray.map(v=>v/n));
  }
  const directions=new Float32Array(rays.length*4);rays.forEach((r,i)=>directions.set(r,i*4));
  const reliefBytes=new Uint8Array(relief.buffer);
  return {reference:replay.code,candidate,entryPoint:replay.entryPoint,count:rays.length,
    uniform:replay.uniforms,terrain:replay.terrain,relief:reliefBytes,directions:new Uint8Array(directions.buffer),
    metadata:{scope:'Derived authentic parent ERP resources, controlled directions; body plus atmosphere integral only. Not complete Solar, image, cost, startup or FPS.',
      originalReliefSHA256:sha(replay.relief),parentReliefSHA256:sha(reliefBytes),parentDescriptorOffset:d,
      recordSHA256:sha(replay.record),sourceSHA256:sha(replay.source)}};
}
export async function stageParentFineReplay(input,destination){
  const stored=await readFile(resolve(input));if(stored.length>73*1024*1024)throw Error('Capture budget');
  const bytes=input.endsWith('.gz')?gunzipSync(stored,{maxOutputLength:73*1024*1024}):stored;
  const replay=await buildParentFineReplay(await unpackSolarWitness(new Uint8Array(bytes)));
  const out=resolve(destination);await mkdir(out);
  const buffers={uniform:replay.uniform,terrain:replay.terrain,relief:replay.relief,directions:replay.directions};
  for(const [id,data]of Object.entries(buffers))await writeFile(join(out,id+'.bin'),data,{flag:'wx'});
  // Independently valid fine metadata, but omit its heights to discriminate
  // actual fine sampling rather than merely checking two disabled outputs.
  const omitted=new Float32Array(replay.relief.slice().buffer),offset=omitted[9];
  omitted.fill(Math.min(omitted[5],Math.max(omitted[4],0)),offset);
  assertParentFineReliefPacket(omitted);
  await writeFile(join(out,'omitted-relief.bin'),new Uint8Array(omitted.buffer),{flag:'wx'});
  for(const arm of ['reference','candidate','omission']){
    const code=arm==='reference'?replay.reference:replay.candidate;
    const fixture={schema:1,entryPoint:replay.entryPoint,code,
      buffers:Object.keys(buffers).map(id=>({id,path:id==='relief'&&arm==='omission'?'omitted-relief.bin':id+'.bin',kind:id==='uniform'?'uniform':'storage'}))
        .concat({id:'output',size:replay.count*32,kind:'storage'}),
      groups:[[{binding:0,buffer:'uniform'},{binding:16,buffer:'terrain'},{binding:18,buffer:'relief'}],[],[],[{binding:0,buffer:'directions'},{binding:1,buffer:'output'}]],
      dispatch:[Math.ceil(replay.count/32),1,1],output:'output',outputBytes:replay.count*32,
      completion:{strideWords:8,offsetWords:7,value:1150959616}};
    await writeFile(join(out,arm+'.json'),JSON.stringify(fixture),{flag:'wx'});
  }
  const receipt={...replay.metadata,count:replay.count,captureSHA256:sha(bytes),
    referenceSHA256:sha(replay.reference),candidateSHA256:sha(replay.candidate),
    inputs:Object.fromEntries(Object.entries(buffers).map(([id,data])=>[id,sha(data)])),omissionSHA256:sha(new Uint8Array(omitted.buffer))};
  await writeFile(join(out,'receipt.json'),JSON.stringify(receipt,null,2),{flag:'wx'});return receipt;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const [input,destination,...extra]=process.argv.slice(2);
  if(!input||!destination||extra.length)throw Error('Expected capture.airsolar[.gz] NEW-directory');
  console.log(JSON.stringify(await stageParentFineReplay(input,destination)));
}
