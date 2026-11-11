import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {setTimeout as pause} from 'node:timers/promises';
import {writeFile,readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {buildRocketPadProfileFixture} from './helpers/rocket-pad-profile-fixture.mjs';
import {createPointProfileFetch} from './helpers/point-profile-fetch.mjs';
import {createPlanetCameraRelief} from '../engine/terrain/planet-relief-stream.mjs';
import {createReliefViewRayQuery} from '../engine/terrain/relief-view-query.mjs';
import {summarizeMs} from './rocket-idle-cpu-profile.mjs';

const xyz=([x,y,z])=>({x,y,z});
const sha=b=>createHash('sha256').update(b).digest('hex');

/** Actual CPU demand feeds back each published surface into subsequent rays.
 * The GPU transaction is a counter port, NOT an executed RHI migration. */
export async function profileRocketCameraLifecycle(origin){
  assert.equal(new URL(origin).protocol,'https:');
  const fixture=await buildRocketPadProfileFixture({pointFetch:createPointProfileFetch(origin)});
  const {scene,metadata}=fixture,requests=[],controller=new AbortController();
  const fetchPort=async(path,options={})=>{
    assert.match(path,/^\/(?:assets\/world\/terrain\/global\/|world-data\/terrain-detail\/copernicus-point-v1\/)/);
    assert.ok(requests.length<32,'Bounded source requests');
    const response=await fetch(new URL(path,origin),{...options,redirect:'error',
      signal:AbortSignal.any([controller.signal,options.signal,AbortSignal.timeout(15000)].filter(Boolean))});
    const bytes=await response.arrayBuffer();assert.ok(bytes.byteLength<=16*1024*1024);
    requests.push({path,status:response.status,bytes:bytes.byteLength,sha256:sha(Buffer.from(bytes))});
    const headers=new Headers(response.headers);headers.delete('content-encoding');headers.set('content-length',String(bytes.byteLength));
    return new Response(bytes,{status:response.status,headers});
  };
  const residency=createPlanetCameraRelief({initial:scene.payload,radius:scene.body.radius,
    fetch:fetchPort,pointDetail:true,protectPrimary:true});
  let query,surface,preparations=0,commits=0,disposals=0;
  function step(i,mode){
    const start=performance.now(),current=residency.viewSurface();
    if(current!==surface){surface=current;query=createReliefViewRayQuery({radius:scene.body.radius,...current});}
    const drift=mode==='millimetre-drift'?i*.001:0;
    const position=xyz(metadata.cameraWorld.map((v,k)=>v+scene.metadata.east[k]*drift));
    const angle=mode==='slow-turn'?i*.0001:0,c=Math.cos(angle),s=Math.sin(angle);
    const forward=xyz(metadata.basis.forward.map((v,k)=>v*c+metadata.basis.right[k]*s));
    const interest=scene.world.surfaceViewInterest(position,forward,scene.body,query);
    const metresPerPixel=Math.max(interest.distance,.01)*Math.tan(metadata.fov*Math.PI/360)/metadata.height;
    const status=residency.request({primary:scene.payload,...interest,metresPerPixel});
    const published=residency.publish(()=>{preparations++;return{commit(){commits++;},dispose(){disposals++;}};});
    return{ms:performance.now()-start,status,published,interest,schema:surface.packet[0]};
  }
  try{
    const deadline=performance.now()+30000;
    while(!commits&&performance.now()<deadline){step(0,'stationary');await pause(10);}
    assert.equal(commits,1,'Actual camera source must publish');
    assert.equal(residency.viewSurface().packet[0],4);
    const cases=[];
    for(const mode of ['stationary','millimetre-drift','slow-turn']){
      const before={requests:requests.length,preparations,commits,disposals},frames=[];
      for(let i=0;i<100;i++){const frame=step(i,mode);if(i>=20)frames.push(frame);await pause(0);}
      const after={requests:requests.length,preparations,commits,disposals};
      cases.push({mode,frames,timing:summarizeMs(frames.map(f=>f.ms)),before,after,status:residency.stats(),query:query.stats()});
    }
    const sources={};
    for(const path of ['tools/rocket-camera-lifecycle-profile.mjs','engine/terrain/planet-relief-stream.mjs',
      'engine/terrain/relief-camera-residency.mjs','engine/terrain/relief-view-query.mjs','engine/terrain/point-relief-demand.mjs']){
      const bytes=await readFile(new URL('../'+path,import.meta.url));sources[path]={sha256:sha(bytes),base64:bytes.toString('base64')};
    }
    return{schema:1,metadata,requests,preparations,commits,disposals,cases,sources,
      scope:'Authored real-data CPU camera residency feedback; fake GPU commit port. No physics, imagery, renderer, browser RAF or ordinary FPS.'};
  }finally{controller.abort();residency.dispose();await residency.whenIdle();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const[origin,out]=process.argv.slice(2);assert.ok(origin&&out);
  const report=await profileRocketCameraLifecycle(origin);await writeFile(out,JSON.stringify(report),{flag:'wx'});
  console.log(JSON.stringify({preparations:report.preparations,commits:report.commits,requests:report.requests.length,
    cases:report.cases.map(({mode,timing,before,after})=>({mode,timing,before,after}))}));
}
