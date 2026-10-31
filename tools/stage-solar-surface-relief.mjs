import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {decodeSolarLeafWorkload} from './candidates/solar-leaf-workload.mjs';
import {buildSolarSurfaceReliefReplay} from './candidates/solar-surface-relief-replay.mjs';
import {applySolarParentERPSource} from './candidates/solar-parent-erp.mjs';
import {applySolarComposedERPSource} from './candidates/solar-composed-erp.mjs';
const [input,destination,candidate='baseline',caller='surface-sun',...extra]=process.argv.slice(2);
if(!input||!destination||extra.length||!['baseline','parent','composed','omitted-control'].includes(candidate))throw Error('Expected actual packet, fixture directory, optional candidate and caller');
const stored=await readFile(resolve(input)),bytes=input.endsWith('.gz')?gunzipSync(stored,{maxOutputLength:128*1024*1024}):stored;
const packet=await decodeSolarLeafWorkload(bytes);
const sourceTransform={parent:applySolarParentERPSource,composed:applySolarComposedERPSource}[candidate];
const r=await buildSolarSurfaceReliefReplay(packet,{sourceTransform,caller}),dir=resolve(destination);
if(candidate==='omitted-control'){
 const anchor='let root=intersectGlobalReliefDistance(queryOrigin,sunDir,0.01,1.0e12);';
 if(r.code.split(anchor).length!==2)throw Error('Omitted query control anchor drift');
 // Keep the resource/closure statically reachable, but omit this real positive-
 // Sun invocation. Completion remains valid; the independent counter must fail.
 r.code=r.code.replace(anchor,'var root=-1.0; if(u.sunDirIntensity.w<0.0){root=intersectGlobalReliefDistance(queryOrigin,sunDir,0.01,1.0e12);}');
}
await mkdir(dir,{recursive:true});
for(const[name,data]of Object.entries({leaves:r.leaves,pixels:new Uint8Array(r.pixels.buffer),uniforms:r.uniforms,relief:r.relief}))
 await writeFile(join(dir,name+'.bin'),data);
const fixture={schema:1,entryPoint:r.entryPoint,code:r.code,
 buffers:[{id:'uniforms',path:'uniforms.bin',kind:'uniform'},{id:'relief',path:'relief.bin',kind:'storage'},
  {id:'leaves',path:'leaves.bin',kind:'storage'},{id:'result',size:r.count*16,kind:'storage'}],
 groups:[[{binding:0,buffer:'uniforms'},{binding:18,buffer:'relief'}],[],[],[{binding:0,buffer:'leaves'},{binding:1,buffer:'result'}]],
 dispatch:[Math.ceil(r.count/32),1,1],output:'result',outputBytes:r.count*16,
 completion:{strideWords:4,offsetWords:3,value:new Uint32Array(new Float32Array([1234]).buffer)[0]}};
await writeFile(join(dir,'fixture.json'),JSON.stringify(fixture));
const sha=data=>createHash('sha256').update(data).digest('hex');
const receipt={candidate,caller,count:r.count,inputSummary:r.inputSummary,scope:r.scope,sourceRevision:packet.metadata.buildInfo?.revision,
 packetSHA256:sha(bytes),codeSHA256:sha(r.code),tileIndex:packet.metadata.tileIndex,frameSerial:packet.metadata.frameSerial};
await writeFile(join(dir,'receipt.json'),JSON.stringify(receipt,null,2));
console.log(JSON.stringify(receipt));
