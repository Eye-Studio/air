import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import vm from 'node:vm';
import { loadRayTransport } from './helpers/ray-transport.mjs';
const { manifest, ray } = await loadRayTransport('direct');
const params={maxSpheres:32,worldGeometry:true,primaryWater:false,cloudTransport:false,skyWavefront:true};
test('shared stage getter is opt-in, rejects mixed topology and agrees with cloud-bank ABI',()=>{
 assert.equal(manifest.getDirectTransportStages(),manifest.DIRECT_TRANSPORT_STAGES);
 assert.equal(manifest.getDirectTransportStages({skyWavefront:false}),manifest.DIRECT_TRANSPORT_STAGES);
 for(const value of [null,0,1,'true'])assert.throws(()=>manifest.getDirectTransportStages({...params,skyWavefront:value}),/boolean/);
 for(const change of [{worldGeometry:false},{primaryWater:true},{skyFrame:true},{skyViewLut:true},{cooperativeAtmosphere:true},{primarySkyDeferred:true}])
  assert.throws(()=>manifest.getDirectTransportStages({...params,...change}),/ordinary dry world/);
 for(const cloudTransport of [false,true]){
  const graph=manifest.buildDirectTransportWGSL(ray,{...params,cloudTransport});
  assert.deepEqual(Object.keys(graph.files),Array.from(manifest.getDirectTransportStages(params),s=>s.file));
  assert.equal(graph.manifest.bytesPerPixel,128);
  assert.equal(manifest.getDirectTransportStages(params)[1].workgroupsZ,12);
 }
});
test('browser candidate requires explicit loopback profiling; RHI and resource scheduling share the flag',()=>{
 const app=readFileSync(new URL('../env/browser/app.js',import.meta.url),'utf8');
 const definition=app.match(/const skyWavefrontRequested =[\s\S]*?;/)?.[0];assert.ok(definition);
 for(const hostname of ['localhost','127.0.0.1','[::1]','airengine.tech','192.168.2.80'])for(const framePerfEnabled of [false,true]){
  const scope={URLSearchParams,location:{hostname,search:'?skyWavefront=1'},framePerfEnabled};
  vm.runInNewContext(definition+'\nthis.enabled=skyWavefrontRequested;',scope);
  assert.equal(scope.enabled,framePerfEnabled&&['localhost','127.0.0.1','[::1]'].includes(hostname));
 }
 const pro=readFileSync(new URL('../rhi/webgpu-pro-pipelines.js',import.meta.url),'utf8');
 assert.match(app,/skyWavefront: skyWavefrontRequested/);
 assert.match(pro,/getDirectTransportStages\(\{ skyWavefront/);
 assert.match(pro,/skyViewLut, skyWavefront,/);
 assert.match(pro,/stages: transports\.direct\.stages, label: 'direct'/);
 const rhi=readFileSync(new URL('../rhi/webgpu.js',import.meta.url),'utf8');
 assert.match(rhi,/skyWavefront = false/);assert.match(rhi,/skyViewLut,\s*skyWavefront,/);
});
test('actual shared clear/cloud and planet-relief wavefront modules validate in Naga',{skip:!process.env.AIR_WGSL_VALIDATOR},()=>{
 for(const cloudTransport of [false,true])for(const globalRelief of [false,true]){
  const graph=manifest.buildDirectTransportWGSL(ray,{...params,cloudTransport,globalRelief});
  for(const [name,source]of Object.entries(graph.files)){
   const result=spawnSync(process.env.AIR_WGSL_VALIDATOR,[],{input:source,encoding:'utf8',timeout:30000});
   assert.equal(result.status,0,name+': '+(result.error||result.stderr));
  }
 }
});
