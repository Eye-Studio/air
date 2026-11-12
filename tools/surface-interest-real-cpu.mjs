import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {createHash} from 'node:crypto';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {buildRocketPadProfileFixture} from './helpers/rocket-pad-profile-fixture.mjs';
import {createPointProfileFetch} from './helpers/point-profile-fetch.mjs';
import {withRocketNearGroundCamera} from './helpers/rocket-near-ground-fixture.mjs';
import {withRocketCameraRelief} from './helpers/rocket-camera-relief-fixture.mjs';
import {createReliefViewRayQuery} from '../engine/terrain/relief-view-query.mjs';
import {createSurfaceInterestSampler} from '../engine/terrain/surface-interest-sampler.mjs';

const xyz=([x,y,z])=>({x,y,z});
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');

async function run(origin,directory){
  const url=new URL(origin);assert.equal(url.protocol,'https:');
  assert.ok(!url.username&&!url.password&&url.pathname==='/'&&!url.search&&!url.hash,'Exact HTTPS origin');
  const out=resolve(directory);await mkdir(out);
  const save=(name,value)=>writeFile(join(out,name),Buffer.isBuffer(value)?value:JSON.stringify(value,null,2),{flag:'wx'});
  const report={schema:1,passed:false,origin,order:['A','B','B','A','A','B'],cohorts:[],
    scope:'Real v4 CPU IO-center-interest control; virtual 60Hz moving requests, NOT browser FPS, rendering, physics or GPU evidence'};
  try{
    const setup=performance.now();
    let fixture=await buildRocketPadProfileFixture({pointFetch:createPointProfileFetch(origin)});
    fixture=withRocketNearGroundCamera(fixture);
    fixture=await withRocketCameraRelief(fixture,origin);
    report.setupMs=performance.now()-setup;
    const {scene,metadata}=fixture;assert.equal(scene.relief[0],4,'Actual actor/camera v4 required');
    const packet=Buffer.from(scene.relief.buffer,scene.relief.byteOffset,scene.relief.byteLength);
    await save('relief-packet.bin',packet);
    report.packet={bytes:packet.length,sha256:sha(packet),version:scene.relief[0]};
    const east=scene.metadata.east,forward=xyz(metadata.basis.forward);
    assert.ok(east.length===3&&east.every(Number.isFinite));
    const path=Array.from({length:60},(_,index)=>({index,timeMs:index*1000/60,
      position:xyz(metadata.cameraWorld.map((v,axis)=>v+east[axis]*index*.005))}));
    report.settings={requests:60,virtualHz:60,intervalMs:100,eastMetresPerFrame:.005,
      cameraWorld:metadata.cameraWorld,forward,east,body:scene.body,nearGround:metadata.nearGroundCamera,
      cameraResidency:metadata.cameraResidency,
      reuseMeaning:'Unrefreshed values are IO hints less than 100ms old, NOT exact current intersections'};
    await save('path.json',path);await save('settings.json',report.settings);
    const sources=['tools/surface-interest-real-cpu.mjs','tools/helpers/rocket-pad-profile-fixture.mjs',
      'tools/helpers/point-profile-fetch.mjs','tools/helpers/rocket-near-ground-fixture.mjs',
      'tools/helpers/rocket-camera-relief-fixture.mjs','engine/world.js',
      'engine/terrain/relief-view-query.mjs','engine/terrain/surface-interest-sampler.mjs'];
    report.sourceHashes={};
    for(const name of sources){const bytes=await readFile(new URL('../'+name,import.meta.url));
      report.sourceHashes[name]=sha(bytes);await save('source-'+name.replaceAll('/','__'),bytes);}
    let baseline;
    for(const [index,role]of report.order.entries()){
      const query=createReliefViewRayQuery({radius:scene.body.radius,relief:scene.payload.relief,packet:scene.relief});
      const before=query.stats(),refreshFrames=[],results=[],requests=[];let frameIndex=0,lastRefresh=-1;
      const sample=(position,direction,body,provider)=>{
        const value=scene.world.surfaceViewInterest(position,direction,body,provider);
        refreshFrames.push(frameIndex);lastRefresh=frameIndex;
        if(role==='B')assert.deepEqual(value,baseline[frameIndex],'Refresh must equal baseline at actual frame '+frameIndex);
        return value;
      };
      const sampler=createSurfaceInterestSampler({sample,intervalMs:100});
      const start=performance.now();
      for(const frame of path){
        frameIndex=frame.index;
        const value=role==='A'?sample(frame.position,forward,scene.body,query):sampler.sample({
          position:frame.position,forward,body:scene.body,surfaceRayQuery:query,timeMs:frame.timeMs});
        results.push(value);
        const ageMs=frame.timeMs-path[lastRefresh].timeMs;
        assert.ok(ageMs>=0&&ageMs<=100,'Bounded IO hint age');
        requests.push({index:frameIndex,refresh:lastRefresh===frameIndex,sourceFrame:lastRefresh,ageMs,result:value});
      }
      const cpuWallMs=performance.now()-start,after=query.stats();
      if(role==='A'){if(!baseline)baseline=results;else assert.deepEqual(results,baseline,'Fresh baseline path repeat');}
      const counts=Object.fromEntries(Object.entries(after).map(([key,value])=>[key,key==='resident'?value:value-before[key]]));
      assert.equal(refreshFrames.length,role==='A'?60:refreshFrames.length);
      if(role==='B')assert.ok(refreshFrames.length>0&&refreshFrames.length<60,'Moving-path callback reduction required');
      const row={index,role:role==='A'?'baseline':'sampled',callbackCount:refreshFrames.length,
        refreshFrames,queryStats:counts,fieldSamples:counts.samples,cpuWallMs,requests};
      report.cohorts.push(row);await save('cohort-'+index+'.json',row);
    }
    const a=report.cohorts.filter(c=>c.role==='baseline'),b=report.cohorts.filter(c=>c.role==='sampled');
    report.totals={baselineCallbacks:a.reduce((n,c)=>n+c.callbackCount,0),sampledCallbacks:b.reduce((n,c)=>n+c.callbackCount,0),
      baselineFieldSamples:a.reduce((n,c)=>n+c.fieldSamples,0),sampledFieldSamples:b.reduce((n,c)=>n+c.fieldSamples,0)};
    report.passed=true;
  }catch(error){report.error=String(error);throw error;}
  finally{await save('report.json',report);}
  return report;
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const [origin,out,...extra]=process.argv.slice(2);assert.ok(origin&&out&&!extra.length,'Expected explicit ORIGIN OUT directory');
  const report=await run(origin,out);console.log(JSON.stringify({passed:report.passed,setupMs:report.setupMs,totals:report.totals,
    cohorts:report.cohorts.map(({index,role,callbackCount,fieldSamples,cpuWallMs})=>({index,role,callbackCount,fieldSamples,cpuWallMs})),scope:report.scope}));
}
