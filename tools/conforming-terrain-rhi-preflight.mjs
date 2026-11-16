import {createHash} from 'node:crypto';
import {existsSync,statSync,writeFileSync} from 'node:fs';
import {dirname,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {buildRocketPadProfileFixture} from './helpers/rocket-pad-profile-fixture.mjs';
import {createPointProfileFetch} from './helpers/point-profile-fetch.mjs';
import {withRocketCameraRelief} from './helpers/rocket-camera-relief-fixture.mjs';
import {rocketRhiFrameInput} from './helpers/rocket-rhi-frame-input.mjs';
import {buildConformingTerrainRhiSeed} from './helpers/conforming-terrain-rhi-seed.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
const freeze=v=>{if(v&&typeof v==='object'){Object.values(v).forEach(freeze);Object.freeze(v);}return v;};
const scope='CPU current-fixture acquisition/residency may query terrain; seed matching/restoration adds no source samples. No GPU/full-scene qualification.';

/** Ports exist for synthetic tests only; CLI uses the exact current profile,
 * residency and RHI-input functions with their existing bounded fetch policy.
 * TLS trust is Node's caller-configured trust; no certificate bypass/fallback.
 */
export async function runConformingTerrainRhiPreflight(origin,outputPath,{buildFixture=buildRocketPadProfileFixture,
  composeCamera=withRocketCameraRelief,makeInput=rocketRhiFrameInput,makeSeed=buildConformingTerrainRhiSeed}={}){
  if(typeof outputPath!=='string'||!outputPath.trim())throw TypeError('Explicit NEW output file required');
  const output=resolve(outputPath);
  if(existsSync(output)||!statSync(dirname(output)).isDirectory())throw Error('NEW output file in existing directory required');
  if(![buildFixture,composeCamera,makeInput,makeSeed].every(x=>typeof x==='function'))throw TypeError('Explicit preflight functions required');
  const stages=[];
  try{
    // Validate HTTPS/root/no-credentials before any acquisition function runs.
    const pointFetch=createPointProfileFetch(origin);
    stages.push('build-current-rocket-pad-fixture');
    const base=await buildFixture({pointFetch});
    stages.push('request-current-camera-residency');
    const fixture=await composeCamera(base,origin);
    stages.push('build-current-rhi-input');
    const input=makeInput(fixture,{width:512,height:320});
    stages.push('match-pinned-conforming-seed');
    const {seedTile,report:identity}=makeSeed(fixture,input);
    const frame=Float32Array.from(fixture.frame);
    const report=freeze({status:'identity-preflight-passed',snapshotOnly:true,stages,identity,
      snapshots:{fixtureFrameSHA256:sha(new Uint8Array(frame.buffer)),
        inputSettingsSHA256:sha(JSON.stringify({view:input.view,frame:input.frame})),
        packetSHA256:identity.packetSHA256,vertices:seedTile.mesh.positions.length/3,triangles:seedTile.mesh.indices.length/3},
      acquisition:{httpsOriginValidated:true,currentProfileBuilt:true,cameraResidencyRequested:true,
        cameraRequestCount:fixture.metadata?.cameraResidency?.requests?.length??null,
        sourceQueries:null,sourceQueryCountScope:'Not instrumented; acquisition/residency may perform source queries'},
      seedConstructionSourceQueries:0,sourceCensusRuns:0,sourceSolveRuns:0,meshPreparationRuns:0,gpuRuns:0,
      fullFrameAccepted:false,ordinaryAccepted:false,currentGenerationProven:false,runtimeAdmitted:false,
      continuousAccepted:false,physicsAccepted:false,fpsAccepted:false,scope});
    writeFileSync(output,JSON.stringify(report,null,2),{flag:'wx'});return {seedTile,report};
  }catch(error){
    const report=freeze({status:'identity-preflight-rejected',snapshotOnly:true,stages,
      error:String(error.message).slice(0,4000),acquisition:{sourceQueries:null,
        sourceQueryCountScope:'May have occurred before rejection; not instrumented'},
      sourceCensusRuns:0,sourceSolveRuns:0,meshPreparationRuns:0,gpuRuns:0,
      fullFrameAccepted:false,ordinaryAccepted:false,currentGenerationProven:false,runtimeAdmitted:false,
      continuousAccepted:false,physicsAccepted:false,fpsAccepted:false,scope});
    // Keep a terminal refusal receipt; never repin inputs or retry acquisition.
    writeFileSync(output,JSON.stringify(report,null,2),{flag:'wx'});throw error;
  }
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const {report}=await runConformingTerrainRhiPreflight(process.argv[2],process.argv[3]);
  console.log(JSON.stringify({status:report.status,packetSHA256:report.identity.packetSHA256,
    masked124FrameSHA256:report.identity.masked124FrameSHA256,viewKey:report.identity.viewKey,
    triangles:report.snapshots.triangles,gpuRuns:0,acquisitionSourceQueries:report.acquisition.sourceQueries}));
}
