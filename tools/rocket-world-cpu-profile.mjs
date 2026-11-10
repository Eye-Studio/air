import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {buildRocketPadProfileFixture} from './helpers/rocket-pad-profile-fixture.mjs';
import {createPointProfileFetch} from './helpers/point-profile-fetch.mjs';
import {createReliefViewRayQuery} from '../engine/terrain/relief-view-query.mjs';
import {fineReliefPlan} from '../engine/terrain/fine-relief.mjs';
import {pointReliefPlan} from '../engine/terrain/point-relief-demand.mjs';
import {summarizeMs} from './rocket-idle-cpu-profile.mjs';
const xyz=v=>({x:v[0],y:v[1],z:v[2]});
const sha=b=>createHash('sha256').update(b).digest('hex');

export async function profileRocketWorld(origin){
  assert.equal(new URL(origin).protocol,'https:');
  const start=performance.now(),f=await buildRocketPadProfileFixture({pointFetch:createPointProfileFetch(origin)});
  const setupMs=performance.now()-start,{scene,metadata:m}=f;
  assert.equal(scene.relief[0],3);assert.equal(m.realdata.pointStatus.status,'ready');
  const cases=[];
  for(const mode of ['stationary','millimetre-drift','slow-turn']){
    const query=createReliefViewRayQuery({radius:m.radius,relief:scene.payload.relief,packet:scene.relief});
    const sampler=scene.world.createSurfaceViewDetailSampler();
    const raw={centerRay:[],footprint:[],plan:[],total:[]};let previousPoint=null,measuredBefore;
    for(let i=0;i<80;i++){
      const position=xyz(m.cameraWorld.map((v,k)=>v+(mode==='millimetre-drift'?scene.metadata.east[k]*i*.001:0)));
      const angle=mode==='slow-turn'?i*.0001:0,c=Math.cos(angle),s=Math.sin(angle);
      const basis={forward:xyz(m.basis.forward.map((v,k)=>v*c+m.basis.right[k]*s)),
        right:xyz(m.basis.right.map((v,k)=>v*c-m.basis.forward[k]*s)),up:xyz(m.basis.up)};
      if(i===20)measuredBefore=query.stats();
      const t0=performance.now();
      const interest=scene.world.surfaceViewInterest(position,basis.forward,scene.body,query);
      const t1=performance.now();
      const detail=sampler.sample(position,basis,scene.body,{timeMs:i*1000/60,
        fovDegrees:m.fov,aspect:m.width/m.height,surfaceRayQuery:query});
      const t2=performance.now();
      const target=detail?.interest??interest;
      fineReliefPlan(target.lat,target.lon);
      const posting=Math.max(target.distance,.01)*Math.tan(m.fov*Math.PI/360)/m.height;
      if(posting<=(previousPoint?36:30))previousPoint=pointReliefPlan(target.lat,target.lon,previousPoint);
      const t3=performance.now();
      if(i>=20){raw.centerRay.push(t1-t0);raw.footprint.push(t2-t1);raw.plan.push(t3-t2);raw.total.push(t3-t0);}
    }
    const after=query.stats();
    cases.push({mode,samples:60,raw,timings:Object.fromEntries(Object.entries(raw).map(([k,v])=>[k,summarizeMs(v)])),
      queryCounts:Object.fromEntries(Object.entries(after).map(([k,v])=>[k,k==='resident'?v:v-measuredBefore[k]])),sampler:sampler.stats()});
  }
  const hashes={};
  for(const path of ['engine/world.js','engine/terrain/relief-view-query.mjs','engine/terrain/fine-relief.mjs',
    'engine/terrain/point-relief-demand.mjs','tools/helpers/rocket-pad-profile-fixture.mjs'])
    hashes[path]=sha((await readFile(new URL('../'+path,import.meta.url),'utf8')).replaceAll('\r\n','\n'));
  return {schema:1,setupMs,hashes,packetSha256:sha(Buffer.from(scene.relief.buffer,scene.relief.byteOffset,scene.relief.byteLength)),
    view:m,cases,scope:'Actual authored Rocket F64 CPU view rays and geographic plans; excludes async streaming/decode/upload, rendering, DOM and ordinary FPS'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const [origin,out]=process.argv.slice(2);assert.ok(origin&&out);const report=await profileRocketWorld(origin);
  await writeFile(out,JSON.stringify(report),{flag:'wx'});
  console.log(JSON.stringify({setupMs:report.setupMs,cases:report.cases.map(({mode,timings,queryCounts})=>({mode,timings,queryCounts}))}));
}
