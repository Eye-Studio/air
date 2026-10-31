import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {gunzipSync} from 'node:zlib';
import vm from 'node:vm';
import {decodeSolarLeafWorkload} from './candidates/solar-leaf-workload.mjs';
import {buildSolarSurfaceReliefReplay} from './candidates/solar-surface-relief-replay.mjs';
import {assertSinglePointReliefPacket} from './candidates/single-point-relief-capability.mjs';
import {specializeSinglePointReliefSource} from './candidates/single-point-relief-source.mjs';
const [input,destination,...extra]=process.argv.slice(2);
if(!input||!destination||extra.length)throw Error('Expected real packet and fixture directory');
const bytes=await readFile(resolve(input));
const raw=input.endsWith('.gz')?gunzipSync(bytes,{maxOutputLength:128*1024*1024}):bytes;
const packet=await decodeSolarLeafWorkload(new Uint8Array(raw));
const replay=await buildSolarSurfaceReliefReplay(packet);
const data=new DataView(replay.relief.buffer,replay.relief.byteOffset,replay.relief.length);
const floats=new Float32Array(replay.relief.length/4);
for(let i=0;i<floats.length;i++)floats[i]=data.getFloat32(i*4,true);
const capability=assertSinglePointReliefPacket(floats);
const context={window:{}};vm.createContext(context);
vm.runInContext(await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),context);
const {functionRange,selectStageModuleSource}=context.window.EngineWgslModuleSelector;
const original=new TextDecoder('utf-8',{fatal:true}).decode(packet.sections.expand);
const specialized=specializeSinglePointReliefSource(original,functionRange);
const sample=functionRange(specialized,'globalReliefSampleHeight');
const control=specialized.slice(0,sample.start)+'fn globalReliefSampleHeight(lat:f32,lon:f32)->f32{return 0.0;}'+specialized.slice(sample.end);
const count=replay.count+105;
const entry=`
struct SinglePointNumericResult { values:vec4f, normalRoot:vec4f, rootNormal:vec4f, stamp:vec4u }
@group(3) @binding(0) var<storage,read> singlePointNumericLeaves:array<SpecularCompactPixel>;
@group(3) @binding(1) var<storage,read_write> singlePointNumericResults:array<SinglePointNumericResult>;
@compute @workgroup_size(32)
fn singlePointNumericMain(@builtin(global_invocation_id) id:vec3u){
 if(id.x>=${count}u){return;}
 var pos:vec3f;
 if(id.x<${replay.count}u){
  let leaf=singlePointNumericLeaves[id.x].leaf;pos=leaf.ro+leaf.rd*leaf.hit.t;
 }else{
  let n=id.x-${replay.count}u;
  let latitudes=array<f32,7>(-90.0,-89.99,-45.0,0.0,45.0,89.99,90.0);
  let longitudes=array<f32,5>(-180.0,-179.999,0.0,179.999,180.0);
  let heights=array<f32,3>(-100.0,100.0,200000.0);
  let lat=radians(latitudes[(n/5u)%7u]);let lon=radians(longitudes[n%5u]);
  let direction=vec3f(cos(lat)*sin(lon),sin(lat),cos(lat)*cos(lon));
  pos=uBodyCenter()+direction*(uGravityBodyRadius()+heights[n/35u]);
 }
 let ll=globalReliefLatLon(globalReliefDirection(pos));
 let height=globalReliefSampleHeight(ll.x,ll.y);
 let field=globalReliefField(pos);
 let normal=globalReliefNormal(pos);
 let ro=pos+normal*20.0;let rd=-normal;
 let root=intersectGlobalReliefDistance(ro,rd,0.01,1.0e12);
 var rootNormal=vec3f(0.0);
 if(root>=0.0){rootNormal=globalReliefNormal(ro+rd*root);}
 singlePointNumericResults[id.x]=SinglePointNumericResult(vec4f(height,field,ll),vec4f(normal,root),
  vec4f(rootNormal,select(0.0,1.0,globalReliefHeaderOk())),vec4u(id.x,0u,0u,0x73747031u));
}`;
const dir=resolve(destination);await mkdir(dir,{recursive:true});
const relief=new Uint8Array(replay.relief.length+64);relief.set(replay.relief);
for(const[name,buffer]of Object.entries({uniforms:replay.uniforms,relief,leaves:replay.leaves}))await writeFile(join(dir,name+'.bin'),buffer);
const sources={original,specialized,control};const hashes={};
const sha=s=>createHash('sha256').update(s).digest('hex');
for(const[arm,source]of Object.entries(sources)){
 const code=selectStageModuleSource(source+entry,'singlePointNumericMain');hashes[arm]=sha(code);
 if(process.env.AIR_WGSL_VALIDATOR){
  const check=spawnSync(process.env.AIR_WGSL_VALIDATOR,[],{input:code,encoding:'utf8',windowsHide:true,timeout:30000});
  if(check.error||check.status!==0)throw Error(`Numeric fixture Naga ${arm}: ${check.error??check.stdout+check.stderr}`);
 }
 const fixture={schema:1,entryPoint:'singlePointNumericMain',code,
  buffers:[{id:'uniforms',path:'uniforms.bin',kind:'uniform'},{id:'relief',path:'relief.bin',kind:'storage'},
   {id:'leaves',path:'leaves.bin',kind:'storage'},{id:'result',size:count*64,kind:'storage'}],
  groups:[[{binding:0,buffer:'uniforms'},{binding:18,buffer:'relief'}],[],[],[{binding:0,buffer:'leaves'},{binding:1,buffer:'result'}]],
  dispatch:[Math.ceil(count/32),1,1],output:'result',outputBytes:count*64,completion:{strideWords:16,offsetWords:15,value:0x73747031}};
 await writeFile(join(dir,arm+'.json'),JSON.stringify(fixture));
}
const receipt={schema:1,count,actualSurfacePositions:replay.count,syntheticGeographicCases:105,capability,
 bindingPaddingBytes:64,nagaValidated:!!process.env.AIR_WGSL_VALIDATOR,sourceRevision:packet.metadata.buildInfo?.revision,packetSHA256:sha(raw),codeSHA256:hashes,
 scope:'Actual v3 fine+513 point heights/field/normals/roots plus synthetic pole/seam/altitude cases; original published Expand solver policy in both arms. No whole scene/FPS claim.'};
await writeFile(join(dir,'receipt.json'),JSON.stringify(receipt,null,2));console.log(JSON.stringify(receipt));
