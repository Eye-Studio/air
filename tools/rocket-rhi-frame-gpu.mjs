import assert from 'node:assert/strict';
import {memoizePointStatistics} from './research/point-statistics-memo.mjs';
import {createPrimarySkyViewRhiPair} from './helpers/primary-sky-view-rhi-pair.mjs';
import {readPrimarySkyViewRhiMode} from './helpers/primary-sky-view-rhi-policy.mjs';
import {readPointStatsMemoRhiRequest} from './helpers/point-statistics-memo-rhi-policy.mjs';
import {createHeadlampSourceDevice} from './helpers/headlamp-source-device.mjs';
import {createSolarAblationDevice} from './helpers/atmosphere-solar-ablation-device.mjs';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join,sep} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {createHash,randomBytes} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {setImmediate as tick} from 'node:timers/promises';
import {PNG} from 'pngjs';
import {spawn} from 'node:child_process';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';
import {installFullBodyAerialCostPolicy} from './helpers/aerial-full-body-cost-policy.mjs';
import {measureFrameCompletion} from './helpers/frame-completion-phases.mjs';
import {observeQueueHeartbeat} from './helpers/queue-heartbeat.mjs';
import {runRhiQaCleanup} from './helpers/rhi-qa-cleanup.mjs';
import {profilePassLabels} from './helpers/profile-pass-labels.mjs';
import {requireAtmosphereBudgetModule} from './helpers/atmosphere-budget-admission.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {buildRocketPadProfileFixture} from './helpers/rocket-pad-profile-fixture.mjs';
import {createPointProfileFetch} from './helpers/point-profile-fetch.mjs';
import {rocketRhiFrameInput} from './helpers/rocket-rhi-frame-input.mjs';
import {createRocketRigidLayer} from '../engine/game/rocket-rigid-layer.mjs';
import {createRocketFlightRuntime} from '../engine/game/rocket-flight-runtime.mjs';
import init,{RocketFlight} from '../assets/physics/rocket-flight/rocket-flight.js';
import {summarizeMs} from './rocket-idle-cpu-profile.mjs';
import {rocketViewSweep} from './helpers/rocket-view-sweep.mjs';
import {instrumentPrimaryTerrainCounters,summarizePrimaryTerrainCounters} from './helpers/primary-terrain-counters.mjs';
import {decodeHalf} from './dof-prefilter-gpu.mjs';
import {createReliefPrimaryTailRhiHook} from './helpers/relief-primary-tail-rhi-hook.mjs';
import {withRocketCameraRelief} from './helpers/rocket-camera-relief-fixture.mjs';
import {withRocketNearGroundCamera} from './helpers/rocket-near-ground-fixture.mjs';
import {withObservedRocketView,applyObservedRocketFrame,compareObservedRocketUniforms} from './helpers/observed-rocket-view.mjs';
import {rocketSunElevationSweep} from './helpers/rocket-sun-elevation-sweep.mjs';
import {createAtmosphereBudgetHDR} from './helpers/atmosphere-budget-hdr.mjs';
import {createCameraSolarRhiPair} from './helpers/camera-solar-rhi-pair.mjs';
import {createSkyCameraZeroRhiPair} from './helpers/sky-camera-zero-rhi-pair.mjs';
import {createPointPairRhiPair} from './helpers/point-pair-rhi-pair.mjs';
import {elideOpaquePairParent} from '../shaders/webgpu/point-pair-parent-elision.mjs';
import {buildParentLocalTrace} from '../shaders/webgpu/parent-local-trace.mjs';
import {buildCachedParentLocalTrace} from '../shaders/webgpu/parent-local-cached-grid.mjs';
import {createParentCacheTextures} from './helpers/parent-cache-textures.mjs';
import {buildTerrainFirstSunSource} from '../shaders/webgpu/terrain-first-sun-source.mjs';
import {buildPointZeroAngleSource} from '../shaders/webgpu/point-zero-angle-source.mjs';
import {buildParentZeroLongitudeSource} from '../shaders/webgpu/parent-zero-longitude-source.mjs';
import {compilationTimeline} from './helpers/compilation-timeline.mjs';
import {analyzeHdrPair} from '../engine/render/hdr-pair-error.mjs';
import vm from 'node:vm';
import {rocketUiLightingProfile} from './helpers/rocket-ui-lighting-profile.mjs';
import {createRetainedPairLeaseHost} from './helpers/retained-pair-lease.mjs';
import {createRetainedResourceBudget} from './helpers/retained-resource-budget.mjs';
import {captureObservedFrames} from './helpers/observed-frame-cohort.mjs';
import {installLocalEmitterRhiReference} from './helpers/local-emitter-rhi-reference.mjs';
import {createOutputHdrCapture} from './helpers/output-hdr-capture.mjs';
import {createSolarPrimaryMutation} from './helpers/solar-primary-mutation.mjs';
import {runSolarManagedCostCohorts} from './helpers/solar-managed-cost-cohorts.mjs';
import {createAerialRgbRhiCapture} from './helpers/aerial-rgb-rhi-capture.mjs';
import {runAerialRgbCostCohorts} from './helpers/aerial-rgb-cost-cohort.mjs';
import {createAerialEligibilityCapture} from './helpers/aerial-eligibility-capture.mjs';
import {analyzeAerialEligibility} from './helpers/aerial-eligibility-analysis.mjs';
import {createAerialVolumeRhiQa} from './helpers/aerial-volume-rhi-qa.mjs';
import {createAerialVolumeDemandRhiQa} from './helpers/aerial-volume-demand-rhi-qa.mjs';
import {createAerialVolumeSnapshot} from './helpers/aerial-volume-snapshot.mjs';
import {analyzeAerialVolumeSnapshot} from './helpers/aerial-volume-snapshot-analysis.mjs';
import {instrumentAerialVolumeResolve} from '../shaders/webgpu/aerial-volume-diagnostic.mjs';
import {createTerrainPrimaryLayer} from '../engine/render/terrain-primary-layer.mjs';
import {createPlanetImageryUvs} from '../engine/terrain/planet-imagery-uv.mjs';
import {withRasterPrimaryTerrain} from '../shaders/webgpu/primary-terrain-authority.mjs';
import {buildAdaptiveReliefRhiPatch,describeAdaptiveReliefRhiPatch} from './helpers/adaptive-relief-rhi-patch.mjs';
import {createTerrainFrustumError} from '../engine/world/terrain-frustum-error.mjs';
import {createPackedReliefSurface} from '../engine/world/packed-relief-surface.mjs';
import {prepareAdaptivePackedReliefTile} from '../engine/world/packed-relief-tile-adaptive.mjs';
import {createRebasedStaticSurface} from '../rhi/rebased-static-surface.mjs';
import {createRasterSeedPrimaryPass} from '../rhi/raster-seed-primary-pass.mjs';
import {RAY_ALIGNED_TRIANGLE_CANDIDATE} from './helpers/ray-aligned-triangle-candidate.mjs';
import {rasterFrame} from './view-lod-raster-gpu.mjs';
import {installPointPairV3FastPathRhi} from './helpers/point-pair-v3-fast-path-rhi.mjs';
import {createSeededPrimaryRhiCapture,encodeCapturedSeedPrimary} from './helpers/seeded-primary-rhi-capture.mjs';

function profileRocketPassDevice(device,enabled,phase=null){
  if(!enabled)return device;
  if(phase!==null&&typeof phase!=='function')throw TypeError('Profile phase getter');
  const passLabelResolver=phase===null?null:(descriptor,key)=>{
    const current=phase();
    if(!['startup','warm','steady'].includes(current))throw TypeError('Profile phase');
    return `RocketCapture/${current}/${descriptor?.label??key}`;
  };
  return new Proxy(device,{get(target,key){
    if(key==='createCommandEncoder')return (...args)=>profilePassLabels(target.createCommandEncoder(...args),'workload',null,passLabelResolver);
    const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;
  }});
}

async function waitRocketProfileRelease(path,pid,token,{read=readFile,now=()=>performance.now(),sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))}={}){
  const started=now();let previous=started;
  for(;;){
    const current=now();
    assert.ok(Number.isFinite(current)&&current>=previous,'Monotonic profile gate clock required');previous=current;
    assert.ok(current-started<60000,'Profile release timeout60s');
    let text;
    try{text=await read(path,'utf8');}catch(error){if(error?.code!=='ENOENT')throw error;}
    if(text!==undefined){
      assert.ok(typeof text==='string'&&Buffer.byteLength(text)<=4096,'Bounded UTF8 profile release required');
      const release=JSON.parse(text);
      assert.ok(release&&release.pid===pid&&release.token===token,'Profile release pid/token mismatch');
      return;
    }
    await sleep(50);
  }
}

async function drawRocketProfileFrames(draw,{now=()=>performance.now()}={}){
  const started=now();let frames=0;
  while(frames<300&&now()-started<45000){await draw(true,true);frames++;}
  return {frames,elapsedMs:now()-started};
}

const sha=b=>createHash('sha256').update(b).digest('hex');
async function run(dawn,destination,sourceRoot,origin){
  const primarySkyMode=readPrimarySkyViewRhiMode(process.env);
  const primarySkyViewState=primarySkyMode.enabled,primarySkyPair=primarySkyMode.pair;
  assert.ok(process.env.AIR_EXACT_TERRAIN_CACHE_RHI===undefined||['0','1'].includes(process.env.AIR_EXACT_TERRAIN_CACHE_RHI));
  const exactTerrainRhi=process.env.AIR_EXACT_TERRAIN_CACHE_RHI==='1',exactSceneFields=new WeakMap();
  let exactSubmitObserver=null;
  if(exactTerrainRhi){
    assert.equal(process.env.AIR_ROCKET_CAMERA_RESIDENCY,'1');
    for(const [key,value]of Object.entries(process.env))assert.ok(!key.startsWith('AIR_')||value!=='1'
      ||['AIR_EXACT_TERRAIN_CACHE_RHI','AIR_ROCKET_CAMERA_RESIDENCY','AIR_PIPELINE_TIMING'].includes(key),'Isolated exact terrain cache: '+key);
  }
  assert.ok(process.env.AIR_SEEDED_TERRAIN_RHI===undefined||['0','1'].includes(process.env.AIR_SEEDED_TERRAIN_RHI));
  const seededTerrain=process.env.AIR_SEEDED_TERRAIN_RHI==='1';
  assert.ok(process.env.AIR_CONFORMING_TERRAIN_RHI===undefined||['0','1'].includes(process.env.AIR_CONFORMING_TERRAIN_RHI),'Strict conforming terrain RHI flag');
  const conformingTerrain=process.env.AIR_CONFORMING_TERRAIN_RHI==='1';
  assert.ok(process.env.AIR_CONFORMING_TERRAIN_DEPTH===undefined||['0','1'].includes(process.env.AIR_CONFORMING_TERRAIN_DEPTH),'Strict conforming depth flag');
  const conformingDepth=process.env.AIR_CONFORMING_TERRAIN_DEPTH==='1';
  assert.ok(!conformingDepth||conformingTerrain&&process.env.AIR_ROCKET_CAMERA_RESIDENCY==='1','Conforming depth requires conforming terrain and camera residency');
  assert.ok(!conformingTerrain||!seededTerrain,'Conforming terrain excludes old seeded terrain');
  const seededPrimary=seededTerrain||conformingTerrain;
  if(seededPrimary){
    assert.equal(process.env.AIR_ROCKET_CAMERA_RESIDENCY,'1','Seeded terrain requires actual camera residency');
    for(const[key,value]of Object.entries(process.env))assert.ok(!key.startsWith('AIR_')||value!=='1'
      ||[conformingTerrain?'AIR_CONFORMING_TERRAIN_RHI':'AIR_SEEDED_TERRAIN_RHI','AIR_ROCKET_CAMERA_RESIDENCY','AIR_PIPELINE_TIMING',...(conformingDepth?['AIR_CONFORMING_TERRAIN_DEPTH']:[])].includes(key),'Isolated seeded terrain probe: '+key);
  }
  const seedCapture=seededPrimary||exactTerrainRhi?createSeededPrimaryRhiCapture():null;
  if(exactTerrainRhi){
    const {createEncoderSubmitObserver}=await import('./helpers/encoder-submit-observer.mjs');
    exactSubmitObserver=createEncoderSubmitObserver();
  }
  assert.ok(process.env.AIR_TERRAIN_PRIMARY_RHI===undefined||['0','1'].includes(process.env.AIR_TERRAIN_PRIMARY_RHI),'Strict terrain primary RHI flag');
  const terrainPrimary=process.env.AIR_TERRAIN_PRIMARY_RHI==='1';
  assert.ok(process.env.AIR_TERRAIN_ADAPTIVE_RHI===undefined||['0','1'].includes(process.env.AIR_TERRAIN_ADAPTIVE_RHI),'Strict adaptive terrain RHI flag');
  const adaptiveTerrain=process.env.AIR_TERRAIN_ADAPTIVE_RHI==='1';
  assert.ok(!adaptiveTerrain||terrainPrimary&&process.env.AIR_TERRAIN_RAY_PLANE==='1'
    &&process.env.AIR_ROCKET_CAMERA_RESIDENCY==='1'&&process.env.AIR_TERRAIN_PRIMARY_AUTHORITY!=='1',
    'Adaptive primary requires ray-plane, composed residency and retained scalar authority');
  assert.ok(process.env.AIR_ATMOSPHERE_SHADOW_MAP_RHI===undefined||['0','1'].includes(process.env.AIR_ATMOSPHERE_SHADOW_MAP_RHI),'Strict atmosphere map RHI flag');
  const atmosphereMapRhi=process.env.AIR_ATMOSPHERE_SHADOW_MAP_RHI==='1';
  assert.ok(process.env.AIR_ATMOSPHERE_SOLAR_HISTORY_RHI===undefined||['0','1'].includes(process.env.AIR_ATMOSPHERE_SOLAR_HISTORY_RHI));
  const solarHistoryRhi=process.env.AIR_ATMOSPHERE_SOLAR_HISTORY_RHI==='1';
  assert.ok(process.env.AIR_SOLAR_HISTORY_MANAGED_RHI===undefined||process.env.AIR_SOLAR_HISTORY_MANAGED_RHI==='1');
  const solarHistoryManaged=process.env.AIR_SOLAR_HISTORY_MANAGED_RHI==='1';
  assert.ok(process.env.AIR_SOLAR_HISTORY_MUTATION_RHI===undefined||process.env.AIR_SOLAR_HISTORY_MUTATION_RHI==='1');
  const solarHistoryMutation=process.env.AIR_SOLAR_HISTORY_MUTATION_RHI==='1';
  assert.ok(process.env.AIR_SOLAR_HISTORY_COST_RHI===undefined||process.env.AIR_SOLAR_HISTORY_COST_RHI==='1');
  const solarHistoryCost=process.env.AIR_SOLAR_HISTORY_COST_RHI==='1';
  assert.ok(process.env.AIR_SOLAR_HISTORY_RASTER_RHI===undefined||process.env.AIR_SOLAR_HISTORY_RASTER_RHI==='1');
  const solarHistoryRaster=process.env.AIR_SOLAR_HISTORY_RASTER_RHI==='1';
  assert.ok(!solarHistoryRaster||solarHistoryManaged&&solarHistoryCost,'Late raster qualification requires managed cost');
  assert.ok(!solarHistoryCost||solarHistoryManaged&&!solarHistoryMutation,'Managed cost requires isolated non-mutation history');
  assert.ok(!solarHistoryMutation||solarHistoryManaged,'Primary mutation requires managed tracked history');
  assert.ok(!solarHistoryManaged||solarHistoryRhi,'Managed history requires isolated solar RHI probe');
  assert.ok(process.env.AIR_SOLAR_HISTORY_PAIR_RHI===undefined||['0','1'].includes(process.env.AIR_SOLAR_HISTORY_PAIR_RHI));
  const solarHistoryPair=process.env.AIR_SOLAR_HISTORY_PAIR_RHI==='1';
  assert.ok(process.env.AIR_SOLAR_HISTORY_NORMAL_CLOCK_RHI===undefined||['0','1'].includes(process.env.AIR_SOLAR_HISTORY_NORMAL_CLOCK_RHI));
  const solarHistoryNormalClock=process.env.AIR_SOLAR_HISTORY_NORMAL_CLOCK_RHI==='1';
  assert.ok(process.env.AIR_SOLAR_HISTORY_OBSERVED_VIEW_RHI===undefined||['0','1'].includes(process.env.AIR_SOLAR_HISTORY_OBSERVED_VIEW_RHI));
  const solarHistoryObservedView=process.env.AIR_SOLAR_HISTORY_OBSERVED_VIEW_RHI==='1';
  assert.ok(process.env.AIR_SOLAR_ABLATION_RHI===undefined||['0','1'].includes(process.env.AIR_SOLAR_ABLATION_RHI));
  const solarAblation=process.env.AIR_SOLAR_ABLATION_RHI==='1';
  assert.ok(process.env.AIR_SOLAR_HEADER_CACHE_RHI===undefined||['0','1'].includes(process.env.AIR_SOLAR_HEADER_CACHE_RHI));
  const solarHeaderCache=process.env.AIR_SOLAR_HEADER_CACHE_RHI==='1';
  assert.ok(!solarHistoryManaged||!solarHistoryPair&&!solarAblation&&!solarHeaderCache,'Managed primary-only qualification excludes other candidates');
  assert.ok(process.env.AIR_HEADLAMP_SOURCE_VARIANT_RHI===undefined||['0','1'].includes(process.env.AIR_HEADLAMP_SOURCE_VARIANT_RHI));
  const headlampSourceVariant=process.env.AIR_HEADLAMP_SOURCE_VARIANT_RHI==='1';
  assert.ok(!headlampSourceVariant||solarHistoryObservedView&&!solarAblation,'Headlamp source requires isolated observed solar pair');
  assert.ok(!solarHeaderCache||solarAblation,'Header cache requires isolated solar comparison');
  assert.ok(!solarAblation||solarHistoryObservedView,'Solar ablation requires isolated observed-size replay');
  if(solarHistoryObservedView)assert.ok(solarHistoryNormalClock,'Observed view requires normal-clock solar pair');
  if(solarHistoryNormalClock)assert.ok(solarHistoryPair||solarHistoryManaged&&solarHistoryCost,'Normal clock requires solar paired QA');
  if(solarHistoryPair)assert.ok(solarHistoryRhi,'Solar pair requires history owner');
  if(solarHistoryRhi)for(const [key,value]of Object.entries(process.env))
    assert.ok(!key.startsWith('AIR_')||value!=='1'||['AIR_ATMOSPHERE_SOLAR_HISTORY_RHI','AIR_SOLAR_HISTORY_MANAGED_RHI','AIR_SOLAR_HISTORY_MUTATION_RHI','AIR_SOLAR_HISTORY_COST_RHI','AIR_SOLAR_HISTORY_NORMAL_CLOCK_RHI','AIR_SOLAR_HISTORY_RASTER_RHI','AIR_PIPELINE_TIMING',
      ...(solarHistoryPair?['AIR_HEADLAMP_SOURCE_VARIANT_RHI','AIR_SOLAR_HEADER_CACHE_RHI','AIR_SOLAR_ABLATION_RHI','AIR_SOLAR_HISTORY_PAIR_RHI','AIR_SOLAR_HISTORY_NORMAL_CLOCK_RHI','AIR_SOLAR_HISTORY_OBSERVED_VIEW_RHI','AIR_ROCKET_CAMERA_RESIDENCY','AIR_ROCKET_UI_LIGHTING']:[])].includes(key),'Isolated solar history RHI probe');
  if(atmosphereMapRhi)for(const [key,value]of Object.entries(process.env))
    assert.ok(!key.startsWith('AIR_')||value!=='1'||['AIR_ATMOSPHERE_SHADOW_MAP_RHI','AIR_PIPELINE_TIMING'].includes(key),'Isolated atmosphere map RHI probe');
  assert.ok(process.env.AIR_TERRAIN_RAY_PLANE===undefined||['0','1'].includes(process.env.AIR_TERRAIN_RAY_PLANE),'Strict ray-plane flag');
  const terrainRayPlane=process.env.AIR_TERRAIN_RAY_PLANE==='1';
  assert.ok(!terrainRayPlane||terrainPrimary,'Ray-plane requires resident primary mesh');
  assert.ok(process.env.AIR_TERRAIN_PRIMARY_AUTHORITY===undefined||['0','1'].includes(process.env.AIR_TERRAIN_PRIMARY_AUTHORITY),'Strict terrain authority flag');
  const terrainAuthority=process.env.AIR_TERRAIN_PRIMARY_AUTHORITY==='1';
  assert.ok(!terrainAuthority||terrainPrimary,'Terrain authority requires resident primary mesh');
  if(terrainPrimary){
    for(const[key,value]of Object.entries(process.env))
      assert.ok(!key.startsWith('AIR_')||value!=='1'||['AIR_TERRAIN_PRIMARY_RHI','AIR_TERRAIN_PRIMARY_AUTHORITY','AIR_TERRAIN_RAY_PLANE','AIR_PIPELINE_TIMING',
        ...(adaptiveTerrain?['AIR_TERRAIN_ADAPTIVE_RHI','AIR_ROCKET_CAMERA_RESIDENCY','AIR_ROCKET_NEAR_GROUND','AIR_ROCKET_UI_LIGHTING']:[])].includes(key),
        'Terrain primary witness excludes other experiments: '+key);
    const selected=await readFile(join(sourceRoot,'rhi/webgpu.js'),'utf8');
    assert.ok(selected.includes('uploadPrimaryMesh(')&&selected.includes('primarySurfaces = []'),
      'Selected RHI must own primary mesh uploads and per-view lists');
  }
  assert.ok(process.env.AIR_ROCKET_PROFILE_PASSES===undefined||['0','1'].includes(process.env.AIR_ROCKET_PROFILE_PASSES),'Strict pass profiling flag');
  const profilePasses=process.env.AIR_ROCKET_PROFILE_PASSES==='1';
  assert.ok(process.env.AIR_ROCKET_PROFILE_CAPTURE===undefined||['0','1'].includes(process.env.AIR_ROCKET_PROFILE_CAPTURE),'Strict profile capture flag');
  const profileCapture=process.env.AIR_ROCKET_PROFILE_CAPTURE==='1';
  assert.ok(process.env.AIR_ROCKET_PROFILE_CANONICAL_GROUND===undefined||['0','1'].includes(process.env.AIR_ROCKET_PROFILE_CANONICAL_GROUND),'Strict canonical ground profile flag');
  const profileCanonicalGround=process.env.AIR_ROCKET_PROFILE_CANONICAL_GROUND==='1';
  assert.ok(!profileCanonicalGround||profileCapture,'Canonical ground profile requires capture');
  if(profileCapture){
    const required=['AIR_ROCKET_PROFILE_PASSES','AIR_ROCKET_PROFILE_CAPTURE','AIR_ROCKET_UI_LIGHTING','AIR_ROCKET_CAMERA_RESIDENCY','AIR_ROCKET_NEAR_GROUND'];
    const allowed=new Set([...required,'AIR_PIPELINE_TIMING','AIR_ROCKET_PROFILE_CANONICAL_GROUND']);
    assert.ok(required.every(key=>process.env[key]==='1'),'Profile capture requires pass labels and ordinary UI/resident near-ground scene');
    for(const[key,value]of Object.entries(process.env))
      assert.ok(!key.startsWith('AIR_')||value===undefined||value==='0'||allowed.has(key),'Profile capture disallows '+key);
  }
  // PROFILE_CAPTURE_ADMISSION_END
  assert.ok(process.env.AIR_PIPELINE_TIMING===undefined||['0','1'].includes(process.env.AIR_PIPELINE_TIMING));
  const compilationEvents=process.env.AIR_PIPELINE_TIMING==='1'?[]:null;
  assert.ok(process.env.AIR_LOCAL_EMITTER_DEMAND_RHI===undefined||['0','1'].includes(process.env.AIR_LOCAL_EMITTER_DEMAND_RHI));
  const emitterDemand=process.env.AIR_LOCAL_EMITTER_DEMAND_RHI==='1';
  assert.ok(process.env.AIR_ROCKET_SPECULAR_SHADOW_QUERIES===undefined||['0','1'].includes(process.env.AIR_ROCKET_SPECULAR_SHADOW_QUERIES),'Strict Specular query flag');
  const specularLocalShadowQueries=process.env.AIR_ROCKET_SPECULAR_SHADOW_QUERIES==='1';
  assert.ok(process.env.AIR_ROCKET_SPECULAR_LIGHT_CONTROLS===undefined||['0','1'].includes(process.env.AIR_ROCKET_SPECULAR_LIGHT_CONTROLS),'Strict Specular light control flag');
  const specularLightControls=process.env.AIR_ROCKET_SPECULAR_LIGHT_CONTROLS==='1';
  assert.ok(process.env.AIR_ROCKET_SPECULAR_RETAINED_PAIR===undefined||['0','1'].includes(process.env.AIR_ROCKET_SPECULAR_RETAINED_PAIR),'Strict retained Specular pair flag');
  const specularRetainedPair=process.env.AIR_ROCKET_SPECULAR_RETAINED_PAIR==='1';
  assert.ok(process.env.AIR_ROCKET_SPECULAR_SHADOW_BATCH===undefined||['0','1'].includes(process.env.AIR_ROCKET_SPECULAR_SHADOW_BATCH),'Strict Specular batch flag');
  const specularShadowBatch=process.env.AIR_ROCKET_SPECULAR_SHADOW_BATCH==='1';
  assert.ok(process.env.AIR_ROCKET_SINGLE_PREVIEW === undefined || ['0','1'].includes(process.env.AIR_ROCKET_SINGLE_PREVIEW),'Strict single preview flag');
  const singlePreview=process.env.AIR_ROCKET_SINGLE_PREVIEW==='1';
  assert.ok(process.env.AIR_ROCKET_BOOTSTRAP_ACTOR_CONTROL === undefined || ['0','1'].includes(process.env.AIR_ROCKET_BOOTSTRAP_ACTOR_CONTROL),'Strict bootstrap actor control flag');
  const bootstrapActorControl=process.env.AIR_ROCKET_BOOTSTRAP_ACTOR_CONTROL==='1';
  assert.ok(process.env.AIR_ROCKET_PAIR_BOOTSTRAP === undefined || ['0','1'].includes(process.env.AIR_ROCKET_PAIR_BOOTSTRAP),'Strict pair bootstrap flag');
  const pairBootstrap=process.env.AIR_ROCKET_PAIR_BOOTSTRAP==='1';
  assert.ok(!bootstrapActorControl||pairBootstrap,'Actor control requires pair bootstrap');
  assert.ok(process.env.AIR_ROCKET_SOURCE_MIGRATION === undefined || ['0','1'].includes(process.env.AIR_ROCKET_SOURCE_MIGRATION),'Strict source migration flag');
  const sourceMigration=process.env.AIR_ROCKET_SOURCE_MIGRATION==='1';
  assert.ok(process.env.AIR_ROCKET_UI_LIGHTING === undefined || ['0','1'].includes(process.env.AIR_ROCKET_UI_LIGHTING),'Strict UI lighting flag');
  const uiLighting=process.env.AIR_ROCKET_UI_LIGHTING==='1';
  assert.ok(process.env.AIR_ROCKET_CAMERA_RESIDENCY === undefined || ['0','1'].includes(process.env.AIR_ROCKET_CAMERA_RESIDENCY),'Strict camera residency flag');
  const cameraResidency = process.env.AIR_ROCKET_CAMERA_RESIDENCY === '1';
  assert.ok(process.env.AIR_PAIR_V3_FAST_PATH_RHI===undefined||['0','1'].includes(process.env.AIR_PAIR_V3_FAST_PATH_RHI));
  const pairV3FastPathRhi=process.env.AIR_PAIR_V3_FAST_PATH_RHI==='1';
  if(pairV3FastPathRhi){
    assert.ok(cameraResidency&&uiLighting&&pairBootstrap&&bootstrapActorControl,
      'Pair v3 fast path requires the full actor/pair bootstrap protocol');
    const allowed=new Set(['AIR_PAIR_V3_FAST_PATH_RHI','AIR_ROCKET_CAMERA_RESIDENCY','AIR_ROCKET_UI_LIGHTING',
      'AIR_ROCKET_PAIR_BOOTSTRAP','AIR_ROCKET_BOOTSTRAP_ACTOR_CONTROL','AIR_ROCKET_VIEW_SWEEP','AIR_PIPELINE_TIMING']);
    for(const[key,value]of Object.entries(process.env))if(key.startsWith('AIR_')&&value==='1')
      assert.ok(allowed.has(key),'Isolated pair v3 flag cannot combine with '+key);
  }
  assert.ok(process.env.AIR_ROCKET_NEAR_GROUND===undefined||['0','1'].includes(process.env.AIR_ROCKET_NEAR_GROUND),'Strict near-ground camera flag');
  const nearGround=process.env.AIR_ROCKET_NEAR_GROUND==='1';
  assert.ok(process.env.AIR_ROCKET_AERIAL_RGB_COMPARE===undefined||['0','1'].includes(process.env.AIR_ROCKET_AERIAL_RGB_COMPARE));
  const aerialRgbCompare=process.env.AIR_ROCKET_AERIAL_RGB_COMPARE==='1';
  assert.ok(process.env.AIR_ROCKET_AERIAL_RGB_COST===undefined||['0','1'].includes(process.env.AIR_ROCKET_AERIAL_RGB_COST));
  const aerialRgbCost=process.env.AIR_ROCKET_AERIAL_RGB_COST==='1';
  assert.ok(process.env.AIR_ROCKET_AERIAL_POST_COST_HDR===undefined||['0','1'].includes(process.env.AIR_ROCKET_AERIAL_POST_COST_HDR));
  const aerialPostCostHdr=process.env.AIR_ROCKET_AERIAL_POST_COST_HDR==='1';
  assert.ok(process.env.AIR_ROCKET_AERIAL_ELIGIBILITY===undefined||['0','1'].includes(process.env.AIR_ROCKET_AERIAL_ELIGIBILITY));
  const aerialEligibility=process.env.AIR_ROCKET_AERIAL_ELIGIBILITY==='1';
  assert.ok(process.env.AIR_ROCKET_AERIAL_VOLUME===undefined||['0','1'].includes(process.env.AIR_ROCKET_AERIAL_VOLUME));
  const aerialVolume=process.env.AIR_ROCKET_AERIAL_VOLUME==='1';
  assert.ok(process.env.AIR_ROCKET_AERIAL_VOLUME_DEMAND===undefined||['0','1'].includes(process.env.AIR_ROCKET_AERIAL_VOLUME_DEMAND));
  const aerialVolumeDemand=process.env.AIR_ROCKET_AERIAL_VOLUME_DEMAND==='1';
  assert.ok(process.env.AIR_ROCKET_AERIAL_REUSE_DIAGNOSTIC===undefined||['0','1'].includes(process.env.AIR_ROCKET_AERIAL_REUSE_DIAGNOSTIC));
  const aerialReuseDiagnostic=process.env.AIR_ROCKET_AERIAL_REUSE_DIAGNOSTIC==='1';
  assert.ok(process.env.AIR_ROCKET_AERIAL_FULL_BODY===undefined||['0','1'].includes(process.env.AIR_ROCKET_AERIAL_FULL_BODY));
  const aerialFullBody=process.env.AIR_ROCKET_AERIAL_FULL_BODY==='1';
  assert.ok(process.env.AIR_ROCKET_COMPLETION_PHASES===undefined||['0','1'].includes(process.env.AIR_ROCKET_COMPLETION_PHASES));
  const completionPhases=process.env.AIR_ROCKET_COMPLETION_PHASES==='1';
  assert.ok(!completionPhases||aerialFullBody,'Completion-phase diagnostic requires explicit full-body trial');
  assert.ok(process.env.AIR_ROCKET_QUEUE_HEARTBEAT===undefined||['0','1'].includes(process.env.AIR_ROCKET_QUEUE_HEARTBEAT));
  const queueHeartbeat=process.env.AIR_ROCKET_QUEUE_HEARTBEAT==='1';
  assert.ok(!queueHeartbeat||completionPhases,'Queue heartbeat requires instrumented completion phases');
  assert.ok(process.env.AIR_ROCKET_SUN_SWEEP===undefined||['0','1'].includes(process.env.AIR_ROCKET_SUN_SWEEP),'Strict Sun sweep flag');
  const sunSweep=process.env.AIR_ROCKET_SUN_SWEEP==='1';
  assert.ok(process.env.AIR_ROCKET_ATMOSPHERE_BUDGET===undefined||['0','1'].includes(process.env.AIR_ROCKET_ATMOSPHERE_BUDGET),'Strict atmosphere budget flag');
  const atmosphereBudget=process.env.AIR_ROCKET_ATMOSPHERE_BUDGET==='1';
  assert.ok(process.env.AIR_ATMOSPHERE_QUERY_COUNTERS===undefined||['0','1'].includes(process.env.AIR_ATMOSPHERE_QUERY_COUNTERS));
  const atmosphereCounters=process.env.AIR_ATMOSPHERE_QUERY_COUNTERS==='1';
  assert.ok(process.env.AIR_ATMOSPHERE_QUERY_SAMPLES===undefined||['0','1'].includes(process.env.AIR_ATMOSPHERE_QUERY_SAMPLES));
  const atmosphereSamples=process.env.AIR_ATMOSPHERE_QUERY_SAMPLES==='1';assert.ok(!atmosphereSamples||atmosphereCounters);
  assert.ok(process.env.AIR_ATMOSPHERE_REQUEST_GATHER===undefined||['0','1'].includes(process.env.AIR_ATMOSPHERE_REQUEST_GATHER));
  const gatherRequests=process.env.AIR_ATMOSPHERE_REQUEST_GATHER==='1';
  assert.ok(process.env.AIR_ATMOSPHERE_TILED_GATHER===undefined||['0','1'].includes(process.env.AIR_ATMOSPHERE_TILED_GATHER));
  const tiledGather=process.env.AIR_ATMOSPHERE_TILED_GATHER==='1';assert.ok(!tiledGather||gatherRequests);
  assert.ok(process.env.AIR_ATMOSPHERE_SCALAR_QUERIES===undefined||['0','1'].includes(process.env.AIR_ATMOSPHERE_SCALAR_QUERIES));
  const scalarQueries=process.env.AIR_ATMOSPHERE_SCALAR_QUERIES==='1';assert.ok(!scalarQueries||tiledGather);
  assert.ok(process.env.AIR_ATMOSPHERE_FIXED_SLOTS===undefined||['0','1'].includes(process.env.AIR_ATMOSPHERE_FIXED_SLOTS));
  const fixedSlots=process.env.AIR_ATMOSPHERE_FIXED_SLOTS==='1';assert.ok(!fixedSlots||tiledGather&&!scalarQueries);
  assert.ok(process.env.AIR_ATMOSPHERE_HORIZON_REPAIR===undefined||['0','1'].includes(process.env.AIR_ATMOSPHERE_HORIZON_REPAIR));
  const horizonRepair=process.env.AIR_ATMOSPHERE_HORIZON_REPAIR==='1';assert.ok(!horizonRepair||fixedSlots);
  assert.ok(process.env.AIR_ATMOSPHERE_BOUNDED_COOPERATIVE===undefined||['0','1'].includes(process.env.AIR_ATMOSPHERE_BOUNDED_COOPERATIVE));
  const boundedCooperative=process.env.AIR_ATMOSPHERE_BOUNDED_COOPERATIVE==='1';assert.ok(!boundedCooperative||atmosphereCounters&&!gatherRequests&&!atmosphereSamples);
  assert.ok(process.env.AIR_RELIEF_ACTOR_CONTEXT===undefined||['0','1'].includes(process.env.AIR_RELIEF_ACTOR_CONTEXT));
  const actorContext=process.env.AIR_RELIEF_ACTOR_CONTEXT==='1';assert.ok(!actorContext||atmosphereBudget&&!atmosphereCounters&&!boundedCooperative);
  assert.ok(process.env.AIR_ATMOSPHERE_STAGE_TIMING===undefined||['0','1'].includes(process.env.AIR_ATMOSPHERE_STAGE_TIMING));
  const measureStages=process.env.AIR_ATMOSPHERE_STAGE_TIMING==='1';assert.ok(!measureStages||horizonRepair||boundedCooperative||actorContext);
  assert.ok(process.env.AIR_ATMOSPHERE_QUERY_CAPACITY===undefined||['4096','16384','65536'].includes(process.env.AIR_ATMOSPHERE_QUERY_CAPACITY));
  const queryCapacity=Number(process.env.AIR_ATMOSPHERE_QUERY_CAPACITY??4096);assert.ok(queryCapacity===4096||horizonRepair);
  assert.ok(!gatherRequests||atmosphereCounters&&!atmosphereSamples,'Gather requires exclusive counter diagnostic mode');
  assert.ok(process.env.AIR_ROCKET_ATMOSPHERE_PAIR===undefined||['0','1'].includes(process.env.AIR_ROCKET_ATMOSPHERE_PAIR),'Strict atmosphere pair flag');
  const atmospherePair=process.env.AIR_ROCKET_ATMOSPHERE_PAIR==='1';
  assert.ok(!atmospherePair||atmosphereBudget,'Atmosphere pair requires budget capture');
  assert.ok(process.env.AIR_ROCKET_ATMOSPHERE_FRAME_PAIR===undefined||['0','1'].includes(process.env.AIR_ROCKET_ATMOSPHERE_FRAME_PAIR),'Strict atmosphere frame pair flag');
  const atmosphereFramePair=process.env.AIR_ROCKET_ATMOSPHERE_FRAME_PAIR==='1';
  const pointStatsMemo=readPointStatsMemoRhiRequest(process.env);
  assert.ok(process.env.AIR_ATMOSPHERE_QUADRATURE_REUSE===undefined||['0','1'].includes(process.env.AIR_ATMOSPHERE_QUADRATURE_REUSE));
  const reuseQuadrature=process.env.AIR_ATMOSPHERE_QUADRATURE_REUSE==='1';
  assert.ok(process.env.AIR_ROCKET_POINT_PAIR_ELISION===undefined||['0','1'].includes(process.env.AIR_ROCKET_POINT_PAIR_ELISION));
  const pointPairElision=process.env.AIR_ROCKET_POINT_PAIR_ELISION==='1';
  assert.ok(process.env.AIR_ROCKET_POINT_PAIR_ATMOSPHERE_ONLY===undefined||['0','1'].includes(process.env.AIR_ROCKET_POINT_PAIR_ATMOSPHERE_ONLY));
  const pointPairAtmosphereOnly=process.env.AIR_ROCKET_POINT_PAIR_ATMOSPHERE_ONLY==='1';
  assert.ok(process.env.AIR_ROCKET_TERRAIN_FIRST_SUN===undefined||['0','1'].includes(process.env.AIR_ROCKET_TERRAIN_FIRST_SUN));
  const terrainFirstSun=process.env.AIR_ROCKET_TERRAIN_FIRST_SUN==='1';
  assert.ok(process.env.AIR_ROCKET_FINITE_ANGLES_RHI===undefined||['0','1'].includes(process.env.AIR_ROCKET_FINITE_ANGLES_RHI));
  const finiteAnglesRhi=process.env.AIR_ROCKET_FINITE_ANGLES_RHI==='1';
  assert.ok(process.env.AIR_ROCKET_PARENT_LOCAL_TRACE===undefined||['0','1'].includes(process.env.AIR_ROCKET_PARENT_LOCAL_TRACE));
  const parentLocalTrace=process.env.AIR_ROCKET_PARENT_LOCAL_TRACE==='1';
  assert.ok(process.env.AIR_ROCKET_PARENT_GRID_CACHE===undefined||['0','1'].includes(process.env.AIR_ROCKET_PARENT_GRID_CACHE));
  const parentGridCache=process.env.AIR_ROCKET_PARENT_GRID_CACHE==='1';
  assert.ok(!parentGridCache||parentLocalTrace&&cameraResidency&&!sourceMigration&&!pairBootstrap&&!singlePreview,
    'Parent cache QA requires one immutable point-pair packet');
  assert.ok(!parentLocalTrace||pointPairElision&&pointPairAtmosphereOnly&&!terrainFirstSun&&!finiteAnglesRhi,
    'Parent-local QA requires isolated atmosphere pair and no other transform');
  assert.ok(!finiteAnglesRhi||pointPairElision&&pointPairAtmosphereOnly&&!terrainFirstSun,'Finite-angle policy requires isolated atmosphere pair');
  assert.ok(!terrainFirstSun||(pointPairElision&&pointPairAtmosphereOnly),'Terrain-first Sun requires isolated atmosphere pair protocol');
  assert.ok(!pointPairAtmosphereOnly||pointPairElision,'Atmosphere-only selection requires point-pair elision');
  assert.ok(process.env.AIR_ROCKET_PAIR_CLOCKS===undefined||['0','1'].includes(process.env.AIR_ROCKET_PAIR_CLOCKS));
  const pairClocks=process.env.AIR_ROCKET_PAIR_CLOCKS==='1';
  assert.ok(!pairClocks||pointPairElision,'Clock correlation requires explicit point-pair diagnostic protocol');
  assert.ok(process.env.AIR_ROCKET_CLOCK_STATES===undefined||process.env.AIR_ROCKET_CLOCK_STATES==='failed-controls-v1');
  const clockStates=process.env.AIR_ROCKET_CLOCK_STATES==='failed-controls-v1';
  assert.ok(!clockStates||pairClocks&&sunSweep,'Reduced clock states require clock diagnostics and Sun sweep');
  assert.ok(process.env.AIR_ROCKET_CAMERA_SOLAR===undefined||['0','1'].includes(process.env.AIR_ROCKET_CAMERA_SOLAR),'Strict camera solar flag');
  const cameraSolar=process.env.AIR_ROCKET_CAMERA_SOLAR==='1';
  assert.ok(!cameraSolar||atmosphereFramePair,'Camera solar comparison requires complete-frame paired admission');
  assert.ok(process.env.AIR_ROCKET_CAMERA_SOLAR_DEMAND===undefined||['0','1'].includes(process.env.AIR_ROCKET_CAMERA_SOLAR_DEMAND),'Strict camera solar demand flag');
  const cameraSolarDemand=process.env.AIR_ROCKET_CAMERA_SOLAR_DEMAND==='1';
  assert.ok(!cameraSolarDemand||cameraSolar,'Camera demand requires complete camera solar qualification');
  assert.ok(process.env.AIR_ROCKET_CAMERA_SOLAR_COST===undefined||['0','1'].includes(process.env.AIR_ROCKET_CAMERA_SOLAR_COST),'Strict camera solar cost flag');
  const cameraSolarCost=process.env.AIR_ROCKET_CAMERA_SOLAR_COST==='1';
  assert.ok(!cameraSolarCost||cameraSolarDemand,'Cost policy requires primary demand');
  assert.ok(process.env.AIR_ROCKET_FRAME_PAIR_LONG===undefined||['0','1'].includes(process.env.AIR_ROCKET_FRAME_PAIR_LONG),'Strict long frame-pair flag');
  const longFramePair=process.env.AIR_ROCKET_FRAME_PAIR_LONG==='1';
  assert.ok(!longFramePair||cameraSolarDemand,'Long frame-pair protocol requires isolated primary-demand qualification');
  assert.ok(!cameraSolarCost||!longFramePair,'Cost-policy admission keeps original short-protocol gates');
  assert.ok(process.env.AIR_ROCKET_SKY_ZERO===undefined||['0','1'].includes(process.env.AIR_ROCKET_SKY_ZERO),'Strict sky zero flag');
  const skyZero=process.env.AIR_ROCKET_SKY_ZERO==='1';
  assert.ok(!skyZero||atmosphereFramePair&&!cameraSolar&&!longFramePair,'Sky zero uses original all-pass frame-pair protocol without metadata candidates');
  assert.ok(process.env.AIR_ROCKET_SKY_ZERO_LONG===undefined||['0','1'].includes(process.env.AIR_ROCKET_SKY_ZERO_LONG),'Strict inclusive sky-zero protocol flag');
  const skyZeroLong=process.env.AIR_ROCKET_SKY_ZERO_LONG==='1';
  assert.ok(!skyZeroLong||skyZero,'Inclusive sky protocol requires isolated exact-zero source');
  assert.ok(!reuseQuadrature||atmosphereFramePair&&!skyZero&&!cameraSolar&&!longFramePair,'Quadrature reuse must be isolated from other candidates');
  assert.ok(!pointPairElision||atmosphereFramePair&&!reuseQuadrature&&!skyZero&&!cameraSolar&&!longFramePair&&!atmosphereCounters&&!atmosphereSamples&&!actorContext,
    'Point-pair parent elision requires isolated complete-frame qualification');
  const inclusiveFramePair=skyZeroLong||reuseQuadrature||pointPairElision||pointStatsMemo;
  assert.ok(!atmosphereCounters||atmosphereBudget&&!atmosphereFramePair&&!atmospherePair&&!reuseQuadrature&&!cameraSolar&&!skyZero,
    'Query attribution uses only the delivered bounded atmosphere, no other shader candidate');
  assert.ok(!atmosphereFramePair||(atmosphereBudget||pointStatsMemo)&&!atmospherePair,'Frame pairing excludes component timestamp fixture');
  assert.ok(!atmosphereBudget||sunSweep,'Bounded atmosphere requires complete near-ground solar attribution');
  assert.ok(!sunSweep||nearGround,'Sun attribution requires near-ground ordinary RHI');
  assert.ok(!nearGround||uiLighting&&!specularLocalShadowQueries&&!specularLightControls&&!singlePreview&&!pairBootstrap&&!sourceMigration,
    'Near-ground attribution uses ordinary UI-lighting RHI without shader candidates');
  assert.ok(process.env.AIR_ROCKET_SCRATCH_POISON === undefined || ['0','1'].includes(process.env.AIR_ROCKET_SCRATCH_POISON),'Strict scratch poison flag');
  const scratchPoison = process.env.AIR_ROCKET_SCRATCH_POISON === '1';
  assert.ok(process.env.AIR_ROCKET_CAMERA_PAIRED === undefined || ['0','1'].includes(process.env.AIR_ROCKET_CAMERA_PAIRED),'Strict camera paired flag');
  const cameraPaired = process.env.AIR_ROCKET_CAMERA_PAIRED === '1';
  for(const key of ['AIR_ROCKET_LOCAL_SHADOW_QUERIES','AIR_ROCKET_HEADLAMP','AIR_ROCKET_LIGHT_TRANSITIONS','AIR_ROCKET_PAIRED','AIR_ROCKET_VIEW_SWEEP','AIR_ROCKET_TRACE_COUNTERS','AIR_ROCKET_PRIMARY_PARENT','AIR_ROCKET_PRIMARY_PAIRED','AIR_ROCKET_PRIMARY_TAIL','AIR_ROCKET_PRIMARY_TAIL_REFERENCE','AIR_ROCKET_PRIMARY_TAIL_TIMINGS'])
    assert.ok(process.env[key]===undefined||['0','1'].includes(process.env[key]),'Strict '+key);
  const localShadowQueries=process.env.AIR_ROCKET_LOCAL_SHADOW_QUERIES==='1';
  const headlamp=process.env.AIR_ROCKET_HEADLAMP==='1';
  const lightTransitions=process.env.AIR_ROCKET_LIGHT_TRANSITIONS==='1';
  const paired=process.env.AIR_ROCKET_PAIRED==='1';
  const viewSweep=process.env.AIR_ROCKET_VIEW_SWEEP==='1';
  const traceCounters=process.env.AIR_ROCKET_TRACE_COUNTERS==='1';
  const primaryParent=process.env.AIR_ROCKET_PRIMARY_PARENT==='1';
  const primaryPaired=process.env.AIR_ROCKET_PRIMARY_PAIRED==='1';
  const primaryTail=process.env.AIR_ROCKET_PRIMARY_TAIL==='1';
  const primaryTailReference=process.env.AIR_ROCKET_PRIMARY_TAIL_REFERENCE==='1';
  const primaryTailTimings=process.env.AIR_ROCKET_PRIMARY_TAIL_TIMINGS==='1';
  assert.ok(!specularLocalShadowQueries||uiLighting&&!singlePreview&&!pairBootstrap&&!sourceMigration,'Specular query diagnostic requires isolated authored UI three-view workload');
  assert.ok(!specularLightControls||uiLighting&&!singlePreview&&!pairBootstrap&&!sourceMigration,'Specular light controls require isolated authored UI three-view workload');
  assert.ok(!specularRetainedPair||specularLocalShadowQueries&&specularLightControls,'Retained pair requires isolated Specular candidate and light controls');
  assert.ok(!specularShadowBatch||specularRetainedPair,'Batch query qualification requires retained pair');
  assert.ok(!singlePreview||uiLighting&&!pairBootstrap&&!sourceMigration,'Single preview uses ordinary actor source without bootstrap or migration');
  assert.ok(!pairBootstrap || uiLighting&&!sourceMigration,'Pair bootstrap requires authored UI lighting without source-bank migration');
  assert.ok(!sourceMigration || uiLighting,'Migration diagnostic requires authored UI lighting admission');
  assert.ok(!uiLighting || cameraResidency && (viewSweep||profileCapture||solarHistoryPair) && !paired && !headlamp && !lightTransitions && !scratchPoison
    && !localShadowQueries && !primaryParent && !primaryPaired && !primaryTail && !traceCounters,
    'UI lighting diagnostic requires ordinary dual-point three-view RHI, no candidates');
  assert.ok(!cameraPaired || cameraResidency&&paired&&headlamp&&localShadowQueries&&!viewSweep&&!lightTransitions&&!scratchPoison,
    'Camera paired qualification requires isolated lit/idle query ABBAAB across three views');
  assert.ok(!scratchPoison || cameraResidency && localShadowQueries && !paired,'Scratch poison requires isolated dual-point local query validation');
  assert.ok(!cameraResidency || !primaryTail && !primaryParent && !primaryPaired && !traceCounters && (!paired||cameraPaired),
    'Camera residency attribution excludes unrelated shader candidates');
  assert.ok(!primaryTailTimings||primaryTail&&!primaryTailReference,'Stage timings require isolated candidate, no reference replay');
  assert.ok(!primaryTailReference||primaryTail,'Tail reference requires tail candidate');
  assert.ok(!primaryTail||viewSweep&&!primaryPaired&&!primaryParent&&!traceCounters&&!paired&&!localShadowQueries&&!headlamp&&!lightTransitions,
    'Primary tail qualification requires isolated dry baseline view sweep');
  assert.ok(!primaryPaired||viewSweep&&!paired&&!traceCounters&&!headlamp&&!localShadowQueries&&!lightTransitions&&!primaryParent,
    'Primary paired attribution requires isolated baseline view sweep');
  assert.ok(!traceCounters||viewSweep&&!paired&&!headlamp&&!localShadowQueries&&!lightTransitions,
    'Counter attribution requires isolated ordinary view sweep');
  assert.ok(!viewSweep||!paired,'Keep view attribution separate from paired schedule cost');
  assert.ok(!paired||headlamp,'Paired cohorts require the headlamp preset');
  assert.ok(!lightTransitions||headlamp,'Transition controls require the headlamp cohort');
  assert.ok(!emitterDemand||compilationEvents&&nearGround&&uiLighting&&cameraResidency&&viewSweep
    &&![atmosphereBudget,sunSweep,pointPairElision,cameraSolar,skyZero,atmosphereCounters,paired,headlamp,
      localShadowQueries,specularLocalShadowQueries,specularRetainedPair,specularShadowBatch,singlePreview,pairBootstrap,
      sourceMigration,primaryTail,primaryPaired,traceCounters,scratchPoison].some(Boolean),
    'Emitter demand requires exclusive original near-ground full-RHI pipeline capture');
  assert.ok(!aerialRgbCompare||nearGround&&uiLighting&&cameraResidency&&viewSweep&&sunSweep
    &&![atmosphereBudget,emitterDemand,pointPairElision,cameraSolar,skyZero,atmosphereCounters,paired,headlamp,
      localShadowQueries,specularLocalShadowQueries,specularRetainedPair,specularShadowBatch,singlePreview,pairBootstrap,
      sourceMigration,primaryTail,primaryPaired,traceCounters,scratchPoison].some(Boolean),
    'Aerial RGB comparison requires isolated ordinary near-ground twelve-state HDR capture');
  assert.ok(!aerialRgbCost||!aerialRgbCompare&&nearGround&&uiLighting&&cameraResidency&&viewSweep&&sunSweep
    &&![atmosphereBudget,emitterDemand,pointPairElision,cameraSolar,skyZero,atmosphereCounters,paired,headlamp,
      localShadowQueries,specularLocalShadowQueries,specularRetainedPair,specularShadowBatch,singlePreview,pairBootstrap,
      sourceMigration,primaryTail,primaryPaired,traceCounters,scratchPoison].some(Boolean),
    'Aerial RGB cost requires isolated near-ground twelve-state ABBAAB without comparison work');
  assert.ok(!aerialPostCostHdr||aerialRgbCost,'Post-cost HDR requires the isolated cost schedule');
  assert.ok(!aerialVolume||(aerialRgbCompare||aerialRgbCost&&aerialPostCostHdr||aerialReuseDiagnostic)&&!aerialEligibility,
    'Volume requires isolated HDR comparison or paired cost with fresh post-cost HDR');
  assert.ok(!aerialVolumeDemand||aerialVolume&&(aerialRgbCompare||aerialRgbCost&&aerialPostCostHdr||aerialReuseDiagnostic),
    'Demand volume requires isolated comparison or paired cost with fresh HDR');
  assert.ok(!aerialFullBody||aerialVolumeDemand&&aerialRgbCost&&aerialPostCostHdr&&!aerialReuseDiagnostic,
    'Full-body cost policy requires demand paired cost and fresh HDR, not a diagnostic-only run');
  assert.ok(!aerialReuseDiagnostic||aerialVolumeDemand&&nearGround&&uiLighting&&cameraResidency&&viewSweep&&sunSweep
    &&![aerialRgbCost,aerialRgbCompare,aerialPostCostHdr,aerialEligibility,atmosphereBudget,emitterDemand,pointPairElision,
      cameraSolar,skyZero,atmosphereCounters,paired,headlamp,localShadowQueries,specularLocalShadowQueries,
      specularRetainedPair,specularShadowBatch,singlePreview,pairBootstrap,sourceMigration,primaryTail,primaryPaired,
      traceCounters,scratchPoison].some(Boolean),'Reuse snapshots are exclusive diagnostic work, never cost or quality acceptance');
  assert.ok(!aerialEligibility||!aerialRgbCost&&!aerialRgbCompare&&nearGround&&uiLighting&&cameraResidency&&viewSweep&&sunSweep
    &&![atmosphereBudget,emitterDemand,pointPairElision,cameraSolar,skyZero,atmosphereCounters,paired,headlamp,
      localShadowQueries,specularLocalShadowQueries,specularRetainedPair,specularShadowBatch,singlePreview,pairBootstrap,
      sourceMigration,primaryTail,primaryPaired,traceCounters,scratchPoison].some(Boolean),
    'Eligibility diagnostics require isolated ordinary twelve-state inputs, not a performance candidate');
  const out=resolve(destination);await mkdir(out);
  const save=(name,data)=>writeFile(join(out,name),typeof data==='string'||Buffer.isBuffer(data)?data:JSON.stringify(data,null,2),{flag:'wx'});
  const ablation=solarAblation?createSolarAblationDevice({selector:()=>selector,save,headerCache:solarHeaderCache}):null;
  const headlampSource=headlampSourceVariant?createHeadlampSourceDevice({selector:()=>selector,save,mode:'analytic'}):null;
  if(headlampSourceVariant)for(const path of ['tools/helpers/headlamp-source-device.mjs','shaders/webgpu/headlamp-shadow-specialization.mjs'])
    await save('source-'+path.replaceAll('/','__'),await readFile(new URL('../'+path,import.meta.url)));
  if(solarHeaderCache)await save('source-relief-header-invocation-cache.mjs',await readFile(new URL('../shaders/webgpu/relief-header-invocation-cache.mjs',import.meta.url)));
  if(solarAblation)for(const name of ['atmosphere-solar-ablation.mjs','atmosphere-solar-ablation-device.mjs'])
    await save('source-'+name,await readFile(new URL('./helpers/'+name,import.meta.url)));
  const progress=data=>writeFile(join(out,'progress.json'),JSON.stringify(data,null,2));
  const emitterHdr=emitterDemand||solarHistoryPair||solarHistoryMutation||solarHistoryCost?createOutputHdrCapture({save}):null;
  const aerialVolumeQa=aerialVolume?(aerialVolumeDemand?createAerialVolumeDemandRhiQa:createAerialVolumeRhiQa)({
    config:{tilePixels:16,depthSegments:32,farDistance:1e6,depthScale:1},maxBytes:64*1024**2}):null;
  let emitterReference=null;
  const budgetQa=atmosphereBudget&&!pointPairElision?createAtmosphereBudgetHDR({save,pairedTiming:atmospherePair,reuseQuadrature,attributeQueries:atmosphereCounters,attributeSamples:atmosphereSamples,gatherRequests,tiledGather,scalarQueries,fixedSlots,horizonRepair,measureStages,queryCapacity,boundedCooperative,actorContext}):null;
  const solarQa=cameraSolar?createCameraSolarRhiPair({save,primaryDemand:cameraSolarDemand,costPolicy:cameraSolarCost}):null;
  const primarySkyQa=primarySkyPair?createPrimarySkyViewRhiPair({save}):null;
  let zeroQa;
  if(skyZero){
    const helper=resolve(sourceRoot,'tests/helpers/historical-sky-camera-admission.mjs');
    await save('zero-camera-restoration.mjs',await readFile(helper));
    const {restoreSkyCameraAdmission}=await import(pathToFileURL(helper).href);
    zeroQa=createSkyCameraZeroRhiPair({save,restore:restoreSkyCameraAdmission});
  }
  let pointQa,parentCacheBinding;
  const parentCacheTextures=[];
  if(pointPairElision||pointStatsMemo){
    const context={window:{}};vm.runInNewContext(await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),context);
    pointQa=createPointPairRhiPair({save,extraGroup:parentGridCache?()=>{
      assert.ok(parentCacheBinding,'Cache resources must be prepared before pipelines');return parentCacheBinding;
    }:null,transform:source=>pointStatsMemo?memoizePointStatistics(source,context.window.EngineWgslModuleSelector):parentLocalTrace
      ?(parentGridCache?buildCachedParentLocalTrace:buildParentLocalTrace)(source,context.window.EngineWgslModuleSelector.functionRange,{actorPlateau:true})
      :finiteAnglesRhi
      ?buildParentZeroLongitudeSource(buildPointZeroAngleSource(source,context.window.EngineWgslModuleSelector.functionRange),context.window.EngineWgslModuleSelector)
      :(terrainFirstSun?buildTerrainFirstSunSource:elideOpaquePairParent)(source,context.window.EngineWgslModuleSelector.functionRange),
      entryPoints:pointPairAtmosphereOnly||pointStatsMemo?['atmosphereMain']:null});
  }
  const api=await import(pathToFileURL(resolve(dawn)).href);Object.assign(globalThis,api.globals);
  const {loadHeadlessRhiHost}=await import('./helpers/headless-rhi-host.mjs');
  let fixture=await buildRocketPadProfileFixture({pointFetch:createPointProfileFetch(origin)});
  let observedReplayDiagnostic=null;
  if(solarHistoryObservedView){
    assert.ok(!nearGround,'Observed replay cannot overwrite its pose with the near-ground preset');
    assert.ok(cameraResidency&&uiLighting,'Observed replay requires camera residency and UI profile');
    observedReplayDiagnostic=await readFile(new URL('../docs/evidence/rocket-ordinary-profile-20261113/point-pair-ready-followup.json',import.meta.url));
    fixture=withObservedRocketView(fixture,JSON.parse(observedReplayDiagnostic));
  }
  if(terrainAuthority)assert.ok(fixture.scene.terrain?.[0]===1&&!fixture.scene.terrainPatch?.patches,
    'QA authority requires exactly one resident v1 terrain packet');
  if(nearGround)fixture=withRocketNearGroundCamera(fixture);
  const actorFixture=fixture;
  if(cameraResidency)fixture=await withRocketCameraRelief(fixture,origin);
  // Reject unsupported adaptive preparation before any GPU pipeline compilation.
  const adaptivePrepared=adaptiveTerrain?buildAdaptiveReliefRhiPatch(fixture):null;
  const renderWidth=solarHistoryObservedView?fixture.metadata.width:512,renderHeight=solarHistoryObservedView?fixture.metadata.height:320;
  const displayWidth=renderWidth*2,displayHeight=renderHeight*2;
  const input=rocketRhiFrameInput(fixture,{width:renderWidth,height:renderHeight}),errors=[],diagnostics=[],samples=[],stages=[],images=[],cpu=[],counters=[];
  let seedTile=null,conformingSeedIdentity=null;
  if(conformingTerrain){
    const {buildConformingTerrainRhiSeed}=await import('./helpers/conforming-terrain-rhi-seed.mjs');
    const restored=buildConformingTerrainRhiSeed(fixture,input);
    seedTile=restored.seedTile;conformingSeedIdentity=restored.report;
    await save('conforming-seed-identity.json',conformingSeedIdentity);
  }else if(seededTerrain){
    const descriptor=describeAdaptiveReliefRhiPatch(fixture),v=input.view,xyz=p=>[p.x,p.y,p.z];
    const policy=createTerrainFrustumError({cameraPosition:xyz(v.camPos),forward:xyz(v.camForward),right:xyz(v.camRight),up:xyz(v.camUp),
      width:renderWidth,height:renderHeight,fov:input.frame.fov,minimumMeters:.05,maximumMeters:1});
    const result=prepareAdaptivePackedReliefTile({...descriptor,surface:createPackedReliefSurface(fixture.scene.relief),triangleErrorLimit:policy});
    await save('seed-terrain-preparation.json',{...result,tile:result.tile?{metadata:result.tile.metadata,frame:result.tile.frame}:null});
    assert.equal(result.status,'sampled-local-target-met','Reject unqualified seed geometry before GPU compilation');seedTile=result.tile;
  }
  const solarMutationControl=solarHistoryMutation?createSolarPrimaryMutation(input):null;
  if(uiLighting){
    const profile=await rocketUiLightingProfile(sourceRoot);
    Object.assign(input.frame,profile.settings);
    await save('authored-ui-lighting.json',profile);
  }
  if(solarHistoryObservedView){applyObservedRocketFrame(input,fixture);await save('observed-view-diagnostic.json',observedReplayDiagnostic);}
  if(headlampSourceVariant)assert.equal(input.frame.shadowMethod,3,'Observed analytic method must match source before GPU preparation');
  const tailTimingSamples=[];
  if(headlamp)Object.assign(input.frame,{playerLightPos:{...input.view.camPos},playerLightDir:{...input.view.camForward},
    playerLightIntensity:25,playerLightColor:{r:1,g:.9,b:.75}});
  let device,rawDevice,closing=false,canvasTexture,rhi,layer,runtime,selector,counterTarget,tailHook,tailSelector,mappedAtmosphereOwner=null;
  let solarHistoryOwner=null,solarHistoryActive=solarHistoryRhi,solarFrameFingerprint=null;const solarHistoryTokens=[];
  let seedOwner=null,seedSurface=null,seedBlankDepth=null,seedWords=null,seedEnabled=false,seedEncoder=null,seedSurfaceEncoder=null,seedFrameOpen=false,seedViewWords=null;
  let primaryDepthCapture=null,seedTextureCapture=null;
  let exactTerrainQa=null,exactTerrainMode='off',exactReference=null;
  if(conformingDepth){
    const {createConformingSeedTextureCapture}=await import('./helpers/conforming-seed-texture-capture.mjs');
    const {createConformingPrimaryDepthCapture}=await import('./helpers/conforming-primary-depth-capture.mjs');
    seedTextureCapture=createConformingSeedTextureCapture({width:renderWidth,height:renderHeight});
    primaryDepthCapture=createConformingPrimaryDepthCapture({width:renderWidth,height:renderHeight});
  }
  let eligibilityCapture=null;
  let volumeSnapshot=null;
  let lookupDiagnosticCode=null;
  if(primaryTail){const context={window:{}};vm.runInNewContext(await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),context);tailSelector=context.window.EngineWgslModuleSelector;}
  const textureViews=new WeakMap(),instrumentedModules=[],shaderWrites=[],counterReadbacks=[];
  const primaryModuleRecords=[],primaryModuleHashes=new Set();let activePrimary=primaryParent;
  const emitterViewUniformBuffers=new WeakSet();let emitterLastUniforms=null;
  const counts={buffers:0,textures:0,writeBufferCalls:0,writeBufferBytes:0,writeTextureCalls:0};
  let profileSubmitCount=0;
  let profilePhase='startup';
  const retainedOwners=[];
  const retainedBudget=specularRetainedPair?createRetainedResourceBudget({limitBytes:2*1024**3}):null;
  let retainedLeaseHost=null,retainedPipelineCache=null,physicalDeviceRequests=0,borrowedDeviceReturns=0,deviceDescriptor=null;
  const poisonedScratch=[];
  const root=resolve(sourceRoot),assetInputs=[];
  const fileFetch=async url=>{
    const p=resolve(root,String(url).replace(/^\//,''));assert.ok(p.startsWith(root+sep),'Local asset path');
    const b=await readFile(p);assetInputs.push({path:String(url),bytes:b.length,sha256:sha(b)});
    return new Response(b,{headers:{'Content-Type':/\.png$/i.test(p)?'image/png':'image/jpeg'}});
  };
  class ResizeCanvas {
    constructor(width,height){this.width=width;this.height=height;}
    getContext(kind){assert.equal(kind,'2d');return {drawImage:bitmap=>{this.sourceEncoded=bitmap.sourceEncoded;assert.ok(this.sourceEncoded,'Encoded resize input');}};}
  }
  const createImageBitmap=async blob=>{
    const b=blob instanceof ResizeCanvas?blob.sourceEncoded:Buffer.from(await blob.arrayBuffer());
    let decoded;
    if(b[0]===137)decoded=PNG.sync.read(b);
    else{
      // Native decode avoids jpeg-js's >1.5GiB working set for the real 16K map.
      let dimensions;
      for(let p=2;p<b.length-8;){assert.equal(b[p],255,'JPEG marker');const marker=b[p+1],size=b.readUInt16BE(p+2);
        if([192,193,194].includes(marker)){dimensions={height:b.readUInt16BE(p+5),width:b.readUInt16BE(p+7)};break;}p+=2+size;}
      assert.ok(dimensions&&dimensions.width*dimensions.height<=140*1024*1024,'Bounded JPEG dimensions');
      const sourceDimensions=dimensions;
      if(blob instanceof ResizeCanvas)dimensions={width:blob.width,height:blob.height};
      const expected=dimensions.width*dimensions.height*4;
      const data=await new Promise((resolve,reject)=>{
        const resize=blob instanceof ResizeCanvas?['-vf',`scale=${dimensions.width}:${dimensions.height}:flags=lanczos`]:[];
        const child=spawn('ffmpeg',['-hide_banner','-loglevel','error','-threads','1','-i','pipe:0',...resize,'-f','rawvideo','-pix_fmt','rgba','pipe:1'],{windowsHide:true,stdio:['pipe','pipe','pipe']});
        const timer=setTimeout(()=>child.kill(),30000);
        const chunks=[],messages=[];let length=0,overflow=false;
        child.stdout.on('data',c=>{length+=c.length;if(length>expected){overflow=true;child.kill();}else chunks.push(c);});
        child.stderr.on('data',c=>messages.push(c));child.on('error',e=>{clearTimeout(timer);reject(e);});child.stdin.on('error',()=>{});
        child.on('close',code=>{clearTimeout(timer);code||overflow||length!==expected?reject(Error('Native JPEG decode failed: '+Buffer.concat(messages).toString())):resolve(Buffer.concat(chunks,length));});
        child.stdin.end(b);
      });decoded={...dimensions,data,sourceDimensions};
    }
    return {...decoded,sourceEncoded:b,close(){this.data=null;this.sourceEncoded=null;}};
  };
  await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
    const gpuPort={getPreferredCanvasFormat:()=>'rgba8unorm',requestAdapter:async()=>({
      features:adapter.features,limits:adapter.limits,info:adapter.info,
      async requestDevice(desc){
        if(specularShadowBatch)assert.equal(desc.requiredLimits?.maxStorageBuffersPerShaderStage??8,8,
          'Portable external flag capture must retain the standard eight-buffer device contract');
        if(specularRetainedPair&&device){
          assert.equal(JSON.stringify(desc),deviceDescriptor,'Identical shared-device feature/limit request');
          borrowedDeviceReturns++;return device;
        }
        physicalDeviceRequests++;deviceDescriptor=JSON.stringify(desc);
        rawDevice=await adapter.requestDevice(desc);
        rawDevice.addEventListener('uncapturederror',e=>errors.push(e.error.message));
        rawDevice.lost.then(i=>{if(!closing||i.reason!=='destroyed')errors.push('device lost: '+i.message);});
        if(compilationEvents)rawDevice=compilationTimeline(rawDevice,{record:event=>compilationEvents.push(event)});
        if(ablation)rawDevice=ablation.wrap(rawDevice);
        if(headlampSource)rawDevice=headlampSource.wrap(rawDevice);
        rawDevice=profileRocketPassDevice(rawDevice,profilePasses,profileCapture?()=>profilePhase:null);
        if(aerialEligibility)eligibilityCapture=createAerialEligibilityCapture({device:rawDevice,save,GPUBufferUsage,GPUTextureUsage,GPUMapMode});
        if(aerialReuseDiagnostic)volumeSnapshot=createAerialVolumeSnapshot({device:rawDevice,save,GPUBufferUsage,GPUTextureUsage,GPUMapMode,reasonCapture:true});
        if(primaryTail)tailHook=createReliefPrimaryTailRhiHook({device:rawDevice,selector:()=>tailSelector,
          contracts:()=>host.window.EngineWebGPUProPipelines.getProResourceContracts(),save,reference:primaryTailReference,timings:primaryTailTimings});
        const queue=new Proxy(rawDevice.queue,{get(q,k){
          if(profileCapture&&k==='submit')return (...args)=>{profileSubmitCount++;return q.submit(...args);};
          if(k==='copyExternalImageToTexture')return (src,dst,size)=>{
            let data=src.source.data;assert.ok(data,'Decoded RGBA image required');
            const w=src.source.width,h=src.source.height;
            if(src.flipY){const flipped=new Uint8Array(data.length);for(let y=0;y<h;y++)flipped.set(data.subarray(y*w*4,(y+1)*w*4),(h-1-y)*w*4);data=flipped;}
            counts.writeTextureCalls++;q.writeTexture(dst,data,{bytesPerRow:w*4,rowsPerImage:h},size);
          };
          if(k==='writeBuffer')return (...args)=>{counts.writeBufferCalls++;const d=args[2],unit=ArrayBuffer.isView(d)?d.BYTES_PER_ELEMENT:1;
            if(emitterDemand&&emitterViewUniformBuffers.has(args[0])){
              assert.equal(args[1],0);const offset=(args[3]??0)*unit,length=args[4]===undefined?d.byteLength-offset:args[4]*unit;
              assert.equal(length,496);emitterLastUniforms=Buffer.from(new Uint8Array(d.buffer??d,(d.byteOffset??0)+offset,length));
            }
            if(atmosphereSamples)budgetQa.bufferWrite(...args);
            counts.writeBufferBytes+=args[4]===undefined?d.byteLength-(args[3]??0)*unit:unit*args[4];return q.writeBuffer(...args);};
          const v=q[k];return typeof v==='function'?v.bind(q):v;
        }});
        device=new Proxy(rawDevice,{get(d,k){if(k==='queue')return queue;
          if(terrainAuthority&&k==='createShaderModule')return desc=>{
            if(!/\bfn traceMain\(/.test(desc.code))return d.createShaderModule(desc);
            const range=host.window.EngineWgslModuleSelector.functionRange;
            const canonical=range(host.window.EngineShaderChunks.webgpuRay.createRayIntersectionsWGSL({worldGeometry:true,globalRelief:true}),
              'intersectGravityBodyHit').text;
            const code=withRasterPrimaryTerrain(desc.code,range,canonical);
            shaderWrites.push(save('terrain-authority-original.wgsl',desc.code),save('terrain-authority-primary.wgsl',code));
            return d.createShaderModule({...desc,code});
          };
          if(aerialVolumeQa&&k==='createBindGroupLayout')return desc=>{
            const adapted=aerialVolumeQa.adaptBindGroupLayoutDescriptor(desc);
            return d.createBindGroupLayout(volumeSnapshot?volumeSnapshot.adaptResolveLayout(adapted):adapted);
          };
          if(aerialVolumeDemand&&k==='createShaderModule')return desc=>{
            const module=d.createShaderModule(desc);aerialVolumeQa.noteModule(module,desc);return module;
          };
          if(aerialVolumeDemand&&k==='createPipelineLayout')return desc=>{
            const layout=d.createPipelineLayout(desc);aerialVolumeQa.notePipelineLayout(layout,desc);return layout;
          };
          if(aerialVolumeDemand&&k==='createComputePipelineAsync')return desc=>aerialVolumeQa.createPipeline(d,desc);
          if(volumeSnapshot&&k==='createTexture')return desc=>{counts.textures++;return volumeSnapshot.createTexture(desc);};
          if(volumeSnapshot&&k==='createBuffer')return desc=>{counts.buffers++;return volumeSnapshot.createBuffer(desc);};
          if(volumeSnapshot&&k==='createBindGroup')return desc=>volumeSnapshot.createBindGroup(desc);
          if(volumeSnapshot&&k==='createCommandEncoder')return desc=>volumeSnapshot.createCommandEncoder(desc);
          if(eligibilityCapture&&k==='createTexture')return desc=>{counts.textures++;return eligibilityCapture.createTexture(desc);};
          if(eligibilityCapture&&k==='createBindGroup')return desc=>eligibilityCapture.createBindGroup(desc);
          if(eligibilityCapture&&k==='createCommandEncoder')return desc=>eligibilityCapture.createCommandEncoder(desc);
          if(emitterDemand&&k==='createShaderModule')return desc=>{
            const key=sha(desc.code);
            if(!primaryModuleHashes.has(key)){primaryModuleHashes.add(key);shaderWrites.push(save('emitter-module-'+key+'.wgsl',desc.code));}
            primaryModuleRecords.push({sha256:key,bytes:Buffer.byteLength(desc.code),label:desc.label??null});
            return d.createShaderModule(desc);
          };
          if(emitterHdr&&k==='createBindGroup')return desc=>{
            const uniform=desc.entries.find(e=>e.binding===0)?.resource?.buffer;
            if(desc.entries.length===19&&uniform?.size===496)emitterViewUniformBuffers.add(uniform);
            const group=d.createBindGroup(desc);emitterHdr.group(group,desc);return group;
          };
          if(emitterHdr&&k==='createCommandEncoder')return desc=>emitterHdr.interceptEncoder(d.createCommandEncoder(desc));
          if(emitterHdr&&k==='createTexture')return desc=>{counts.textures++;const texture=d.createTexture(desc);emitterHdr.texture(texture);return texture;};
          if((budgetQa||pointQa||primarySkyQa)&&k==='createShaderModule')return desc=>{const module=d.createShaderModule(desc);budgetQa?.module(module,desc);solarQa?.module(module,desc);zeroQa?.module(module,desc);pointQa?.module(module,desc);primarySkyQa?.module(module,desc);return module;};
          if((budgetQa||pointQa||primarySkyQa)&&k==='createComputePipelineAsync')return async desc=>{const pipeline=await d.createComputePipelineAsync(desc);budgetQa?.pipeline(pipeline,desc);solarQa?.pipeline(pipeline,desc);zeroQa?.pipeline(pipeline,desc);pointQa?.pipeline(pipeline,desc);primarySkyQa?.pipeline(pipeline,desc);return pipeline;};
          if((budgetQa||pointQa)&&k==='createBindGroup')return desc=>{const group=d.createBindGroup(desc);budgetQa?.group(group,desc);solarQa?.group(group,desc);zeroQa?.group(group,desc);pointQa?.group(group,desc);return group;};
          if((budgetQa||pointQa||primarySkyQa)&&k==='createCommandEncoder')return desc=>{
            const original=d.createCommandEncoder(desc),encoder=budgetQa?budgetQa.interceptEncoder(original):original;
            return primarySkyQa?primarySkyQa.interceptEncoder(encoder):pointQa?pointQa.interceptEncoder(encoder):solarQa?solarQa.interceptEncoder(encoder):zeroQa?zeroQa.interceptEncoder(encoder):encoder;
          };
          if((solarQa||zeroQa||pointQa)&&k==='createTexture')return desc=>{
            counts.textures++;const texture=d.createTexture(desc);(pointQa??solarQa??zeroQa).texture(texture);return texture;
          };
          if(primaryTail){const method=tailHook.intercept(k);if(method)return method;}
          if(primaryPaired&&k==='createShaderModule')return desc=>{
            const code=desc.code,key=sha(code),trace=/\bfn traceMain\(/.test(code);
            primaryModuleRecords.push({primaryParentDirectionalBounds:activePrimary,trace,sha256:key,bytes:Buffer.byteLength(code),utf16Length:code.length});
            if(!primaryModuleHashes.has(key)){primaryModuleHashes.add(key);shaderWrites.push(save('primary-paired-module-'+key+'.wgsl',code));}
            return d.createShaderModule(desc);
          };
          if(traceCounters&&k==='createShaderModule')return desc=>{
            if(!/\bfn traceMain\(/.test(desc.code))return d.createShaderModule(desc);
            const code=instrumentPrimaryTerrainCounters(desc.code,selector.functionRange),index=instrumentedModules.length;
            instrumentedModules.push({index,originalSha256:sha(desc.code),instrumentedSha256:sha(code)});
            shaderWrites.push(save('trace-counter-original-'+index+'.wgsl',desc.code),save('trace-counter-instrumented-'+index+'.wgsl',code));
            return d.createShaderModule({...desc,code});
          };
          if(traceCounters&&k==='createBindGroup')return desc=>{
            if(desc.entries.length===4&&desc.entries.every(e=>textureViews.has(e.resource))){
              const entries=[...desc.entries].sort((a,b)=>a.binding-b.binding),views=entries.map(e=>textureViews.get(e.resource));
              if(entries.every((e,i)=>e.binding===i)&&views[0].format==='rgba32float'&&views.slice(1).every(v=>v.format==='rgba16float'))counterTarget=views[3];
            }
            return d.createBindGroup(desc);
          };
          if(traceCounters&&k==='createTexture')return desc=>{
            counts.textures++;
            const storage=(desc.usage&GPUTextureUsage.STORAGE_BINDING)!==0;
            const capture=storage&&['rgba16float','rgba32float'].includes(desc.format);
            const texture=d.createTexture(capture?{...desc,usage:desc.usage|GPUTextureUsage.COPY_SRC}:desc);
            if(capture){const createView=texture.createView.bind(texture);
              Object.defineProperty(texture,'createView',{value:(...args)=>{
                const view=createView(...args);textureViews.set(view,{texture,format:desc.format,width:texture.width,height:texture.height});return view;
              }});
            }
            return texture;
          };
          if(k==='createTexture'||k==='createBuffer')return (...args)=>{
            counts[k==='createTexture'?'textures':'buffers']++;
            if(scratchPoison&&k==='createBuffer'&&args[0].label==='direct-tile-scratch'){
              const descriptor=args[0];assert.ok(!descriptor.mappedAtCreation&&descriptor.size%4===0,'Fresh aligned scratch');
              const buffer=d.createBuffer({...descriptor,mappedAtCreation:true});
              new Uint32Array(buffer.getMappedRange()).fill(0x7fc00000);buffer.unmap();
              poisonedScratch.push({label:descriptor.label,bytes:descriptor.size,word:0x7fc00000});
              return buffer;
            }
            return retainedBudget?retainedBudget.create(descriptor=>d[k](descriptor),k==='createTexture'?'texture':'buffer',args[0]):d[k](...args);
          };
          const v=d[k];return typeof v==='function'?v.bind(d):v;}});
        if(seedCapture)device=seedCapture.wrap(device);
        if(seedTextureCapture)device=seedTextureCapture.wrap(device);
        if(exactTerrainRhi)device=exactSubmitObserver.wrap(device);
        if(exactTerrainRhi)device=new Proxy(device,{get(target,key){
          if(key==='createBindGroup')return descriptor=>{
            const group=target.createBindGroup(descriptor),field=descriptor.entries.find(e=>e.binding===18)?.resource?.buffer;
            if(field)exactSceneFields.set(group,field);return group;
          };
          const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;
        }});
        return device;
      }} )};
    const makeCanvas=()=>{
      let ownedTexture=null;
      const result={width:displayWidth,height:displayHeight,getContext(kind){assert.equal(kind,'webgpu');return {
        configure(){ownedTexture?.destroy();ownedTexture=device.createTexture({label:'headless-final-display',size:[result.width,result.height],format:'rgba8unorm',usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.COPY_SRC});},
        unconfigure(){if(canvasTexture===ownedTexture)canvasTexture=null;ownedTexture?.destroy();ownedTexture=null;},
        getCurrentTexture(){canvasTexture=ownedTexture;return ownedTexture;}};}};
      return result;
    };
    const canvas=makeCanvas();
    const hostConsole={...console,warn(...args){diagnostics.push(args.map(String).join(' '));console.warn(...args);}};
    let pairV3FastPathHook=null;
    const host=await loadHeadlessRhiHost({gpu:gpuPort,sourceRoot:root,
      ...(pairV3FastPathRhi?{beforePipelineFactoryLoad(window){
        pairV3FastPathHook=installPointPairV3FastPathRhi(window);
      }}:{}),
      ...(emitterDemand||aerialVolumeQa||solarHistoryRhi?{beforeRendererLoad(window){
        if(solarHistoryRhi&&!solarHistoryNormalClock){
          const original=window.EngineWebGPUUniforms;
          window.EngineWebGPUUniforms=Object.freeze({...original,writeWebGPUUniforms(options){
            return original.writeWebGPUUniforms({...options,stochasticSampleTick:0});
          }});
        }
        if(emitterDemand)emitterReference=installLocalEmitterRhiReference(window);
        if(aerialVolumeQa)aerialVolumeQa.install(window);
        if(aerialReuseDiagnostic){
          const original=window.EngineAerialField;
          window.EngineAerialField=Object.freeze({...original,build(source){
            const graph=original.build(source);
            const diagnostic=instrumentAerialVolumeResolve(window,graph.resolve);
            lookupDiagnosticCode=diagnostic.code;
            return Object.freeze({...graph,resolve:diagnostic.code});
          }});
        }
      }}:{}),
      globals:{...api.globals,fetch:fileFetch,createImageBitmap,OffscreenCanvas:ResizeCanvas,
      performance,console:hostConsole,URLSearchParams,AbortController,URL,Blob,Response,setTimeout,clearTimeout,
      location:{search:'?framePerf=1&gpuPassPerf=1',hostname:'localhost'}}});
    selector=host.window.EngineWgslModuleSelector;
    if(primaryDepthCapture)primaryDepthCapture.install(host.window);
    const fullBodyCostPolicy=aerialFullBody?installFullBodyAerialCostPolicy(host.window):null;
    if(fullBodyCostPolicy){
      await save('aerial-full-body-policy.json',fullBodyCostPolicy.receipt());
      await save('source-tools__helpers__aerial-full-body-cost-policy.mjs',await readFile(new URL('./helpers/aerial-full-body-cost-policy.mjs',import.meta.url)));
    }
    if(completionPhases){
      await save('completion-phase-diagnostic.json',{enabled:true,diagnosticOnly:true,
        scope:'Host-observed queue/event-loop intervals; not GPU execution or cost qualification'});
      await save('source-tools__helpers__frame-completion-phases.mjs',await readFile(new URL('./helpers/frame-completion-phases.mjs',import.meta.url)));
    }
    if(queueHeartbeat){
      await save('queue-heartbeat-diagnostic.json',{enabled:true,diagnosticOnly:true,requestedIntervalMs:1});
      await save('source-tools__helpers__queue-heartbeat.mjs',await readFile(new URL('./helpers/queue-heartbeat.mjs',import.meta.url)));
    }
    budgetQa?.install(host);
    requireAtmosphereBudgetModule(host.window,atmosphereBudget||(profileCapture&&!profileCanonicalGround));
    solarQa?.install(host);
    primarySkyQa?.install(host.window);
    const specularShadowResourceContract=specularShadowBatch
      ? host.window.EngineSpecularShadowBatchBuilder.getResourceContract() : null;
    const specularShadowStorage=specularShadowBatch
      ? specularShadowResourceContract.queryScheduling==='receiver-loop'
        ? 'external-f32-v3/384+180/receiver-loop' : 'external-f32-v2/384+180/scene-no-water' : null;
    if(specularShadowBatch){
      assert.equal(specularShadowResourceContract.storage,'external-f32');
      assert.equal(specularShadowResourceContract.recordStride,384);
      assert.equal(specularShadowResourceContract.flagStride,180);
      assert.deepEqual(Array.from(specularShadowResourceContract.excludedSceneBindings),[17]);
    }
    if(specularRetainedPair){
      retainedPipelineCache=host.window.EngineWebGPUPipelineCache.create();
      retainedLeaseHost=createRetainedPairLeaseHost({factory:host.window.EngineWebGPUDeviceSession,
        cache:retainedPipelineCache});
      retainedLeaseHost.select('reference');host.window.EngineWebGPUDeviceSession=retainedLeaseHost;
    }
    if(localShadowQueries)assert.equal(typeof host.window.EngineDirectShadowQueryBuilder?.createShadowQueryDirectTransport,'function');
    if(specularLocalShadowQueries)assert.equal(typeof host.window.EngineSpecularShadowQueryBuilder?.createSpecularShadowQueryTransport,'function');
    host.window.EngineFramePerf={setGpuTimingCapability(value){stages.push({timing:value});},noteGpuSample(value){samples.push(value);}};
    await save('source-provenance.json',host.provenance);
    if(aerialVolumeQa){
      const sources=[];
      for(const path of ['engine/render/aerial-volume-layout.mjs','shaders/webgpu/aerial-volume.mjs',
        'rhi/webgpu-aerial-volume.mjs','tools/helpers/aerial-volume-rhi-qa.mjs',
        ...(aerialVolumeDemand?['shaders/webgpu/aerial-volume-demand.mjs','rhi/webgpu-aerial-volume-demand.mjs',
          'tools/helpers/aerial-volume-demand-rhi-qa.mjs']:[]),
        ...(aerialReuseDiagnostic?['shaders/webgpu/aerial-volume-diagnostic.mjs','tools/helpers/aerial-volume-snapshot.mjs',
          'tools/helpers/aerial-volume-snapshot-analysis.mjs']:[])]){
        const bytes=await readFile(new URL('../'+path,import.meta.url));
        sources.push({path,sha256:sha(bytes),bytes:bytes.length});
        await save('volume-source-'+path.replaceAll('/','_'),bytes);
      }
      await save('aerial-volume-sources.json',{sources,scope:'Explicit root QA adapter over selected sourceRoot; not ordinary registration'});
    }
    if(reuseQuadrature)await save('quadrature-builder.js',await readFile(join(root,'shaders/webgpu/ray-atmosphere-query-budget.js')));
    for(const p of ['tools/rocket-rhi-frame-gpu.mjs','tools/helpers/rocket-rhi-frame-input.mjs',
      ...(nearGround?['tools/helpers/rocket-near-ground-fixture.mjs']:[]),
      ...(sunSweep||profileCapture?['tools/helpers/rocket-sun-elevation-sweep.mjs']:[]),
      ...(atmosphereBudget?['tools/helpers/atmosphere-budget-hdr.mjs','tools/helpers/atmosphere-budget-pair-timing.mjs']:[]),
      ...(atmosphereCounters?['tools/helpers/atmosphere-query-counters.mjs']:[]),
      ...(atmosphereSamples?['tools/helpers/atmosphere-query-samples.mjs']:[]),
      ...(gatherRequests?['tools/helpers/atmosphere-request-gather.mjs']:[]),
      ...(tiledGather?['rhi/atmosphere-tiled-gather.mjs','rhi/atmosphere-query-tiles.mjs']:[]),
      ...(scalarQueries?['tools/helpers/atmosphere-scalar-query-stage.mjs']:[]),
      ...(fixedSlots?['tools/helpers/atmosphere-fixed-slot-stages.mjs','tools/helpers/atmosphere-scalar-query-stage.mjs']:[]),
      ...(horizonRepair?['tools/helpers/atmosphere-horizon-repair-stages.mjs']:[]),
      ...(measureStages?['tools/helpers/atmosphere-stage-timing.mjs']:[]),
      ...(boundedCooperative?['tools/helpers/atmosphere-bounded-cooperative-stage.mjs']:[]),
      ...(actorContext?['tools/helpers/relief-actor-context-source.mjs']:[]),
      ...(cameraSolar?['tools/helpers/camera-solar-rhi-pair.mjs','engine/render/hdr-pair-error.mjs']:[]),
      ...(skyZero?['tools/helpers/sky-camera-zero-rhi-pair.mjs','engine/render/hdr-pair-error.mjs']:[]),
      ...(pointPairElision?['tools/helpers/point-pair-rhi-pair.mjs','shaders/webgpu/point-pair-parent-elision.mjs','shaders/webgpu/wgsl-module-selector.js','engine/render/hdr-pair-error.mjs']:[]),
      ...(pointStatsMemo?['tools/helpers/point-pair-rhi-pair.mjs','tools/research/point-statistics-memo.mjs',
        'tools/helpers/point-statistics-memo-rhi-policy.mjs','shaders/webgpu/wgsl-module-selector.js','engine/render/hdr-pair-error.mjs']:[]),
      ...(parentLocalTrace?['shaders/webgpu/parent-local-trace.mjs','shaders/webgpu/actor-plateau-trace.mjs']:[]),
      ...(parentGridCache?['shaders/webgpu/parent-local-cached-grid.mjs','engine/world/parent-local-grid-cache.mjs','tools/helpers/parent-cache-textures.mjs']:[]),
      ...(terrainFirstSun?['shaders/webgpu/terrain-first-sun-source.mjs']:[]),
      ...(finiteAnglesRhi?['shaders/webgpu/point-zero-angle-source.mjs','shaders/webgpu/parent-zero-longitude-source.mjs']:[]),
      ...(pairClocks?['tools/helpers/observed-frame-cohort.mjs','tools/gpu-clock-observer.mjs']:[]),
      ...(compilationEvents?['tools/helpers/compilation-timeline.mjs']:[]),
      ...(profilePasses?['tools/helpers/profile-pass-labels.mjs']:[]),
      ...(uiLighting?['tools/helpers/rocket-ui-lighting-profile.mjs']:[]),
      ...(specularRetainedPair?['tools/helpers/retained-pair-lease.mjs','tools/helpers/retained-resource-budget.mjs']:[]),
      ...(cameraResidency?['tools/helpers/rocket-camera-relief-fixture.mjs','engine/terrain/relief-camera-residency.mjs','engine/terrain/planet-relief-stream.mjs']:[]),
      'tools/helpers/headless-rhi-host.mjs','tools/helpers/rhi-qa-cleanup.mjs','tools/helpers/current-earth-surface-fixture.mjs','tools/helpers/rocket-view-sweep.mjs','tools/helpers/primary-terrain-counters.mjs',
      ...(emitterDemand?['tools/helpers/local-emitter-rhi-reference.mjs','tools/helpers/output-hdr-capture.mjs',
        'rhi/local-emitter-variant-owner.mjs','rhi/local-emitter-effective-frame.mjs','shaders/webgpu/local-emitter-absence-source.mjs']:[]),
      ...(primaryTail?['tools/helpers/relief-primary-tail-rhi-hook.mjs','tools/relief-primary-tail-timings-evidence.mjs','shaders/webgpu/relief-primary-tail.mjs','shaders/webgpu/relief-root-continuation.mjs','shaders/webgpu/wgsl-module-selector.js']:[])])
      await save('source-'+p.replaceAll('/','__'),await readFile(new URL('../'+p,import.meta.url)));
    await save('global-relief.bin',Buffer.from(fixture.scene.relief.buffer,fixture.scene.relief.byteOffset,fixture.scene.relief.byteLength));
    await save('fixture.json',fixture.metadata);await save('input-settings.json',{frame:input.frame,view:input.view,mission:input.mission,
      localShadowQueries,headlamp,lightTransitions,
      ...(emitterDemand?{localEmitterDemandRhi:true}:{}),
      ...(profilePasses?{profilePasses:true,profilePassRole:'workload',profilePassScope:'pass identity only; not candidate/reference attribution'}:{}),
      ...(profileCapture?{profileCapture:true,profileCanonicalGround,profileAtmosphereQueryBudget:profileCanonicalGround?null:1e-4}:{}),
      ...(specularLocalShadowQueries?{specularLocalShadowQueries:true,diagnosticOnly:true}:{}),
      ...(specularLightControls?{specularLightControls:true,diagnosticOnly:true}:{}),
      ...(specularRetainedPair?{specularRetainedPair:true,diagnosticOnly:true}:{}),
      ...(specularShadowBatch?{specularShadowBatch:true,specularShadowStorage,specularShadowResourceContract,diagnosticOnly:true}:{}),
      ...(singlePreview?{singlePreview:true}:{}),
      ...(pairBootstrap?{pairBootstrap:true}:{}),
      ...(bootstrapActorControl?{bootstrapActorControl:true}:{}),
      ...(sourceMigration?{ordinarySourceMigration:true}:{}),
      ...(uiLighting?{authoredUiLightingSubset:true}:{}),
      ...(cameraResidency?{cameraResidency:true}:{}),
      ...(nearGround?{nearGroundCamera:true,diagnosticOnly:true}:{}),
      ...(sunSweep?{sunElevationSweep:true}:{}),
      ...(aerialRgbCompare?{aerialRgbHDRComparison:true,diagnosticOnly:true}:{}),
      ...(aerialRgbCost?{aerialRgbCost:true,aerialHdrEvidenceSha256:'42e96b9b7ebd923b0627b9dd8da88488234f1a002372564fd048a3cbdc9065f1'}:{}),
      ...(aerialPostCostHdr?{aerialPostCostHDR:true}:{}),
      ...(aerialEligibility?{aerialEligibility:true,diagnosticOnly:true}:{}),
      ...(aerialVolumeQa?{aerialVolume:true,volumeConfig:aerialVolumeQa.receipt().config,diagnosticOnly:true}:{}),
      ...(aerialVolumeDemand?{aerialVolumeDemand:true}:{}),
      ...(aerialReuseDiagnostic?{aerialReuseDiagnostic:true,diagnosticOnly:true}:{}),
      ...(aerialVolumeQa&&aerialRgbCost?{aerialVolumeQualifiedHdrSha256:'a9e4aa0062b1171c69abdd6f8c6795b6da289840774f245f5b06c63c77af1991'}:{}),
      ...(atmosphereBudget?{atmosphereQueryBudget:1e-4}:{}),
      ...(atmosphereCounters?{atmosphereQueryCounters:true,diagnosticOnly:true,solarSubset:'0deg-horizon-only'}:{}),
      ...(atmosphereSamples?{atmosphereQuerySamples:true}:{}),
      ...(gatherRequests?{atmosphereRequestGather:true}:{}),
      ...(tiledGather?{atmosphereTiledGather:true}:{}),
      ...(scalarQueries?{atmosphereScalarQueries:true}:{}),
      ...(fixedSlots?{atmosphereFixedSlotConsumer:true}:{}),
      ...(horizonRepair?{atmosphereHorizonRepair:true}:{}),
      ...(boundedCooperative?{boundedCooperativeAtmosphere:true}:{}),
      ...(actorContext?{reliefActorContext:true}:{}),
      ...(horizonRepair?{atmosphereQueryCapacity:queryCapacity}:{}),
      ...(atmospherePair?{atmospherePairedTiming:true}:{}),
      ...(atmosphereFramePair?{atmosphereFramePairedTiming:true}:{}),
      ...(cameraSolar?{cameraSolarMetadata:true}:{}),
      ...(primarySkyViewState?{primarySkyViewState:true}:{}),
      ...(cameraSolarDemand?{cameraSolarPrimaryDemand:true}:{}),
      ...(cameraSolarCost?{cameraSolarCostPolicy:'grazing-v3'}:{}),
      ...(skyZero?{skyCameraZeroAdmission:true}:{}),
      ...(skyZeroLong?{skyCameraZeroLongFramePair:true}:{}),
      ...(reuseQuadrature?{atmosphereQuadratureReuse:true}:{}),
      ...(pointPairElision?{pointPairParentElision:!terrainFirstSun&&!finiteAnglesRhi&&!parentLocalTrace,...(parentLocalTrace?{parentLocalTrace:true}:{}),...(parentGridCache?{parentGridCache:true}:{})}:{}),
      ...(pointStatsMemo?{pointStatisticsMemo:true,atmosphereOnly:true,atmosphereBudget:false}:{}),
      ...(finiteAnglesRhi?{finiteAnglesRhi:true}:{}),
      ...(terrainFirstSun?{terrainFirstSun:true}:{}),
      ...(pointPairAtmosphereOnly?{pointPairAtmosphereOnly:true}:{}),
      ...(pairClocks?{pairClockObservation:true}:{}),
      ...(clockStates?{clockStateSelection:'failed-controls-v1'}:{}),
      ...(longFramePair?{cameraSolarLongFramePair:true}:{}),
      ...(scratchPoison?{scratchPoison:true}:{}),
      ...(cameraPaired?{cameraPaired:true}:{}),
      ...(traceCounters?{traceCounters:true}:{}),
      ...(primaryParent?{primaryParent:true}:{}),...(primaryPaired?{primaryPaired:true}:{}),...(primaryTail?{primaryTail:true}:{}),...(primaryTailReference?{primaryTailReference:true}:{}),
      ...(primaryTailTimings?{primaryTailTimings:true}:{}),
      scope:solarHistoryObservedView?'CPU-F32 observed camera/light replay with authored geometry; not original browser state or ordinary FPS'
        :'Authored pad preset, not captured browser settings; steady idle, no smoke; display1024x640/render512x320'});
    await progress({stage:'construct',errors});
    let aerialCapture=aerialRgbCompare?createAerialRgbRhiCapture({window:host.window,save}):null;
    const rhiOptions={...fixture.metadata.params,reliefSourceCapability:cameraResidency&&!sourceMigration?'point-pair-v3-v4':'single-point-v3',reliefSourcePolicy:'adaptive',
        ...(conformingDepth?{primaryHitDiagnostics:true}:{}),
        primarySkyViewState,
        ...(atmosphereBudget||(profileCapture&&!profileCanonicalGround)?{atmosphereQueryBudget:1e-4}:{}),
        ...(cameraSolar?{cameraSolarMetadata:true}:{}),
        ...(singlePreview?{progressiveCore:true,reliefSourceCapability:'single-point-v3'}:{}),
        ...(pairBootstrap?{progressiveCore:true,reliefSourcePolicy:'point-pair'}:{}),
        localShadowQueries,
        ...(emitterDemand?{localEmitterDemand:true}:{}),
        ...(specularLocalShadowQueries?{specularLocalShadowQueries:true}:{}),
        ...(specularShadowBatch?{specularShadowBatch:true}:{}),
        primaryParentDirectionalBounds:primaryParent,
        primaryTransmission:false,primaryWater:false,dryWaterSource:solarHistoryNormalClock||seededPrimary||exactTerrainRhi,orbitalGeometry:false,cloudTransport:false,layeredDof:false,
        primaryPlanetRayPlaneDepth:terrainRayPlane,
        groundTextureURL:'assets/earth_bmng_august_16384.jpg',nightTextureURL:'assets/earth_black_marble_8192.jpg',
        initialSpecular:true,initialGlossy:false,initialIndirect:false,
        async onStage(label,work){stages.push({label,ms:performance.now()});await progress({stage:label,stages,errors,diagnostics});assert.equal(diagnostics.length,0,'Do not profile fallback textures');return work?.();}};
    let primaryFailure=null,terrainLayer=null;
    try{
      const creationStart=performance.now();
      rhi=await host.create(canvas,{...rhiOptions,...(specularRetainedPair?{specularLocalShadowQueries:false,specularShadowBatch:false}:{})});
      if(pairV3FastPathRhi)assert.ok(pairV3FastPathHook?.snapshot().changedSources>0,
        'Source injection must be captured before initial RHI preparation');
      if(specularRetainedPair)retainedOwners.push({name:'reference',rhi,layer:null});
      rhi.uploadGlobalRelief(sourceMigration||pairBootstrap||singlePreview?actorFixture.scene.relief:fixture.scene.relief);rhi.resize(displayWidth,displayHeight,renderWidth,renderHeight);
      if(sourceMigration||pairBootstrap||singlePreview){
        await save('actor-relief.bin',Buffer.from(actorFixture.scene.relief.buffer,actorFixture.scene.relief.byteOffset,actorFixture.scene.relief.byteLength));
        input.packet.globalReliefPointFrame=actorFixture.scene.payload.relief.pointFrames({bodyCenter:actorFixture.scene.metadata.bodyCenter,renderOrigin:actorFixture.scene.metadata.origin});
        await save('actor-point-frame.json',Array.from(input.packet.globalReliefPointFrame));
      }
      const completePreparation=async()=>{
        await rhi.ensureReflectionPasses({skipGlossy:true,skipIndirect:true,skipSpecular:false});
        if(atmosphereMapRhi&&!mappedAtmosphereOwner){
          mappedAtmosphereOwner=await rhi.createAtmosphereShadowMapPass();
          await save('mapped-atmosphere.json',{enabled:true,mapCoverage:false,scope:'Actual framegraph with disabled map/fallback only; no caster or speed acceptance'});
        }
        if(solarHistoryRhi&&!solarAblation&&!solarHistoryOwner){
          solarHistoryOwner=await rhi.createAtmosphereSolarHistoryPass({width:renderWidth,height:renderHeight,projectUniforms:solarHistoryNormalClock,
            ...(solarHistoryManaged?{trackSceneContent:true,manageSubmission:true}:{})});
          await save('solar-history-contract.json',{enabled:true,qaOnly:true,frozenStochasticTick:solarHistoryNormalClock?null:0,
            normalClock:solarHistoryNormalClock,uniformProjection:solarHistoryOwner.uniformProjection,
            target:{width:renderWidth,height:renderHeight,displayWidth,displayHeight},observedView:solarHistoryObservedView,
            sceneIdentity:solarHistoryRaster?'Authored stationary canonical ray scene with actual late raster Rocket'
              :solarHistoryManaged?'Authored stationary canonical ray scene only; raster Rocket explicitly excluded'
              :'Authored stationary Rocket fixture, unchanged mesh/world/frame packet; includeRigid participates',
            ...(solarHistoryManaged?{managedSubmission:true,trackSceneContent:true,excludedRasterRocket:!solarHistoryRaster}:{}),
            scope:solarHistoryNormalClock?'Actual framegraph with advancing clock/tick, stationary QA geometry; no automatic production scene identity or moving FPS acceptance'
              :'Actual framegraph, frozen QA only; no automatic production scene identity or moving FPS acceptance'});
        }
        if(traceCounters){await Promise.all(shaderWrites);assert.equal(instrumentedModules.length,1,'One actual trace module');await save('trace-counter-modules.json',instrumentedModules);}
        await save('prepared-status.json',{core:rhi.getCoreCompilationStatus(),reflection:rhi.getReflectionCompilationStatus(),gpuTiming:rhi.getFrameGpuTimingStatus(),
          ...(specularRetainedPair?{retainedOwner:'reference',specularLocalShadowQueries:false,specularShadowBatch:false}:{}),
          ...(cameraResidency?{reliefSource:rhi.getReliefSourceStatus()}: {})});
        const status=rhi.getReflectionCompilationStatus();
        if(emitterDemand){assert.equal(status.baseError,null);assert.equal(status.localEmitters.state,'ready');}
        else assert.equal(status.base,'ready','Do not time a reflection preview');
      };
      if(!pairBootstrap&&!singlePreview)await completePreparation();
      if(aerialCapture||aerialRgbCost||aerialEligibility||aerialReuseDiagnostic)await rhi.prepareAerialField();
      if(aerialReuseDiagnostic){assert.ok(lookupDiagnosticCode);await save('aerial-diagnostic-resolve.wgsl',lookupDiagnosticCode);}
      if(budgetQa)await budgetQa.prepare(device,host);
      if(solarQa)await solarQa.prepare(device);
      if(primarySkyQa)await primarySkyQa.prepare(device);
      if(zeroQa)await zeroQa.prepare(device);
      const meshPath=input.mission.render.mesh,meshBytes=await readFile(join(root,meshPath));
      await save('mesh-input.json',{path:meshPath,bytes:meshBytes.length,sha256:sha(meshBytes)});
      const mesh=await rhi.uploadRigidMesh(JSON.parse(meshBytes).meshes[0],{colorURL:input.mission.render.texture,flipY:true});
      await init({module_or_path:await readFile(new URL('../assets/physics/rocket-flight/rocket-flight_bg.wasm',import.meta.url))});
      const m=input.mission,xyz=a=>({x:a[0],y:a[1],z:a[2]});
      runtime=createRocketFlightRuntime({RocketFlight,body:m.body,state:m.state,components:m.components,aerodynamics:m.aerodynamics,
        orientation:{right:xyz(m.right),forward:xyz(m.forward),up:xyz(m.up)}});
      const makeLayer=mesh=>createRocketRigidLayer({mesh,bodyCenter:fixture.scene.body.center,bodyRadius:fixture.scene.body.radius,getFlight:()=>runtime.snapshot(),
        makeViewProjection(view,fov,aspect){const result=new Float32Array(16);host.window.EngineCharacterMath.mat4ViewProjRayMatch(result,view.camRight,view.camUp,view.camForward,fov,aspect,1,.1,1e7);return result;}});
      layer=makeLayer(mesh);
      if(terrainPrimary){
        const adaptive=adaptivePrepared;
        const patch=adaptive?.patch??fixture.scene.terrainPatch;
        if(adaptive)await save('adaptive-terrain.json',adaptive.metadata);
        terrainLayer=await createTerrainPrimaryLayer({rhi,patch,
          uvs:adaptive?.uvs??createPlanetImageryUvs({patch,world:fixture.scene.world,body:fixture.scene.body}),
          colorURL:rhiOptions.groundTextureURL,repeatTexture:true,
          material:{roughness:.82,reflectivity:0,emission:0},
          makeViewProjection(view,fov,aspect){return host.window.EngineCharacterMath.mat4ViewProjRayMatch(
            new Float32Array(16),view.camRight,view.camUp,view.camForward,fov,aspect,1,.1,1e7);}});
        await save('terrain-primary.json',{vertices:patch.mesh.positions.length/3,triangles:patch.mesh.indices.length/3,
          anchor:patch.anchor,frame:patch.frame,colorURL:rhiOptions.groundTextureURL,scalarRetained:!terrainAuthority,
          secondaryScalarRetained:true});
      }
      if(parentGridCache){
        const field=Buffer.from(fixture.scene.relief.buffer,fixture.scene.relief.byteOffset,fixture.scene.relief.byteLength);
        const cache=createParentCacheTextures(device,field,{own:texture=>{parentCacheTextures.push(texture);return texture;}});
        const layout=device.createBindGroupLayout({entries:[0,1].map(binding=>({binding,visibility:GPUShaderStage.COMPUTE,
          texture:{sampleType:'unfilterable-float',viewDimension:'2d',multisampled:false}}))});
        const group=device.createBindGroup({layout,entries:cache.textures.map((texture,binding)=>({binding,resource:texture.createView()}))});
        parentCacheBinding=Object.freeze({index:2,layout,group});
        await save('parent-cache-metadata.json',cache.metadata);
      }
      if(pointQa)await pointQa.prepare(device);
      if(specularRetainedPair)retainedOwners[0].layer=layer;
      let submittedFrames=0;
      const awaitSamples=async()=>{
        const deadline=performance.now()+2000;
        while(samples.length<submittedFrames&&performance.now()<deadline)await new Promise(resolve=>setTimeout(resolve,1));
        assert.equal(samples.length,submittedFrames,'Every submitted frame must retain its timing sample');
      };
      const draw=async(includeRigid,record=false)=>{
        const frame={...input.frame},snapshot=layer.captureFrame(),terrainSnapshot=terrainLayer?.captureFrame(),before={...counts},t=performance.now();
        if(solarHistoryManaged&&!solarHistoryRaster){includeRigid=false;frame.rasterRigidPending=false;}
        if(solarHistoryManaged)assert.equal(terrainSnapshot,undefined,'Managed test admits canonical ray primary only');
        if(solarHistoryNormalClock)frame.time=(fixture.metadata.observedView?.time??0)+submittedFrames/60;
        let submittedAt,mappedEncoder=null,mappedCompletion=null;
        const mappedEncode=mappedAtmosphereOwner?.encode;
        let solarEncoder=null,solarValidationOpen=false;
        const solarEncode=solarHistoryOwner?.encode;
        if(solarHistoryOwner&&solarHistoryActive){
          if(!solarHistoryManaged){device.pushErrorScope('validation');solarValidationOpen=true;}
          solarHistoryOwner.encode=(encoder,options)=>{
            if(solarHistoryMutation)solarFrameFingerprint=Buffer.from(options.fingerprint);
            solarEncoder=encoder;const token=solarEncode(encoder,options);solarHistoryTokens.push(token);return token;
          };
        }
        if(mappedAtmosphereOwner){mappedAtmosphereOwner.beginFrame();mappedAtmosphereOwner.encode=(encoder,options)=>{
          mappedEncoder=encoder;return mappedEncode(encoder,options);};}
        if(emitterReference)emitterReference.beginFrame();emitterHdr?.beginFrame();
        if(seedEnabled){seedOwner.beginFrame();seedFrameOpen=true;}
        let exactScope=false,exactEncoder=null;
        try{
          if(exactTerrainMode==='warm'){exactTerrainQa.beginWarmFrame();device.pushErrorScope('validation');exactScope=true;}
          const effective=rhi.beginFrame(frame,input.packet)??frame;rhi.setScene(input.packet);
          rhi.drawView(input.view,{...(terrainSnapshot?{primarySurfaces:terrainSnapshot.createForView(input.view,effective)}:{}),
            ...(exactTerrainMode!=='off'?{encodeSeededPrimary(inputs){
              if(exactTerrainMode==='warm'){exactEncoder=inputs.encoder;return exactTerrainQa.encodeWarmPrimary(inputs);}
              const pass=inputs.encoder.beginComputePass({label:'exact-terrain-extended-reference'});
              try{pass.setPipeline(exactReference);pass.setBindGroup(0,inputs.sceneBindGroup);pass.setBindGroup(1,inputs.primaryBindGroup);
                pass.dispatchWorkgroups(Math.ceil(inputs.viewport.width/8),Math.ceil(inputs.viewport.height/8),1);}finally{pass.end();}
              return true;
            }}:{}),
            ...(seedEnabled?{encodeSeededPrimary(inputs){
              for(const at of [4,5,6,7,56,57,58,59,60,61,62,72,73,74,76,77,78,80,81,82,89])
                assert.equal(inputs.uniforms[at],seedViewWords[at],'Frozen seeded view/source frame drift');
              if(conformingTerrain)for(const at of [10,107])
                assert.equal(inputs.uniforms[at],seedViewWords[at],'Frozen conforming pinhole/centered view drift');
              seedEncoder=inputs.encoder;
              return encodeCapturedSeedPrimary(seedOwner,inputs,target=>{
                seedSurface.beginFrame();seedSurfaceEncoder=target.encoder;
                seedSurface.encodeRaster(target.encoder,0,{frame:seedWords,viewport:target.viewport,clearDepth:false,
                  hitView:target.hit,albedoView:target.albedo,materialView:target.material,depthView:target.depth,
                  sceneHitView:seedBlankDepth.createView(),primaryMaterial:{roughness:.82,reflectivity:0,emission:0}});
              },1);
            }}:{}),
            ...(solarHistoryOwner&&solarHistoryActive?{atmosphereSolarHistory:{owner:solarHistoryOwner,
              fingerprint:new Uint8Array([1,Number(includeRigid)])}}:{}),
            ...(mappedAtmosphereOwner?{atmosphereShadowMap:{owner:mappedAtmosphereOwner}}:{})});
          if(includeRigid)rhi.drawRigidSurfaces(snapshot.createForView(input.view,effective),{x:0,y:0,width:renderWidth,height:renderHeight},input.view);
          rhi.finishView();rhi.endFrame();submittedAt=performance.now();submittedFrames++;
          if(exactTerrainMode==='warm'){const validation=device.popErrorScope();exactScope=false;
            mappedCompletion=exactTerrainQa.afterWarmSubmit(validation);}
          if(seedEnabled){assert.ok(seedEncoder&&seedSurfaceEncoder,'Real framegraph must consume seed surface');
            seedOwner.afterSubmit(seedEncoder);seedSurface.afterSubmit(seedSurfaceEncoder);seedFrameOpen=false;seedEncoder=null;seedSurfaceEncoder=null;}
          if(mappedAtmosphereOwner){assert.ok(mappedEncoder,'Mapped atmosphere must replace a real framegraph pass');mappedCompletion=mappedAtmosphereOwner.afterSubmit(mappedEncoder);mappedEncoder=null;}
          if(solarHistoryOwner&&solarHistoryActive&&!solarHistoryManaged){
            assert.ok(solarEncoder,'Solar history must replace a real framegraph pass');
            const validation=device.popErrorScope().then(error=>{if(error)throw error;});solarValidationOpen=false;
            mappedCompletion=solarHistoryOwner.afterSubmit(solarEncoder,validation);solarEncoder=null;
          }
          snapshot.commit();terrainSnapshot?.commit();
        }catch(e){
          const cleanupErrors=[];
          let exactValidation=Promise.resolve(null);
          if(exactScope)try{exactValidation=device.popErrorScope();exactScope=false;}catch(error){cleanupErrors.push(error);}
          if(exactTerrainMode==='warm'&&exactTerrainQa.status().warmState)try{
            if(exactEncoder&&exactSubmitObserver.wasSubmitted(exactEncoder)){
              if(exactTerrainQa.status().warmState==='encoded')await exactTerrainQa.afterWarmSubmit(exactValidation);
              else await mappedCompletion;
            }else await exactTerrainQa.discardWarm();
          }catch(error){cleanupErrors.push(error);}
          try{await exactValidation;}catch(error){cleanupErrors.push(error);}
          try{await save('frame-failure.json',{message:e.message,stack:e.stack});}catch(error){cleanupErrors.push(error);}
          for(const close of [()=>snapshot.discard(),()=>terrainSnapshot?.discard(),()=>rhi.abortFrame?.(),()=>mappedEncoder&&mappedAtmosphereOwner?.discard(mappedEncoder),
            ()=>seedSurfaceEncoder&&seedSurface?.discard(seedSurfaceEncoder),()=>seedFrameOpen&&seedOwner?.discard(seedEncoder),
            ()=>!solarHistoryManaged&&solarEncoder&&solarHistoryOwner?.discard(solarEncoder),()=>solarValidationOpen&&device.popErrorScope()])
            try{close();}catch(error){cleanupErrors.push(error);}
          throw cleanupErrors.length?new AggregateError([e,...cleanupErrors],'Frame failure and cleanup errors'):e;
        }
        finally{if(mappedAtmosphereOwner)mappedAtmosphereOwner.encode=mappedEncode;
          if(solarHistoryOwner)solarHistoryOwner.encode=solarEncode;emitterReference?.endFrame();}
        const submitMs=performance.now()-t;
        let completion=null;
        if(completionPhases){
          let heartbeat=null;
          completion=await measureFrameCompletion({start:t,submitMs,clock:()=>performance.now(),
            waitMapped:()=>mappedCompletion,waitQueue:async()=>{
              if(queueHeartbeat)heartbeat=await observeQueueHeartbeat({wait:()=>rhi.waitForGpu()});
              else await rhi.waitForGpu();
            },yieldTurn:()=>tick(),
            afterSubmit:()=>budgetQa?.afterSubmit()});
          if(heartbeat)completion.queueHeartbeat=heartbeat;
        }else{
          await mappedCompletion;await rhi.waitForGpu();await tick();
          if(budgetQa)await budgetQa.afterSubmit();
        }
        if(record){cpu.push({...completion,submitMs,fencedMs:performance.now()-t});counters.push(Object.fromEntries(Object.entries(counts).map(([k,v])=>[k,v-before[k]])));}
        if(primaryTailTimings)tailTimingSamples.push({frame:submittedFrames,...await tailHook.readTimings()});
        return {submittedAt,completedAt:performance.now()};
      };
      if(profileCapture){
        const [x,y,z]=input.mission.forward;
        const view=rocketViewSweep(input.view,{x,y,z}).find(c=>c.name===(profileCanonicalGround?'ground':'horizon'));
        const sun=rocketSunElevationSweep(input).find(c=>c.elevation===0);
        assert.ok(view&&sun,'Canonical Sun0/horizon state required');
        Object.assign(input.view,view.view);input.frame.sunDir=sun.sunDir;
        profilePhase='warm';
        for(let i=0;i<8;i++)await draw(true);
        await awaitSamples();await rawDevice.queue.onSubmittedWorkDone();
        const readiness={core:rhi.getCoreCompilationStatus(),reflections:rhi.getReflectionCompilationStatus(),relief:rhi.getReliefSourceStatus()};
        assert.equal(readiness.core.state,'ready');assert.equal(readiness.core.error,null);
        assert.equal(readiness.reflections.base,'ready');assert.equal(readiness.reflections.baseError,null);
        assert.equal(fixture.scene.relief[0],4);assert.equal(readiness.relief.current,'point-pair-v3-v4');
        assert.equal(readiness.relief.error,null);
        // An initially selected bank has no upgrade request; retain that actual
        // status instead of inventing a source publication for this capture.
        if(readiness.relief.requested===null)assert.ok(['unrequested','ready'].includes(readiness.relief.state));
        else{assert.equal(readiness.relief.state,'ready');assert.equal(readiness.relief.current,readiness.relief.requested);}
        assert.deepEqual(errors,[]);assert.deepEqual(diagnostics,[]);
        assert.ok(profileSubmitCount<100,'Profile readiness must precede submit100');
        const token=randomBytes(32).toString('hex'),releaseFile=join(out,'profile-release.json');
        const ready={pid:process.pid,token,releaseFile,profileCapture:true,profilePasses:true,
          profilePassRole:'workload',profilePassScope:'pass identity only; not candidate/reference attribution',
          state:profileCanonicalGround?'sun-0-ground':'sun-0-horizon',warmFrames:8,atmosphereQueryBudget:profileCanonicalGround?null:1e-4,queueSubmitCount:profileSubmitCount,
          profilePhase,requiredSteadyPassLabel:'RocketCapture/steady/pro-atmosphere',
          queueSubmitCountScope:'JS queue.submit attempts only; native implicit submits are not counted or phase proof',
          view:structuredClone(input.view),frame:structuredClone(input.frame),readiness,
          scope:profileCanonicalGround
            ?'Frozen canonical Rocket Sun0/ground CPU inputs, no atmosphere budget or candidate transform. Profiling attribution only; not GPU input readback, FPS or performance acceptance.'
            :'Frozen ordinary Rocket Sun0/horizon CPU inputs, delivered budget, no experimental transform. Profiling attribution only; not GPU input readback, FPS or performance acceptance.'};
        await save('profile-ready.json',ready);
        await waitRocketProfileRelease(releaseFile,process.pid,token);
        profilePhase='steady';
        const measured=await drawRocketProfileFrames(draw);
        await awaitSamples();assert.deepEqual(errors,[]);assert.deepEqual(diagnostics,[]);
        const report={...ready,...measured,profilePhase,readyQueueSubmitCount:ready.queueSubmitCount,queueSubmitCount:profileSubmitCount,
          passed:true,diagnosticOnly:true,performanceAccepted:false,errors,diagnostics,
          limits:{gateMs:60000,submitWindowMs:45000,maxFrames:300},
          scope:'Nsight pass attribution workload; no new frame starts after45s/300frames, final in-flight frame is fenced. Not image or performance qualification.'};
        await save('profile-capture.json',report);await save('report.json',report);
        return;
      }
      const capture=async name=>{
        if(primaryTail){const header=await tailHook.readHeader();await save('tail-'+name+'.json',{header,stats:{...tailHook.stats}});
          assert.equal(header.overflow,0);assert.equal(header.pending,0);assert.equal(header.invalid,0);}
        const bytesPerRow=Math.ceil(canvas.width*4/256)*256,read=device.createBuffer({size:bytesPerRow*canvas.height,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
        try{const encoder=device.createCommandEncoder();encoder.copyTextureToBuffer({texture:canvasTexture},{buffer:read,bytesPerRow},[canvas.width,canvas.height]);device.queue.submit([encoder.finish()]);await read.mapAsync(GPUMapMode.READ);
          const b=Buffer.from(read.getMappedRange()),image=Buffer.alloc(canvas.width*canvas.height*4);
          for(let row=0;row<canvas.height;row++)b.copy(image,row*canvas.width*4,row*bytesPerRow,row*bytesPerRow+canvas.width*4);
          read.unmap();await save(name+'.rgba',image);
          await save(name+'.png',PNG.sync.write({width:canvas.width,height:canvas.height,data:image}));images.push({name,sha256:sha(image)});return image;
        }finally{read.destroy();}
      };
      if(primarySkyPair){
        const originalView=structuredClone(input.view),originalSun={...input.frame.sunDir};
        const xyz=a=>({x:a[0],y:a[1],z:a[2]});
        const norm=a=>{const n=Math.hypot(...a);return a.map(v=>v/n);};
        const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
        const worldUp=fixture.scene.metadata.up,north=fixture.scene.metadata.north;
        const forward=norm(worldUp.map((v,i)=>v+north[i]*.3)),right=norm(cross(worldUp,forward));
        const skyView={...originalView,camForward:xyz(forward),camRight:xyz(right),camUp:xyz(norm(cross(forward,right)))};
        const states=[{name:'ground',view:originalView,sun:originalSun},
          {name:'sky',view:skyView,sun:originalSun},
          {name:'sky-opposite-sun',view:skyView,sun:Object.fromEntries(Object.entries(originalSun).map(([k,v])=>[k,-v]))}];
        const order=['canonical','candidate','candidate','canonical','canonical','candidate'],cohorts=[];
        try{
          for(const state of states){
            Object.assign(input.view,state.view);input.frame.sunDir=state.sun;
            await save('sky-pair-state-'+state.name+'.json',state);
            for(const[index,role]of order.entries()){
              primarySkyQa.select(role);
              for(let i=0;i<8;i++)await draw(true);await awaitSamples();
              const start=samples.length,cpuStart=cpu.length,counterStart=counters.length;
              for(let i=0;i<32;i++)await draw(true,true);await awaitSamples();
              await capture('sky-pair-'+state.name+'-'+index+'-'+role);
              cohorts.push({state:state.name,index,role,gpu:samples.slice(start),cpu:cpu.slice(cpuStart),
                counters:counters.slice(counterStart),image:images.at(-1)});
              await save('sky-pair-cohort-'+state.name+'-'+index+'.json',cohorts.at(-1));
              await progress({stage:'primary-sky-pair',state:state.name,index,role,errors,diagnostics});
            }
          }
          await save('sky-pair-receipt.json',await primarySkyQa.receipt());
          const summaries=states.map(state=>{
            const rows=cohorts.filter(x=>x.state===state.name);
            const timing=role=>summarizeMs(rows.filter(x=>x.role===role).flatMap(x=>x.gpu.map(s=>s.gpuFrameMs)));
            const canonical=timing('canonical'),candidate=timing('candidate');
            const imagesExact=rows.every(x=>x.image.sha256===rows[0].image.sha256);
            const noRecurringGpuAllocations=rows.every(x=>x.counters.every(c=>c.buffers===0&&c.textures===0&&c.writeTextureCalls===0));
            return{state:state.name,canonical,candidate,imagesExact,noRecurringGpuAllocations,
              costAccepted:candidate.medianMs<=canonical.medianMs*1.05&&candidate.p95Ms<=canonical.p95Ms*1.05};
          });
          const imagesExact=summaries.every(s=>s.imagesExact);
          await save('report.json',{passed:imagesExact&&errors.length===0&&diagnostics.length===0,
            primarySkyViewState:true,primarySkyPair:true,order,cohorts,summaries,
            performanceAccepted:summaries.every(s=>s.imagesExact&&s.noRecurringGpuAllocations&&s.costAccepted),
            errors,diagnostics,warmFramesPerCohort:8,measuredFramesPerCohort:32,ordinaryAccepted:false,
            scope:'Same-device actual-RHI original DirectPrepare versus opted-in sky owner, producer omitted only for original. Full-frame bookends; canonical producer per-pass timestamps invalid. Frozen matched views, not browser FPS/startup/native acceptance.'});
          for(const state of states){const rows=cohorts.filter(x=>x.state===state.name);
            assert.ok(rows.every(x=>x.image.sha256===rows[0].image.sha256),'Matched sky owner final images must agree');}
          assert.deepEqual(errors,[]);assert.deepEqual(diagnostics,[]);
        }finally{primarySkyQa.select('candidate');Object.assign(input.view,originalView);input.frame.sunDir=originalSun;}
        return;
      }
      if(exactTerrainRhi){
        await draw(true);await awaitSamples();
        const actual=seedCapture.snapshot(),encoded=rhi.getEncodedViewUniforms();assert.equal(encoded.words.length,124);
        const words=new Float32Array(Uint32Array.from(encoded.words).buffer);assert.equal(words[10],0);assert.equal(words[107],0);
        const {createExactTerrainCacheRhiQa}=await import('./helpers/exact-terrain-cache-rhi-qa.mjs');
        const sourceIdentity={},shaderBankIdentity={},viewSlotIdentity={},sourceKey=Uint8Array.from(Buffer.from(sha(Buffer.from(fixture.scene.relief.buffer,fixture.scene.relief.byteOffset,fixture.scene.relief.byteLength))));
        exactTerrainQa=createExactTerrainCacheRhiQa({device,packet:Float32Array.from(fixture.scene.relief),
          sourceFrames:Float32Array.from(input.packet.globalReliefPointFrame),sourceKey,rayKey:Uint8Array.from(Buffer.from(sha(actual.source))),
          samplePhase:new Uint8Array([0]),sourceIdentity,sourceGeneration:1,shaderBankIdentity,viewSlotIdentity,width:renderWidth,height:renderHeight,save,
          sourceLeaseProvider(request){const field=request.kind==='cold'?request.fieldBuffer:exactSceneFields.get(request.sceneBindGroup);
            assert.ok(field,'Actual scene field binding required');
            return {source:request.source,sourceGeneration:request.sourceGeneration,shaderBank:request.shaderBank,sourceKey:request.sourceKey,
              sourceFrames:request.sourceFrames,field,release(){}};
          }});
        await save('exact-terrain-original.wgsl',actual.source);const prepareStart=performance.now();
        await exactTerrainQa.prepare({source:actual.source,selector:host.window.EngineWgslModuleSelector,
          resourceContracts:host.window.EngineWebGPUProPipelines.getProResourceContracts(),
          sceneBindGroupLayout:actual.sceneBindGroupLayout,primaryBindGroupLayout:actual.primaryBindGroupLayout,
          onSource:async({label,code})=>save(label+'.wgsl',code)});
        const prepareWallMs=performance.now()-prepareStart;
        const coldStart=performance.now(),viewport={x:0,y:0,width:renderWidth,height:renderHeight};
        const cold=await exactTerrainQa.coldFill({uniforms:words,viewport,maxAdvances:4}),coldWallMs=performance.now()-coldStart;
        const range=host.window.EngineWgslModuleSelector.functionRange(actual.source,'intersectGlobalReliefDistance');
        const replaced=range.text.replace(/^  let stepLimit = [^;\n]+;$/m,'  let stepLimit = 32768;');
        assert.notEqual(replaced,range.text,'Private extended-reference bound anchor');
        const referenceSource=(actual.source.slice(0,range.start)+replaced+actual.source.slice(range.end))
          .replace('fn traceMain(','fn exactTerrainReferenceMain(');
        await save('exact-terrain-reference.wgsl',referenceSource);
        device.pushErrorScope('validation');
        try{const module=device.createShaderModule({label:'exact-terrain-reference',code:referenceSource});
          const info=await module.getCompilationInfo();assert.ok(!info.messages.some(m=>m.type==='error'));
          exactReference=await device.createComputePipelineAsync({label:'exact-terrain-reference',
            layout:device.createPipelineLayout({bindGroupLayouts:[actual.sceneBindGroupLayout,actual.primaryBindGroupLayout]}),compute:{module,entryPoint:'exactTerrainReferenceMain'}});
        }finally{assert.equal(await device.popErrorScope(),null);}
        assert.equal(seedCapture.snapshot().source,actual.source,'Private reference must not poison original trace observation');
        const sequence=[false,true,true,false,false,true],cohorts=[];
        for(const [index,enabled]of sequence.entries()){
          exactTerrainMode=enabled?'warm':'reference';for(let i=0;i<8;i++)await draw(true);await awaitSamples();
          const start=samples.length,hostStart=cpu.length,counterStart=counters.length;
          for(let i=0;i<16;i++)await draw(true,true);await awaitSamples();await capture('exact-terrain-cohort-'+index);
          cohorts.push({index,enabled,gpu:samples.slice(start),cpu:cpu.slice(hostStart),counters:counters.slice(counterStart),image:images.at(-1)});
        }
        const originalSun=input.frame.sunDir;let sunPair;
        try{input.frame.sunDir={x:-originalSun.z,y:originalSun.y,z:originalSun.x};
          exactTerrainMode='reference';await draw(true);await awaitSamples();await capture('exact-terrain-sun-reference');const reference=images.at(-1);
          exactTerrainMode='warm';await draw(true);await awaitSamples();await capture('exact-terrain-sun-warm');sunPair={reference,candidate:images.at(-1)};
        }finally{input.frame.sunDir=originalSun;}
        const camera=words.slice();camera[4]+=1;const phase=words.slice();phase[107]=1;
        const probes={camera:exactTerrainQa.probeKey({uniforms:camera,viewport}),phase:exactTerrainQa.probeKey({uniforms:phase,viewport}),
          sourceGeneration:exactTerrainQa.probeKey({uniforms:words,viewport,physical:{sourceGeneration:2}})};
        const imageEquality=cohorts.every(c=>c.image.sha256===cohorts[0].image.sha256)&&sunPair.reference.sha256===sunPair.candidate.sha256;
        await save('report.json',{exactTerrainCache:true,sequence,cohorts,cold,prepareWallMs,coldWallMs,coldTotalWallMs:prepareWallMs+coldWallMs,probes,sunPair,imageEquality,
          cache:exactTerrainQa.status(),errors,diagnostics,target:{width:renderWidth,height:renderHeight,displayWidth,displayHeight},
          performanceAccepted:false,ordinaryAccepted:false,scope:'Full RHI frozen Rocket with bounded extended scalar reference; not an analytic root oracle, moving-camera or platform acceptance.'});
        assert.deepEqual(errors,[]);assert.deepEqual(diagnostics,[]);assert.ok(imageEquality,'Cache and bounded-extended reference images must match');
        assert.notEqual(sunPair.reference.sha256,cohorts[0].image.sha256,'Sun control must change the image');
        assert.ok(Object.values(probes).every(p=>p.accepted===false));return;
      }
      if(seededPrimary){
        await draw(true);await awaitSamples();
        const depthSnapshots=[];
        const capturePrimaryDepth=async role=>{
          primaryDepthCapture.arm(role);
          let snapshot;
          try{snapshot=await rhi.getPrimaryHitSnapshot();}
          catch(error){primaryDepthCapture.abort(error);throw error;}
          const raw=primaryDepthCapture.take(role),files={};
          for(const name of ['hit0','hit1','hit2']){files[name]='primary-'+role+'-'+name+'.bin';await save(files[name],raw[name]);}
          const record={role,serial:snapshot.serial,generation:snapshot.generation,width:raw.width,height:raw.height,
            hit0BytesPerRow:raw.hit0BytesPerRow,hit1BytesPerRow:raw.hit2BytesPerRow,hit2BytesPerRow:raw.hit2BytesPerRow,
            formats:{hit0:'rgba32float',hit1:'rgba16float',hit2:'rgba16float'},files,snapshot};
          depthSnapshots.push(record);await save('primary-'+role+'-layout.json',record);
        };
        if(conformingDepth)await capturePrimaryDepth('canonical');
        const actual=seedCapture.snapshot(),encoded=rhi.getEncodedViewUniforms();
        assert.ok(encoded?.words?.length===124);seedViewWords=new Float32Array(Uint32Array.from(encoded.words).buffer);
        const xyz=p=>[p.x,p.y,p.z],v=input.view;
        for(let k=0;k<3;k++)assert.equal(seedViewWords[4+k],Math.fround(xyz(v.camPos)[k]),'Actual raster camera must match prepared view');
        assert.equal(seedViewWords[10],0,'Seeded QA requires pinhole primary');assert.equal(seedViewWords[107],0,'Seeded QA requires centered samples');
        if(conformingTerrain){
          const actualSourceMask=new Float32Array(124);
          actualSourceMask.set(seedViewWords.slice(4,7),4);actualSourceMask.set(seedViewWords.slice(56,59),56);
          actualSourceMask[59]=seedViewWords[59];actualSourceMask[89]=seedViewWords[89];
          assert.equal(sha(Buffer.from(actualSourceMask.buffer)),conformingSeedIdentity.masked124FrameSHA256,
            'Actual encoded source frame must match archived conforming authority');
          assert.equal(seedViewWords[7],Math.fround(input.frame.fov),'Actual conforming FOV must match archived view');
          for(const [offset,name]of [[72,'camForward'],[76,'camRight'],[80,'camUp']])for(let k=0;k<3;k++)
            assert.equal(seedViewWords[offset+k],Math.fround(xyz(v[name])[k]),'Actual conforming basis must match archived view');
          await save('conforming-encoded-source-mask.bin',Buffer.from(actualSourceMask.buffer));
        }
        seedWords=await rasterFrame({tile:seedTile,input:seedViewWords.slice(4,7),metadata:{view:{right:xyz(v.camRight),up:xyz(v.camUp),forward:xyz(v.camForward),
          fov:input.frame.fov,width:renderWidth,height:renderHeight}}});
        seedSurface=await createRebasedStaticSurface(device,{geometry:{meshes:[{...seedTile.mesh,materialIndex:0}],...seedTile.frame,queryOrigin:seedTile.frame.anchor},
          materials:[{colorView:actual.groundTextureView,sampler:actual.groundSampler}],triangleSource:RAY_ALIGNED_TRIANGLE_CANDIDATE,
          planetMaterial:true,rayPlaneDepth:true,maxRays:1,maxBatches:1});
        seedBlankDepth=device.createTexture({size:[renderWidth,renderHeight],format:'rgba32float',usage:GPUTextureUsage.TEXTURE_BINDING});
        seedOwner=await createRasterSeedPrimaryPass({device,source:actual.source,selector:host.window.EngineWgslModuleSelector,
          sceneBindGroupLayout:actual.sceneBindGroupLayout,primaryBindGroupLayout:actual.primaryBindGroupLayout,targetWidth:renderWidth,targetHeight:renderHeight});
        await save('seeded-actual-primary.wgsl',actual.source);await save('seeded-view-uniforms.bin',Buffer.from(seedViewWords.buffer));await save('seeded-raster-frame.bin',Buffer.from(seedWords.buffer));
        if(conformingDepth){
          seedEnabled=true;await draw(true);await awaitSamples();await capturePrimaryDepth('candidate');
          assert.ok(depthSnapshots[1].serial>depthSnapshots[0].serial,'Primary serial must advance');
          assert.equal(depthSnapshots[1].generation,depthSnapshots[0].generation,'Primary generation must remain stable');
          const seedTextures=[];
          for(const {raw,...layout}of await seedTextureCapture.capture()){
            const file='seed-'+layout.name+'.bin';await save(file,raw);seedTextures.push({...layout,file,bytes:raw.length,
              serial:depthSnapshots[1].serial,generation:depthSnapshots[1].generation});
          }
          await save('seed-texture-layout.json',seedTextures);
          assert.deepEqual(errors,[]);assert.deepEqual(diagnostics,[]);
          await save('report.json',{conformingTerrain:true,conformingTerrainDepth:true,conformingSeedIdentity,
            primary:depthSnapshots,seedTextures,errors,diagnostics,assets:assetInputs,
            target:{width:renderWidth,height:renderHeight,displayWidth,displayHeight},preparation:seedTile.metadata,
            performanceAccepted:false,ordinaryAccepted:false,coverageAccepted:false,qualityAccepted:false,
            scope:'Two full-RHI draws, canonical then seeded candidate. Raw depth/normal/flags and borrowed seed texture readback only; no coverage, FPS, continuous or physical-miss acceptance.'});
          return;
        }
        const sequence=[false,true,true,false,false,true],cohorts=[];
        for(const[index,enabled]of sequence.entries()){
          seedEnabled=enabled;for(let i=0;i<8;i++)await draw(true);await awaitSamples();
          const start=samples.length,cpuStart=cpu.length,counterStart=counters.length;
          for(let i=0;i<16;i++)await draw(true,true);await awaitSamples();await capture('seeded-cohort-'+index);
          cohorts.push({index,enabled,gpu:samples.slice(start),cpu:cpu.slice(cpuStart),counters:counters.slice(counterStart),image:images.at(-1)});
        }
        assert.deepEqual(errors,[]);assert.deepEqual(diagnostics,[]);
        await save('report.json',{seededTerrain:true,sequence,cohorts,errors,diagnostics,assets:assetInputs,
          ...(conformingTerrain?{conformingTerrain:true,conformingSeedIdentity}:{}),
          target:{width:renderWidth,height:renderHeight,displayWidth,displayHeight},preparation:seedTile.metadata,
          performanceAccepted:false,ordinaryAccepted:false,
          scope:'Same-owner ABBAAB full RHI Rocket with real imagery and canonical atmosphere/secondary queries. Frozen view, not browser RAF or continuous terrain/physics acceptance.'});
        return;
      }
      const captureAtmosphereFramePair=async name=>{
        if(!atmosphereFramePair)return;
        const order=['canonical','candidate','candidate','canonical','canonical','candidate'],cohorts=[];
        const warmFramesPerCohort=longFramePair||inclusiveFramePair?8:1,measuredFramesPerCohort=longFramePair||inclusiveFramePair?32:3;
        const pair=pointQa??solarQa??zeroQa??budgetQa;
        try{
          for(const [index,role]of order.entries()){
            pair.selectFrameVariant(role);await awaitSamples();
            const start=samples.length,cpuStart=cpu.length,counterStart=counters.length;
            let clockObservation;
            try{if(pairClocks)clockObservation=await captureObservedFrames({count:warmFramesPerCohort+measuredFramesPerCohort,
              draw:()=>draw(true,true),observe:true});
              else for(let i=0;i<warmFramesPerCohort+measuredFramesPerCohort;i++)await draw(true,true);}
            catch(error){if(error.cohortObservation)await save('clock-pair-'+name+'-'+index+'-failed.json',error.cohortObservation);throw error;}
            if(clockObservation)await save('clock-pair-'+name+'-'+index+'.json',clockObservation);
            await awaitSamples();await capture('frame-pair-'+name+'-'+index+'-'+role);
            const hdr=pointQa||solarQa||zeroQa?await (pointQa??solarQa??zeroQa).capture('solar-pair-'+name+'-'+index+'-'+role):undefined;
            cohorts.push({index,role,gpu:samples.slice(start),cpu:cpu.slice(cpuStart),counters:counters.slice(counterStart),image:images.at(-1),
              ...(clockObservation?{clockObservationFile:'clock-pair-'+name+'-'+index+'.json'}:{}),
              ...(hdr?{hdr}:{})});
          }
          if(inclusiveFramePair)for(const c of cohorts){
            pair.selectFrameVariant(c.role);await awaitSamples();const qualityStart=samples.length;
            await draw(true,false);await awaitSamples();
            await capture('first-frame-pair-'+name+'-'+c.index+'-'+c.role);c.firstImage=images.at(-1);
            if(zeroQa||pointQa)c.firstHdr=await (pointQa??zeroQa).capture('first-solar-pair-'+name+'-'+c.index+'-'+c.role);
            // Preserve the same four-phase coverage position between replays.
            for(let i=0;i<3;i++)await draw(true,false);
            await awaitSamples();c.firstQualityGpu=samples.slice(qualityStart);
          }
          const canonical=cohorts.find(c=>c.role==='canonical').image.sha256;
          const analyses=[],firstAnalyses=[];
          if(solarQa||zeroQa||pointQa){
            const baseline=await readFile(join(out,cohorts[0].hdr.name+'.hdr.bin'));
            for(const cohort of cohorts)analyses.push({index:cohort.index,role:cohort.role,
              analysis:analyzeHdrPair({width:512,height:320,bytesPerRow:4096,baseline,
                candidate:await readFile(join(out,cohort.hdr.name+'.hdr.bin'))})});
            if(skyZeroLong||pointPairElision||pointStatsMemo){
              const firstBaseline=await readFile(join(out,cohorts[0].firstHdr.name+'.hdr.bin'));
              for(const c of cohorts)firstAnalyses.push({index:c.index,role:c.role,
                analysis:analyzeHdrPair({width:512,height:320,bytesPerRow:4096,baseline:firstBaseline,
                  candidate:await readFile(join(out,c.firstHdr.name+'.hdr.bin'))})});
            }
          }
          await save('frame-pair-'+name+'.json',{schema:inclusiveFramePair?3:longFramePair?2:1,name,order,warmFramesPerCohort,
            ...(pairClocks?{pairClockObservation:true}:{}),
            ...(profilePasses?{profilePasses:true,profilePassRole:'workload',profilePassScope:'pass identity only; not candidate/reference attribution'}:{}),
            ...(longFramePair||inclusiveFramePair?{measuredFramesPerCohort}:{}),
            ...(inclusiveFramePair?{transitionInclusive:true,firstQualityReplay:{framesPerCohort:4,
              scope:'Separate untimed phase-matched first frame after pipeline switch, not cold startup or all-frame image coverage.'}}:{}),cohorts,errors,diagnostics,
            ...(solarQa?{cameraSolarMetadata:true,hdrAnalyses:analyses,...(cameraSolarDemand?{cameraSolarPrimaryDemand:true,
              inactiveCanonicalPassTimestamps:['camera-solar-demand','camera-solar-metadata']}:{})}:{}),
            ...(cameraSolarCost?{cameraSolarCostPolicy:'grazing-v3'}:{}),
            ...(zeroQa?{skyCameraZeroAdmission:true,hdrAnalyses:analyses,...(skyZeroLong?{firstHdrAnalyses:firstAnalyses}:{})}:{}),
            ...(reuseQuadrature?{atmosphereQuadratureReuse:true}:{}),
            ...(pointQa?{pointPairParentElision:!pointStatsMemo&&!terrainFirstSun&&!finiteAnglesRhi&&!parentLocalTrace,...(pointStatsMemo?{pointStatisticsMemo:true,atmosphereOnly:true}:{}),...(parentLocalTrace?{parentLocalTrace:true}:{}),...(parentGridCache?{parentGridCache:true}:{}),...(terrainFirstSun?{terrainFirstSun:true}:{}),...(finiteAnglesRhi?{finiteAnglesRhi:true}:{}),hdrAnalyses:analyses,firstHdrAnalyses:firstAnalyses,
              ...(pointPairAtmosphereOnly?{pointPairAtmosphereOnly:true}:{})}:{}),
            scope:pointQa?(parentGridCache?'Single RHI/device; atmosphere parent-local bounds with precomputed grid textures in QA group2. Original groups0/1, field and cap unchanged. Not ordinary FPS.':parentLocalTrace?'Single RHI/device; atmosphere-only actor plateau plus parent-local bounds. Field and 1024 cap unchanged. No ordinary activation or FPS acceptance.':finiteAnglesRhi?'Single RHI/device; atmosphere-only point and parent longitude finite-angle policy, full height mixing unchanged. Same layouts/resources. Not browser FPS.':terrainFirstSun?'Single RHI/device; atmosphere Sun binary visibility uses terrain-first any-hit; view nearest roots and field math unchanged. Not browser FPS.':'Single RHI/device; observed canonical point-pair fields swap to exact-one parent elision. Same explicit layouts and scene resources, delivered atmosphere budget in both roles. Not browser FPS.'):zeroQa?'Single RHI/device; ALL observed sky-containing pipelines swap between exact-zero admission and restored canonical source. No new frame passes/resources. Delivered atmosphere budget active in both roles.':solarQa?'Single RHI/device; only directPrepare camera solar lookup and its per-view producer change. Delivered atmosphere budget active in both roles. Frozen complete-frame ABBAAB, not browser FPS.':
              'Single RHI and device; only the finite atmosphere pipeline changes. Frozen complete-frame ABBAAB, not ordinary browser FPS.',
            ...(pointStatsMemo?{scope:'Single RHI/device; only atmosphereMain uses invocation-local point statistics memo. Same explicit layouts/resources, no budget/source approximation, frozen complete-frame ABBAAB; not ordinary browser FPS.'}:{})});
          assert.ok(cohorts.every(c=>c.image.sha256===canonical),'Paired whole-frame images must match');
          assert.ok(analyses.every(c=>c.analysis.status==='PASS'),'Camera solar whole-frame stored HDR must match');
          if(inclusiveFramePair){
            assert.ok(cohorts.every(c=>c.firstImage.sha256===cohorts[0].firstImage.sha256),'Phase-matched first frames must match across all roles/cohorts');
            assert.ok(firstAnalyses.every(c=>c.analysis.status==='PASS'),'First-frame HDR must match');
          }
        }finally{pair.selectFrameVariant('candidate');}
      };
      const captureCounters=async name=>{
        assert.ok(counterTarget&&counterTarget.width===512&&counterTarget.height===320,'Actual primary UV target');
        const bytesPerRow=512*8,read=device.createBuffer({size:bytesPerRow*320,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
        try{
          const encoder=device.createCommandEncoder();encoder.copyTextureToBuffer({texture:counterTarget.texture},{buffer:read,bytesPerRow},[512,320]);
          device.queue.submit([encoder.finish()]);await read.mapAsync(GPUMapMode.READ);
          const raw=Buffer.from(read.getMappedRange().slice(0));read.unmap();
          await save('trace-counters-'+name+'.bin',raw);
          const values=new Float32Array(512*320*2);
          for(let i=0;i<512*320;i++){values[i*2]=decodeHalf(raw.readUInt16LE(i*8+4));values[i*2+1]=decodeHalf(raw.readUInt16LE(i*8+6));}
          counterReadbacks.push({name,sha256:sha(raw),...summarizePrimaryTerrainCounters(values)});
        }finally{read.destroy();}
      };
      if(singlePreview){
        const initial={core:rhi.getCoreCompilationStatus(),source:rhi.getReliefSourceStatus()};
        assert.equal(initial.core.state,'preview');assert.equal(initial.source.current,'single-point-v3');
        assert.equal(input.packet.globalReliefPointFrame.length,32);
        await draw(true);await awaitSamples();const firstVisibleMs=performance.now()-creationStart;
        const on=await capture('single-preview-on');await draw(false);await awaitSamples();const off=await capture('single-preview-off');
        let changed=0;for(let i=0;i<on.length;i+=4)if(on[i]!==off[i]||on[i+1]!==off[i+1]||on[i+2]!==off[i+2])changed++;
        assert.ok(changed>100,'Actual Rocket preview witness');assert.deepEqual(errors,[]);assert.deepEqual(diagnostics,[]);
        await save('single-preview.json',{initial,firstVisibleMs,changed,pointFrameWords:32,
          core:rhi.getCoreCompilationStatus(),source:rhi.getReliefSourceStatus(),gpu:samples,images,errors,diagnostics,
          scope:'Actual single-v3 progressive first frames and real Rocket draw; no canonical timing or ordinary browser FPS qualification'});
        return;
      }
      if(pairBootstrap){
        const initial={core:rhi.getCoreCompilationStatus(),source:rhi.getReliefSourceStatus()};
        assert.equal(initial.core.state,'preview');assert.equal(initial.source.current,'point-pair-v3-v4');
        await draw(true);await awaitSamples();
        const firstVisibleMs=performance.now()-creationStart;
        await capture('bootstrap-preview');
        let beforeCommit,afterCommit;
        const commitPair=async()=>{
          beforeCommit=rhi.getReliefSourceStatus();
          const transaction=await rhi.prepareGlobalRelief(fixture.scene.relief);
          try{assert.equal(transaction.isReady(),true);transaction.commit();}finally{transaction.dispose();}
          input.packet.globalReliefPointFrame=fixture.scene.payload.relief.pointFrames({bodyCenter:fixture.scene.metadata.bodyCenter,renderOrigin:fixture.scene.metadata.origin});
          assert.equal(input.packet.globalReliefPointFrame.length,64);
          await save('bootstrap-point-frame.json',Array.from(input.packet.globalReliefPointFrame));
          afterCommit=rhi.getReliefSourceStatus();
          assert.deepEqual(afterCommit,beforeCommit,'Packet upgrade must not request another shader bank');
        };
        if(!bootstrapActorControl)await commitPair();
        const frames=[];let settled=false,failure=null,firstCoreReadyMs=null;
        const preparation=completePreparation().then(()=>{settled=true;},error=>{failure=error;settled=true;});
        while(!settled){
          assert.ok(performance.now()-creationStart<420000,'Bootstrap preparation deadline');
          assert.ok(frames.length<12000,'Bounded bootstrap frame log');
          const before=samples.length,t=performance.now();await draw(true);await awaitSamples();
          const core=rhi.getCoreCompilationStatus(),elapsedMs=performance.now()-creationStart;
          if(core.state==='ready'&&firstCoreReadyMs===null)firstCoreReadyMs=elapsedMs;
          frames.push({elapsedMs,wallMs:performance.now()-t,core,source:rhi.getReliefSourceStatus(),gpu:samples.slice(before)});
          if(frames.length%120===0)await progress({stage:'pair-bootstrap',frames:frames.length,elapsedMs,core,source:rhi.getReliefSourceStatus(),errors});
          await new Promise(resolve=>setTimeout(resolve,16));
        }
        await preparation;if(failure)throw failure;await draw(true);await awaitSamples();
        if(firstCoreReadyMs===null)firstCoreReadyMs=performance.now()-creationStart;
        assert.equal(rhi.getCoreCompilationStatus().state,'ready');
        if(bootstrapActorControl){
          const start=samples.length;
          for(let i=0;i<40;i++)await draw(true);
          await awaitSamples();await capture('bootstrap-actor-ready');
          await save('bootstrap-actor-control.json',{gpu:samples.slice(start),source:rhi.getReliefSourceStatus(),
            core:rhi.getCoreCompilationStatus(),reflection:rhi.getReflectionCompilationStatus(),pointFrameWords:input.packet.globalReliefPointFrame.length,
            scope:'Canonical actor v3 in pair bank before camera packet commit; serial-fenced authored view, not browser FPS'});
          await commitPair();
        }
        await save('pair-bootstrap.json',{initial,firstVisibleMs,firstCoreReadyMs,fullyReadyMs:performance.now()-creationStart,
          beforeCommit,afterCommit,frames,final:{core:rhi.getCoreCompilationStatus(),reflection:rhi.getReflectionCompilationStatus(),source:rhi.getReliefSourceStatus()},
          scope:'Actual progressive pair-capable RHI, actor v3/32word preview then v4/64word packet; no ordinary browser RAF/FPS or cold-cache comparison'});
        if(pairV3FastPathHook){
          const snapshot=pairV3FastPathHook.snapshot();assert.ok(snapshot.changedSources>0);
          await save('pair-v3-fast-path-transform.mjs',await readFile(new URL('../shaders/webgpu/point-pair-v3-fast-path.mjs',import.meta.url)));
          await save('pair-v3-fast-path-hook.mjs',await readFile(new URL('./helpers/point-pair-v3-fast-path-rhi.mjs',import.meta.url)));
        }
      }
      if(emitterDemand){
        const stamp=await draw(true);await awaitSamples();
        assert.equal(rhi.getReflectionCompilationStatus().base,'ready','First real emitter frame must publish complete reflections');
        await capture('emitter-first-off');
        await emitterHdr.capture(device,'emitter-first-off');await Promise.all(shaderWrites);
        assert.ok(emitterLastUniforms);await save('emitter-first-off.uniform.bin',emitterLastUniforms);
        await save('emitter-first-off.json',{firstSubmittedMs:stamp.submittedAt-creationStart,firstCompletedMs:stamp.completedAt-creationStart,modules:[...primaryModuleRecords],
          apiEvents:compilationEvents.length,reference:emitterReference.snapshot(),reflection:rhi.getReflectionCompilationStatus(),
          scope:'Actual first submitted offscreen frame, not browser display latency or cold-cache ratio'});
      }
      if(solarHistoryCost){
        assert.equal(await rhi.prepareUpscalePresentation(),true);
        await save('source-tools__helpers__solar-managed-cost-cohorts.mjs',await readFile(new URL('./helpers/solar-managed-cost-cohorts.mjs',import.meta.url)));
        const report=await runSolarManagedCostCohorts({draw:record=>draw(solarHistoryRaster,record),select:role=>{solarHistoryActive=role==='candidate';},
          uniformProjection:solarHistoryNormalClock?solarHistoryOwner.uniformProjection:null,
          awaitSamples,gpuSamples:samples,cpuSamples:cpu,tokens:solarHistoryTokens,getUniforms:()=>rhi.getEncodedViewUniforms(),
          capture:async name=>{const image=await capture(name),hdr=await emitterHdr.capture(device,name);return {image:{name,sha256:sha(image)},hdr};},
          readHdr:name=>readFile(join(out,name+'.hdr.bin')),progress:state=>progress({stage:'managed-cost',...state,errors})});
        assert.deepEqual(errors,[]);assert.deepEqual(diagnostics,[]);
        assert.deepEqual({...rhi.getAtmosphereSolarHistorySubmissionStatus()},{pending:false,waiting:false,failed:false});
        if(solarHistoryRaster){
          solarHistoryActive=false;await draw(false);const off=await capture('managed-raster-off');
          const on=await readFile(join(out,report.cohorts[0].image.name+'.rgba'));let changedPixels=0;
          for(let i=0;i<on.length;i+=4)if(on[i]!==off[i]||on[i+1]!==off[i+1]||on[i+2]!==off[i+2])changedPixels++;
          assert.ok(changedPixels>100,'Actual raster Rocket must affect the displayed frame');
          report.rasterWitness={changedPixels};
          report.scope='Balanced full-RHI canonical background with actual late raster Rocket, fixed camera; not ordinary browser FPS';
        }
        await save('managed-cost-rhi.json',{...report,normalClock:solarHistoryNormalClock,errors,diagnostics,target:{width:renderWidth,height:renderHeight,displayWidth,displayHeight}});
        return;
      }
      if(solarHistoryMutation){
        const control=solarMutationControl,cohorts=[],comparisons=[];
        assert.equal(await rhi.prepareUpscalePresentation(),true,'Compare with one ready presentation pipeline');
        await save('source-tools__helpers__solar-primary-mutation.mjs',await readFile(new URL('./helpers/solar-primary-mutation.mjs',import.meta.url)));
        for(const [cohort,distance] of [20,40,20].entries()){
          const geometry=control.apply(distance),tokenStart=solarHistoryTokens.length;
          for(let phase=0;phase<14;phase++){
            solarHistoryActive=true;await draw(false,true);
            const token=solarHistoryTokens.at(-1);
            assert.equal(token.reset,phase===0);assert.equal(token.reuse,phase>=12);
            assert.equal(token.phase,Math.min(phase,11));
            assert.deepEqual({...rhi.getAtmosphereSolarHistorySubmissionStatus()},{pending:false,waiting:false,failed:false});
            await save(`mutation-${cohort}-${phase}.key.bin`,solarFrameFingerprint);
            if(phase===0||phase===13){
              const name=`mutation-${cohort}-${phase}`,candidate=await capture(name+'-candidate');
              const hdr=await emitterHdr.capture(device,name+'-candidate');solarHistoryActive=false;
              await draw(false);const canonical=await capture(name+'-canonical');
              await emitterHdr.capture(device,name+'-canonical');
              const baseline=await readFile(join(out,name+'-canonical.hdr.bin'));
              const bytes=await readFile(join(out,name+'-candidate.hdr.bin'));
              const analysis=analyzeHdrPair({width:hdr.width,height:hdr.height,bytesPerRow:hdr.bytesPerRow,baseline,candidate:bytes});
              assert.equal(analysis.status,'PASS');
              if(phase===0)assert.ok(bytes.equals(baseline),'Reset HDR must be exact');
              assert.ok(candidate.equals(canonical),'Mutation displayed image must match');
              comparisons.push({cohort,phase,name,hdr,analysis});
            }
          }
          cohorts.push({cohort,geometry,tokens:solarHistoryTokens.slice(tokenStart)});
          await progress({stage:'managed-primary-mutation',completed:cohort+1,errors});
        }
        const first=await readFile(join(out,'mutation-0-13-candidate.hdr.bin'));
        const changed=await readFile(join(out,'mutation-1-13-candidate.hdr.bin'));
        const restored=await readFile(join(out,'mutation-2-13-candidate.hdr.bin'));
        assert.ok(!first.equals(changed),'Actual geometry mutation must change HDR');assert.ok(first.equals(restored),'Restored geometry HDR must match');
        assert.deepEqual(errors,[]);assert.deepEqual(diagnostics,[]);
        await save('managed-primary-mutation.json',{passed:true,cohorts,comparisons,errors,diagnostics,defaultActivated:false,
          scope:'Full RHI actual canonical sphere geometry mutation/reset with stored HDR. Raster Rocket excluded, frozen clock; not ordinary browser FPS or balanced cost'});
        return;
      }
      if(solarHistoryManaged){
        for(let i=0;i<14;i++){
          await draw(false,true);
          const status=rhi.getAtmosphereSolarHistorySubmissionStatus();
          assert.deepEqual({...status},{pending:false,waiting:false,failed:false});
          await progress({stage:'managed-history',completed:i+1,tokens:solarHistoryTokens.length,errors});
        }
        assert.ok(solarHistoryTokens.some(t=>t.reuse),'Actual managed RHI history must converge');
        const candidate=await capture('managed-primary-candidate');solarHistoryActive=false;
        await draw(false);const canonical=await capture('managed-primary-canonical');
        assert.deepEqual(candidate,canonical,'Managed full-RHI final display must match canonical');
        assert.deepEqual(errors,[]);assert.deepEqual(diagnostics,[]);
        await save('managed-history-rhi.json',{passed:true,tokens:solarHistoryTokens,gpu:samples,cpu,errors,diagnostics,
          status:rhi.getAtmosphereSolarHistorySubmissionStatus(),defaultActivated:false,
          scope:'Actual full RHI, canonical ray primary only; raster Rocket deliberately excluded. Frozen clock, not ordinary browser FPS or mutation acceptance'});
        return;
      }
      for(let i=0;i<40;i++){await draw(true,i>=12);if(i%8===0)await progress({stage:'frames',completed:i+1,samples:samples.length,errors});}
      await save('timings.json',{gpu:samples,cpu,counters,stages,errors,diagnostics});
      await draw(true);const on=await capture('rigid-on');
      if(solarAblation){
        assert.equal(ablation.prepared,1,'Actual canonical atmosphere replacement prepared');
        const sequence=solarHeaderCache?['canonical','header-cache','header-cache','canonical','canonical','header-cache']
          :['canonical','visibility-bypass','unit-solar-transmission','unit-solar-transmission','visibility-bypass','canonical'],cohorts=[];
        await save('observed-view-repacked.json',compareObservedRocketUniforms(fixture.metadata.observedView,rhi.getEncodedViewUniforms()));
        for(const [index,mode]of sequence.entries()){
          ablation.select(mode);
          for(let warm=0;warm<12;warm++)await draw(true);
          await awaitSamples();const start=samples.length,uniforms=[];
          for(let measured=0;measured<24;measured++){await draw(true,true);uniforms.push(rhi.getEncodedViewUniforms());}
          await awaitSamples();const name=`ablation-${index}-${mode}`;
          const image=await capture(name),hdr=await emitterHdr.capture(device,name);
          cohorts.push({index,mode,gpu:samples.slice(start),uniforms,hdr,image:{name,sha256:sha(image)},
            summary:summarizeMs(samples.slice(start).map(s=>s.gpuFrameMs))});
          await progress({stage:'solar-ablation',completed:index+1,mode,errors});
        }
        ablation.select('canonical');
        const analyses=[],moving=[];
        if(solarHeaderCache){
          const baseline=await readFile(join(out,cohorts[0].image.name+'.hdr.bin'));
          for(const c of cohorts)analyses.push(analyzeHdrPair({width:renderWidth,height:renderHeight,bytesPerRow:c.hdr.bytesPerRow,
            baseline,candidate:await readFile(join(out,c.image.name+'.hdr.bin'))}));
          const originalView=structuredClone(input.view);
          for(let step=0;step<4;step++){
            input.view.camPos.x=originalView.camPos.x+(step+1)*.25;
            const name='header-moving-'+step;
            ablation.select('header-cache');await draw(true);const candidate=await emitterHdr.capture(device,name+'-candidate');
            ablation.select('canonical');await draw(true);const reference=await emitterHdr.capture(device,name+'-canonical');
            moving.push(analyzeHdrPair({width:renderWidth,height:renderHeight,bytesPerRow:reference.bytesPerRow,
              baseline:await readFile(join(out,name+'-canonical.hdr.bin')),candidate:await readFile(join(out,name+'-candidate.hdr.bin'))}));
          }
          Object.assign(input.view,originalView);
        }
        await save('solar-ablation.json',{diagnosticOnly:true,qualityPreserving:false,headerCache:solarHeaderCache,defaultActivated:false,
          target:{width:renderWidth,height:renderHeight},sequence,cohorts,errors,diagnostics,
          analyses,moving,scope:solarHeaderCache?'OFF header-validation cache candidate; same-resource comparison, not production or ordinary FPS acceptance.'
            :'Intentionally changed lighting. Same-resource GPU ablation, not optimization acceptance or additive isolated operation cost.'});
        if(solarHeaderCache)assert.ok([...analyses,...moving].every(a=>a.status==='PASS'),'Header cache HDR gates');
      }
      if(solarHistoryRhi&&!solarAblation){
        assert.ok(solarHistoryTokens.some(t=>t.reuse),'Frozen full-RHI cycle must converge before image comparison');
        if(solarHistoryObservedView)await save('observed-view-repacked.json',compareObservedRocketUniforms(fixture.metadata.observedView,rhi.getEncodedViewUniforms()));
        solarHistoryActive=false;await draw(true);const reference=await capture('solar-history-reference');
        let differences=0,maximum=0;
        for(let i=0;i<on.length;i++){if(on[i]!==reference[i])differences++;maximum=Math.max(maximum,Math.abs(on[i]-reference[i]));}
        await save('solar-history-rhi.json',{tokens:solarHistoryTokens,differences,maximum,exact:!differences,
          errors,diagnostics,scope:solarHistoryObservedView?'Observed CPU-F32 camera/light replay with authored geometry; not ordinary browser FPS'
            :solarHistoryNormalClock?'Normal-clock authored512x320 full RHI; not ordinary browser FPS':'Frozen authored512x320 full RHI, fixed sampling QA; not moving image quality or ordinary browser FPS'});
        assert.equal(differences,0,'Completed solar history final image must equal frozen canonical output');
      }
      if(solarHistoryPair&&!solarAblation){
        const sequence=['canonical','candidate','candidate','canonical','canonical','candidate'],cohorts=[];
        for(const [index,role]of sequence.entries()){
          solarHistoryActive=role==='candidate';
          for(let warm=0;warm<12;warm++)await draw(true);
          await awaitSamples();const start=samples.length,cpuStart=cpu.length,tokenStart=solarHistoryTokens.length,uniforms=[];
          for(let measured=0;measured<24;measured++){
            await draw(true,true);uniforms.push(rhi.getEncodedViewUniforms());
          }
          await awaitSamples();
          const name=`solar-pair-${index}-${role}`,image=await capture(name),hdr=await emitterHdr.capture(device,name);
          const tokens=solarHistoryTokens.slice(tokenStart);
          assert.equal(tokens.length,role==='candidate'?24:0);
          if(role==='candidate')assert.ok(tokens.every(t=>t.reuse&&!t.reset),'Every measured candidate frame must reuse completed history');
          cohorts.push({index,role,gpu:samples.slice(start),cpu:cpu.slice(cpuStart),tokens,uniforms,image:{name,sha256:sha(image)},hdr,
            summary:summarizeMs(samples.slice(start).map(s=>s.gpuFrameMs))});
        }
        const baseline=await readFile(join(out,cohorts[0].image.name+'.hdr.bin'));
        const analyses=await Promise.all(cohorts.map(async cohort=>({index:cohort.index,role:cohort.role,
          analysis:analyzeHdrPair({width:renderWidth,height:renderHeight,bytesPerRow:cohort.hdr.bytesPerRow,baseline,
            candidate:await readFile(join(out,cohort.image.name+'.hdr.bin'))})})));
        const originalView=structuredClone(input.view),moving=[];
        for(let step=0;step<4;step++){
          input.view.camPos.x=originalView.camPos.x+(step+1)*.25;
          solarHistoryActive=true;await draw(true);const token=solarHistoryTokens.at(-1);
          assert.equal(token.reset,true);assert.equal(token.phase,0);
          const name='solar-moving-'+step,candidate=await emitterHdr.capture(device,name+'-candidate');
          solarHistoryActive=false;await draw(true);const reference=await emitterHdr.capture(device,name+'-canonical');
          const analysis=analyzeHdrPair({width:renderWidth,height:renderHeight,bytesPerRow:reference.bytesPerRow,
            baseline:await readFile(join(out,name+'-canonical.hdr.bin')),candidate:await readFile(join(out,name+'-candidate.hdr.bin'))});
          moving.push({step,token,view:structuredClone(input.view),candidate,reference,analysis});
        }
        Object.assign(input.view,originalView);solarHistoryActive=false;
        await save('solar-history-pair.json',{schema:1,sequence,warmFrames:12,measuredFrames:24,cohorts,analyses,moving,
          staticQualityPassed:analyses.every(a=>a.analysis.status==='PASS'),movingQualityPassed:moving.every(a=>a.analysis.status==='PASS'),
          errors,diagnostics,defaultActivated:false,performanceAccepted:false,normalClock:solarHistoryNormalClock,
          target:{width:renderWidth,height:renderHeight,displayWidth,displayHeight},observedView:solarHistoryObservedView,
          scope:'One retained RHI/device, frozen sampling, actual camera-resident terrain if requested. Moving reset controls are quality observations, not motion qualification or ordinary browser FPS.'});
        assert.ok(analyses.every(a=>a.analysis.status==='PASS'),'Completed full-RHI linear HDR must match canonical');
      }
      await draw(false);const off=await capture('rigid-off');
      if(headlampSource){
        assert.equal(input.frame.shadowMethod,3,'Fixed recorded analytic method required');
        await headlampSource.flush();assert.equal(headlampSource.rows.length,2,'Actual Direct and Specular local modules required');
        await save('headlamp-source-variant.json',{rows:headlampSource.rows,errors,diagnostics,defaultActivated:false,
          scope:'Actual RHI sources/layouts, fixed analytic method QA only; no active-headlamp image, method-switch or cold-start acceptance.'});
      }
      if(emitterDemand){
        const m=fixture.scene.metadata,target=fixture.metadata.target;
        const point=(e,h,n)=>target.map((v,k)=>v+m.east[k]*e+m.up[k]*h+m.north[k]*n);
        input.packet.lineLightP0=new Float32Array([...point(-8,20,-5),...point(8,20,-5)]);
        input.packet.lineLightP1=new Float32Array([...point(-8,20,5),...point(8,20,5)]);
        input.packet.lineLightMeta=new Float32Array([.2,20,.2,20]);
        input.packet.lineLightColors=new Float32Array([1,.8,.55,1,.8,.55]);
        Object.assign(input.frame,{playerLightPos:{...input.view.camPos},playerLightDir:{...input.view.camForward},playerLightColor:{r:1,g:.9,b:.75},
          playerLensIntensity:0,shadowMethod:3});
        emitterReference.select('canonical');await draw(true);await emitterReference.whenPrepared();
        const sequence=['canonical','candidate','candidate','canonical','canonical','candidate'],states=[];
        for(const name of ['off','both-on']){
          input.frame.playerLightIntensity=name==='off'?0:25;input.packet.lineLightCount=name==='off'?0:2;
          const cohorts=[];
          for(const [index,role]of sequence.entries()){
            emitterReference.select(role);await awaitSamples();
            const start=samples.length,cpuStart=cpu.length,counterStart=counters.length;
            for(let i=0;i<40;i++)await draw(true,i>=12);
            await awaitSamples();const prefix=`emitter-${name}-${index}-${role}`;
            const image=await capture(prefix),hdr=await emitterHdr.capture(device,prefix);
            assert.ok(emitterLastUniforms);await save(prefix+'.uniform.bin',emitterLastUniforms);
            cohorts.push({index,role,gpu:samples.slice(start),cpu:cpu.slice(cpuStart),counters:counters.slice(counterStart),
              image:{name:prefix,sha256:sha(image)},hdr});
          }
          const baseline=cohorts[0];
          for(const cohort of cohorts){
            assert.equal(cohort.image.sha256,baseline.image.sha256,'Same-phase complete displayed image');
            assert.equal(cohort.hdr.sha256,baseline.hdr.sha256,'Complete raw HDR equality');
          }
          states.push({name,headlamp:input.frame.playerLightIntensity,lineCount:input.packet.lineLightCount,cohorts});
          await save('emitter-state-'+name+'.json',states.at(-1));
        }
        assert.notEqual(states[0].cohorts[0].hdr.sha256,states[1].cohorts[0].hdr.sha256,'Actual local-light HDR witness');
        await save('emitter-cohorts.json',{sequence,warmFrames:12,measuredFrames:28,states,reference:emitterReference.snapshot(),errors,diagnostics,
          scope:'Same actual RHI/resources; reference requests canonical capabilities without changing uploaded lights; not ordinary browser FPS or cold-cache acceptance'});
        input.frame.playerLightIntensity=0;input.packet.lineLightCount=0;emitterReference.select('candidate');
      }
      if(sourceMigration){
        const initial={source:rhi.getReliefSourceStatus(),core:rhi.getCoreCompilationStatus(),reflection:rhi.getReflectionCompilationStatus()};
        assert.equal(initial.source.current,'single-point-v3');
        const start=performance.now(),frames=[];
        let transaction=null,failure=null,settled=false;
        const pending=rhi.prepareGlobalRelief(fixture.scene.relief).then(value=>{transaction=value;settled=true;},error=>{failure=error;settled=true;});
        try{
          while(!settled || transaction&&!transaction.isReady()){
            if(failure)throw failure;
            assert.ok(performance.now()-start<360000,'Source migration preparation deadline');
            assert.ok(frames.length<10000,'Bounded migration frame log');
            const before=samples.length,t=performance.now();
            await draw(true);await awaitSamples();
            frames.push({elapsedMs:performance.now()-start,wallMs:performance.now()-t,
              source:rhi.getReliefSourceStatus(),gpu:samples.slice(before)});
            if(frames.length%120===0)await progress({stage:'source-migration',frames:frames.length,elapsedMs:performance.now()-start,source:rhi.getReliefSourceStatus(),errors});
            await new Promise(resolve=>setTimeout(resolve,16));
          }
          await pending;if(failure)throw failure;
          assert.ok(transaction&&transaction.isReady());
          transaction.commit();
          input.packet.globalReliefPointFrame=fixture.scene.payload.relief.pointFrames({bodyCenter:fixture.scene.metadata.bodyCenter,renderOrigin:fixture.scene.metadata.origin});
          assert.equal(input.packet.globalReliefPointFrame.length,64);
          const committed={source:rhi.getReliefSourceStatus(),core:rhi.getCoreCompilationStatus(),reflection:rhi.getReflectionCompilationStatus()};
          assert.equal(committed.source.current,'point-pair-v3-v4');assert.equal(committed.source.state,'ready');
          await save('source-migration.json',{initial,frames,committed,elapsedMs:performance.now()-start,
            scope:'Actual RHI async v3->v4 publication with authored frozen geometry, serial GPU fences and paced host frames; not browser RAF/FPS.'});
          await save('committed-status.json',committed);
        }finally{transaction?.dispose();}
      }
      if(headlamp){input.frame.playerLightIntensity=0;await draw(true);await capture('light-off');}
      if(lightTransitions){
        const m=fixture.scene.metadata,target=fixture.metadata.target;
        const point=(e,h,n)=>target.map((v,k)=>v+m.east[k]*e+m.up[k]*h+m.north[k]*n);
        input.packet.lineLightP0=new Float32Array(24);input.packet.lineLightP1=new Float32Array(24);
        input.packet.lineLightMeta=new Float32Array(16);input.packet.lineLightColors=new Float32Array(24);
        for(let i=0;i<8;i++){const a=point((i%4-1.5)*30,30,Math.floor(i/4)*50-25);
          input.packet.lineLightP0.set(a,i*3);input.packet.lineLightP1.set(a.map((v,k)=>v+m.east[k]*10),i*3);
          input.packet.lineLightMeta.set([.2,20],i*2);input.packet.lineLightColors.set([1,.8,.55],i*3);}
        const cases=[[8,0,25],[0,0,0],[4,0,25],[8,3,25],[0,3,25],[4,1,25],[8,0,25],
          [4,2,0],[4,2.5,0],[4,2.75,0]];
        await save('transition-settings.json',{cases,packet:Object.fromEntries(['lineLightP0','lineLightP1','lineLightMeta','lineLightColors'].map(k=>[k,[...input.packet[k]]]))});
        for(const [i,[count,mode,power]]of cases.entries()){
          input.packet.lineLightCount=count;input.frame.shadowMethod=mode;input.frame.playerLightIntensity=power;
          await draw(true);await draw(true);await capture('transition-'+i);
        }
        input.packet.lineLightCount=0;input.frame.shadowMethod=0;input.frame.playerLightIntensity=0;
        const gpuStart=samples.length,cpuStart=cpu.length,counterStart=counters.length;
        for(let i=0;i<40;i++)await draw(true,i>=12);
        await save('idle-timings.json',{gpu:samples.slice(gpuStart),cpu:cpu.slice(cpuStart),counters:counters.slice(counterStart),
          state:{lineCount:0,shadowMode:0,headlampIntensity:0},errors,diagnostics});
        await capture('idle-final');
      }
      if(aerialReuseDiagnostic){
        const originalView={...input.view},originalSun=input.frame.sunDir;
        const [x,y,z]=input.mission.forward,views=rocketViewSweep(originalView,{x,y,z});
        const states=[...views.map(c=>({name:'view-'+c.name,view:c.view,sunDir:originalSun})),
          ...rocketSunElevationSweep(input).flatMap(sun=>views.map(c=>({name:'sun-'+sun.elevation+'-'+c.name,view:c.view,sunDir:sun.sunDir})))];
        const selected=new Set(['view-ground','view-horizon','sun-0-ground','sun-0-horizon','sun--5-horizon']),retained=[];
        try{
          rhi.setAerialFieldEnabled(true);
          for(const state of states.filter(s=>selected.has(s.name))){
            Object.assign(input.view,state.view);input.frame.sunDir=state.sunDir;
            for(let i=0;i<8;i++)await draw(true);
            assert.equal(rhi.getAerialFieldStatus().selection.active,true,'Actual demand transport must be selected');
            volumeSnapshot.arm(state.name);await draw(true);
            const metadata=await volumeSnapshot.afterSubmit();
            const analysis=await analyzeAerialVolumeSnapshot(metadata,
              name=>readFile(join(out,`volume-snapshot-${state.name}-${name}.bin`)));
            retained.push({state,metadata,analysis,aerial:rhi.getAerialFieldStatus(),relief:rhi.getReliefSourceStatus()});
            await progress({stage:'aerial-reuse-snapshot',state:state.name,errors,diagnostics});
          }
          assert.equal(retained.length,5);
          await save('aerial-reuse-snapshots.json',{diagnosticOnly:true,states:retained,errors,diagnostics,
            scope:'Actual post-producer inputs and post-resolve branch receipts; no timing or quality acceptance'});
        }finally{rhi.setAerialFieldEnabled(false);Object.assign(input.view,originalView);input.frame.sunDir=originalSun;}
      }
      if(aerialEligibility){
        const originalView={...input.view},originalSun=input.frame.sunDir;
        const [x,y,z]=input.mission.forward,views=rocketViewSweep(originalView,{x,y,z});
        const states=[...views.map(c=>({name:'view-'+c.name,view:c.view,sunDir:originalSun})),
          ...rocketSunElevationSweep(input).flatMap(sun=>views.map(c=>({name:'sun-'+sun.elevation+'-'+c.name,view:c.view,sunDir:sun.sunDir})))];
        const retained=[];
        try{
          rhi.setAerialFieldEnabled(true);
          for(const state of states.filter(s=>s.name==='view-ground'||s.name.endsWith('horizon'))){
            Object.assign(input.view,state.view);input.frame.sunDir=state.sunDir;
            for(let i=0;i<8;i++)await draw(true);
            assert.equal(rhi.getReliefSourceStatus().current,'point-pair-v3-v4');
            eligibilityCapture.arm(state.name);await draw(true);
            const metadata=await eligibilityCapture.afterSubmit();
            const analysis=analyzeAerialEligibility({metadata,...Object.fromEntries(await Promise.all(
              ['hit0','hit2','field'].map(async name=>[name,await readFile(join(out,'eligibility-'+state.name+'-'+name+'.bin'))])))});
            await save('eligibility-'+state.name+'-analysis.json',{state,metadata,analysis,
              aerial:rhi.getAerialFieldStatus(),relief:rhi.getReliefSourceStatus()});
            retained.push({name:state.name,analysis});
            await progress({stage:'aerial-eligibility',state:state.name,errors,diagnostics});
          }
          await save('aerial-eligibility.json',{diagnosticOnly:true,states:retained,errors,diagnostics,
            scope:'Pre-resolve raw resource snapshots; no timing/performance acceptance'});
        }finally{rhi.setAerialFieldEnabled(false);Object.assign(input.view,originalView);input.frame.sunDir=originalSun;}
      }
      if(aerialRgbCost){
        const originalView={...input.view},originalSun=input.frame.sunDir;
        const [x,y,z]=input.mission.forward;
        const views=rocketViewSweep(originalView,{x,y,z});
        const states=[...views.map(c=>({name:'view-'+c.name,view:c.view,sunDir:originalSun})),
          ...rocketSunElevationSweep(input).flatMap(sun=>views.map(c=>({name:'sun-'+sun.elevation+'-'+c.name,view:c.view,sunDir:sun.sunDir})))];
        let costFailed=false,costFailure;
        try{
          const result=await runAerialRgbCostCohorts({states,
            setEnabled:enabled=>rhi.setAerialFieldEnabled(enabled),
            setState:state=>{Object.assign(input.view,state.view);input.frame.sunDir=state.sunDir;},
            draw:()=>draw(true,true),
            observe:async()=>{await awaitSamples();return {gpu:samples.at(-1),cpu:cpu.at(-1),counters:counters.at(-1),totals:{...counts},
              aerial:rhi.getAerialFieldStatus(),relief:rhi.getReliefSourceStatus(),
              core:rhi.getCoreCompilationStatus(),reflections:rhi.getReflectionCompilationStatus()};},
            checkpoint:async value=>{
              await save('aerial-cost-'+value.index+'-'+value.state.name+'.json',value);
              await progress({stage:'aerial-cost',cohort:value.index,state:value.state.name,errors,diagnostics});
            },
          });
          await save('aerial-rgb-cost.json',{...result,states,errors,diagnostics,
            ...(completionPhases?{completionPhaseDiagnostic:true}:{}),
            ...(queueHeartbeat?{queueHeartbeatDiagnostic:true}:{}),
            ...(fullBodyCostPolicy?{fullBodyCostPolicy:fullBodyCostPolicy.receipt()}:{}),
            scope:'Whole-RHI frozen-frame ABBAAB; not browser RAF, cold startup or streaming performance'});
          // Readbacks happen after every timed cohort, never only in the first A/B roles.
          for(const [index,enabled]of [false,true].entries()){
            rhi.setAerialFieldEnabled(enabled);
            for(const state of states){
              Object.assign(input.view,state.view);input.frame.sunDir=state.sunDir;
              for(let i=0;i<8;i++)await draw(true);
              await awaitSamples();await capture('aerial-cost-image-'+index+'-'+state.name);
            }
          }
          if(aerialPostCostHdr){
            rhi.setAerialFieldEnabled(false);
            aerialCapture=createAerialRgbRhiCapture({window:host.window,save});
            for(const state of states){
              Object.assign(input.view,state.view);input.frame.sunDir=state.sunDir;
              await aerialCapture.capture(state.name,rhi,()=>draw(true));
              await progress({stage:'aerial-post-cost-hdr',state:state.name,errors,diagnostics});
            }
            await aerialCapture.finish();
          }
        }catch(error){costFailed=true;costFailure=error;throw error;}
        finally{
          try{rhi.setAerialFieldEnabled(false);}
          catch(error){if(costFailed)throw new AggregateError([costFailure,error],'Aerial cost/control and restore failed');throw error;}
          finally{Object.assign(input.view,originalView);input.frame.sunDir=originalSun;}
        }
      }
      if(viewSweep&&!aerialRgbCost&&!aerialEligibility&&!aerialReuseDiagnostic&&!atmosphereCounters&&!actorContext&&!clockStates){
        const original={...input.view},states=[];
        const [x,y,z]=input.mission.forward;
        for(const c of rocketViewSweep(original,{x,y,z})){
          await awaitSamples();Object.assign(input.view,c.view);
          await captureAtmosphereFramePair('view-'+c.name);
          const start=samples.length,cpuStart=cpu.length,counterStart=counters.length,timingStart=tailTimingSamples.length;
          for(let i=0;i<40;i++){if(budgetQa&&i===11)budgetQa.arm('view-'+c.name);await draw(true,i>=12);}
          if(aerialCapture)await aerialCapture.capture('view-'+c.name,rhi,()=>draw(true));
          await awaitSamples();const candidate=await capture('view-'+c.name);
            if(traceCounters)await captureCounters(c.name);
          states.push({name:c.name,pitch:c.pitch,view:{...input.view},gpu:samples.slice(start),
            cpu:cpu.slice(cpuStart),counters:counters.slice(counterStart),image:images.at(-1)});
          if(primaryTailTimings)await save('tail-timings-'+c.name+'.json',{samples:tailTimingSamples.slice(timingStart),diagnosticOnly:true});
          if(primaryTailReference){
            tailHook.setReference(true);const refStart=samples.length;
            for(let i=0;i<40;i++)await draw(true);
            await awaitSamples();const ref=await capture('reference-'+c.name);
            tailHook.setReference(false);for(let i=0;i<40;i++)await draw(true);
            const repeat=await capture('repeat-'+c.name);
            const comparison={name:c.name,referenceGpu:samples.slice(refStart,refStart+40),
              candidateSha256:sha(candidate),referenceSha256:sha(ref),repeatSha256:sha(repeat),
              exactReference:candidate.equals(ref),stableCandidate:candidate.equals(repeat)};
            await save('tail-comparison-'+c.name+'.json',comparison);
            assert.ok(comparison.stableCandidate,'Same-variant primary-tail image must be stable');
            assert.ok(comparison.exactReference,'Primary tail must match completed full-frame scalar reference');
          }
          await progress({stage:'view-sweep',states:states.length,errors,diagnostics});
        }
        Object.assign(input.view,original);
        await save('view-sweep.json',{schema:1,states,errors,diagnostics});
        if(traceCounters)await save('trace-counter-results.json',{schema:1,states:counterReadbacks,errors,diagnostics,
          scope:'Instrumented invocation counts with ordinary-image parity controls; NOT timing/FPS evidence.'});
      }
      if(sunSweep&&!aerialRgbCost&&!aerialEligibility&&!aerialReuseDiagnostic){
        const originalView={...input.view},originalSun=input.frame.sunDir,states=[];
        const [x,y,z]=input.mission.forward;
        for(const sun of rocketSunElevationSweep(input)){
          if((atmosphereCounters||actorContext)&&sun.elevation!==0)continue;
          input.frame.sunDir=sun.sunDir;
          for(const c of rocketViewSweep(originalView,{x,y,z})){
            if(clockStates&&!new Set(['10/sky','0/ground','0/horizon','-5/horizon']).has(sun.elevation+'/'+c.name))continue;
            if((atmosphereCounters||actorContext)&&c.name!=='horizon')continue;
            Object.assign(input.view,c.view);await awaitSamples();
            await captureAtmosphereFramePair('sun-'+sun.elevation+'-'+c.name);
            const start=samples.length,cpuStart=cpu.length,counterStart=counters.length;
            for(let i=0;i<20;i++){
              if(budgetQa&&i===3)budgetQa.arm('sun-'+sun.elevation+'-'+c.name);
              if(horizonRepair&&i===7)budgetQa.arm('sun-0-horizon-forced-repair');
              await draw(true,i>=4);
            }
            if(aerialCapture)await aerialCapture.capture('sun-'+sun.elevation+'-'+c.name,rhi,()=>draw(true));
            await awaitSamples();await capture('sun-'+sun.elevation+'-'+c.name);
            states.push({...sun,name:c.name,pitch:c.pitch,view:{...input.view},gpu:samples.slice(start),
              cpu:cpu.slice(cpuStart),counters:counters.slice(counterStart),image:images.at(-1)});
            await save('sun-state-'+states.length+'.json',{schema:1,warmFrames:4,measuredFrames:16,state:states.at(-1),errors,diagnostics});
          }
        }
        Object.assign(input.view,originalView);input.frame.sunDir=originalSun;
        await save('sun-sweep.json',{schema:1,warmFrames:4,measuredFrames:16,states,errors,diagnostics});
        if(aerialCapture){const result=await aerialCapture.finish();assert.ok(result.passed,'Aerial RGB HDR gate rejected; no default activation');}
      }
      if(specularLightControls){
        const m=fixture.scene.metadata,target=fixture.metadata.target;
        const point=(e,h,n)=>target.map((v,k)=>v+m.east[k]*e+m.up[k]*h+m.north[k]*n);
        input.packet.lineLightP0=new Float32Array(24);input.packet.lineLightP1=new Float32Array(24);
        input.packet.lineLightMeta=new Float32Array(16);input.packet.lineLightColors=new Float32Array(24);
        for(let i=0;i<8;i++){
          const a=point((i%4-1.5)*30,30,Math.floor(i/4)*50-25);
          input.packet.lineLightP0.set(a,i*3);input.packet.lineLightP1.set(a.map((v,k)=>v+m.east[k]*10),i*3);
          input.packet.lineLightMeta.set([.2,20],i*2);input.packet.lineLightColors.set([1,.8,.55],i*3);
        }
        Object.assign(input.frame,{playerLightPos:{...input.view.camPos},playerLightDir:{...input.view.camForward},
          playerLightColor:{r:1,g:.9,b:.75}});
        const cases=[[8,0,25],[0,0,0],[4,0,25],[8,3,25],[0,3,25],[4,1,25],[8,0,25],
          [4,2,0],[4,2.5,0],[4,2.75,0]],states=[];
        const packet=Object.fromEntries(['lineLightP0','lineLightP1','lineLightMeta','lineLightColors'].map(k=>[k,[...input.packet[k]]]));
        if(specularRetainedPair){
          await awaitSamples();retainedLeaseHost.select('candidate');
          rhi=await host.create(makeCanvas(),{...rhiOptions,specularLocalShadowQueries:true});
          const next={name:'candidate',rhi,layer:null};retainedOwners.push(next);
          rhi.uploadGlobalRelief(fixture.scene.relief);rhi.resize(1024,640,512,320);
          await rhi.ensureReflectionPasses({skipGlossy:true,skipIndirect:true,skipSpecular:false});
          next.layer=makeLayer(await rhi.uploadRigidMesh(JSON.parse(meshBytes).meshes[0],{colorURL:input.mission.render.texture,flipY:true}));
          retainedLeaseHost.assertSharedDevice();assert.equal(physicalDeviceRequests,1);assert.equal(borrowedDeviceReturns,1);
          assert.equal(retainedPipelineCache.snapshot(device).pending,0,'No background pipeline work in paired frames');
          for(const owner of retainedOwners){
            owner.ready={core:owner.rhi.getCoreCompilationStatus(),reflection:owner.rhi.getReflectionCompilationStatus(),
              source:owner.rhi.getReliefSourceStatus(),gpuTiming:owner.rhi.getFrameGpuTimingStatus()};
            assert.equal(owner.ready.core.state,'ready');assert.equal(owner.ready.reflection.base,'ready');
          }
        }
        const sequence=specularRetainedPair?['reference','candidate','candidate','reference','reference','candidate']:[null],cohorts=[];
        for(const [cohortIndex,name]of sequence.entries()){
          const cohortStates=specularRetainedPair?[]:states;
          if(specularRetainedPair){const owner=retainedOwners.find(owner=>owner.name===name);rhi=owner.rhi;layer=owner.layer;}
          for(const [index,[lineCount,shadowMode,headlampIntensity]]of cases.entries()){
            input.packet.lineLightCount=lineCount;input.frame.shadowMethod=shadowMode;input.frame.playerLightIntensity=headlampIntensity;
            await awaitSamples();const start=samples.length,cpuStart=cpu.length,counterStart=counters.length;
            for(let i=0;i<40;i++)await draw(true,i>=12);
            await awaitSamples();await capture(specularRetainedPair?`retained-${cohortIndex}-light-${index}`:'specular-light-'+index);
            cohortStates.push({index,lineCount,shadowMode,headlampIntensity,view:{...input.view},gpu:samples.slice(start),
              cpu:cpu.slice(cpuStart),counters:counters.slice(counterStart),image:images.at(-1),
              ...(specularRetainedPair?{uniforms:rhi.getEncodedViewUniforms()}: {})});
          }
          if(specularRetainedPair){
            assert.equal(retainedPipelineCache.snapshot(device).pending,0);
            const owner=retainedOwners.find(owner=>owner.name===name);
            const cohort={index:cohortIndex,owner:name,specularLocalShadowQueries:name==='candidate',
              ...(specularShadowBatch?{specularShadowBatch:name==='candidate',
                specularShadowStorage:name==='candidate'?specularShadowStorage:null}:{}),ready:owner.ready,states:cohortStates};
            cohorts.push(cohort);await save(`retained-cohort-${cohortIndex}.json`,cohort);
            await progress({stage:'retained-pair',cohorts:cohorts.length,errors,diagnostics});
          }
        }
        if(specularRetainedPair)await save('specular-retained-pair.json',{schema:1,diagnosticOnly:true,sequence,cases,packet,cohorts,
          ...(specularShadowBatch?{specularShadowBatch:true,specularShadowStorage,specularShadowResourceContract}:{}),
          ...(specularShadowBatch?{specularStorageLimits:{adapter:adapter.limits.maxStorageBuffersPerShaderStage,
            device:rawDevice.limits.maxStorageBuffersPerShaderStage}}:{}),
          device:{physicalDeviceRequests,borrowedDeviceReturns},lease:retainedLeaseHost.snapshot(),budget:retainedBudget.snapshot(),
          cache:retainedPipelineCache.snapshot(device),errors,diagnostics,
          scope:'Same-device retained QA owners, ABBAAB ten-state frozen pair-field RHI; not ordinary browser FPS or character validation.'});
        else await save('specular-light-controls.json',{schema:1,diagnosticOnly:true,specularLocalShadowQueries,cases,packet,states,
          errors,diagnostics,scope:'Frozen real pair-field Rocket controls, not browser FPS or all receiver acceptance.'});
      }
      if(primaryPaired){
        const sequence=[false,true,true,false,false,true],cohorts=[];
        const [x,y,z]=input.mission.forward,cases=rocketViewSweep({...input.view},{x,y,z});
        for(const [index,enabled]of sequence.entries()){
          await awaitSamples();layer.dispose();await rhi.dispose();rhi=null;
          activePrimary=enabled;
          rhi=await host.create(canvas,{...rhiOptions,primaryParentDirectionalBounds:enabled});
          rhi.uploadGlobalRelief(fixture.scene.relief);rhi.resize(1024,640,512,320);
          await rhi.ensureReflectionPasses({skipGlossy:true,skipIndirect:true,skipSpecular:false});
          const mesh=await rhi.uploadRigidMesh(JSON.parse(meshBytes).meshes[0],{colorURL:input.mission.render.texture,flipY:true});
          layer=makeLayer(mesh);
          const ready={core:rhi.getCoreCompilationStatus(),reflection:rhi.getReflectionCompilationStatus(),gpuTiming:rhi.getFrameGpuTimingStatus()};
          assert.equal(ready.core.state,'ready');assert.equal(ready.reflection.base,'ready');
          const states=[];
          for(const c of cases){
            await awaitSamples();Object.assign(input.view,c.view);
            const start=samples.length,cpuStart=cpu.length,counterStart=counters.length;
            for(let i=0;i<40;i++)await draw(true,i>=12);
            await awaitSamples();await capture(`primary-pair-${index}-${c.name}`);
            states.push({name:c.name,view:{...input.view},gpu:samples.slice(start),cpu:cpu.slice(cpuStart),
              counters:counters.slice(counterStart),image:images.at(-1)});
          }
          cohorts.push({index,primaryParentDirectionalBounds:enabled,ready,states});
          await save('primary-paired-cohort-'+index+'.json',cohorts.at(-1));
          await progress({stage:'primary-paired',cohorts:cohorts.length,errors,diagnostics});
        }
        await save('primary-paired.json',{schema:1,sequence,cohorts,errors,diagnostics,
          scope:'ABBAAB full frozen RHI across ground/horizon/sky, not ordinary browser FPS or all-terrain acceptance.'});
        await Promise.all(shaderWrites);await save('primary-paired-module-records.json',primaryModuleRecords);
        const traceRecords=primaryModuleRecords.filter(x=>x.trace);
        assert.equal(traceRecords.length,2,'One actual trace module per variant');
        assert.deepEqual(traceRecords.map(x=>x.primaryParentDirectionalBounds),[false,true]);
        assert.notEqual(traceRecords[0].sha256,traceRecords[1].sha256,'Actual primary shader changed');
      }
      if(paired){
        const sequence=[false,true,true,false,false,true],cohorts=[];
        const pairedOriginalView={...input.view},[x,y,z]=input.mission.forward;
        const pairedCases=cameraPaired?rocketViewSweep(pairedOriginalView,{x,y,z}).flatMap(item=>['lit','idle'].map(lightState=>({
          name:item.name+'-'+lightState,view:item.view,lightState})))
          :['lit','idle'].map(name=>({name,lightState:name}));
        for(const [index,queries]of sequence.entries()){
          await awaitSamples();layer.dispose();await rhi.dispose();rhi=null;
          rhi=await host.create(canvas,{...rhiOptions,localShadowQueries:queries});
          rhi.uploadGlobalRelief(fixture.scene.relief);rhi.resize(1024,640,512,320);
          await rhi.ensureReflectionPasses({skipGlossy:true,skipIndirect:true,skipSpecular:false});
          const mesh=await rhi.uploadRigidMesh(JSON.parse(meshBytes).meshes[0],{colorURL:input.mission.render.texture,flipY:true});
          layer=makeLayer(mesh);
          const ready={core:rhi.getCoreCompilationStatus(),reflection:rhi.getReflectionCompilationStatus(),gpuTiming:rhi.getFrameGpuTimingStatus(),
            ...(cameraPaired?{reliefSource:rhi.getReliefSourceStatus()}: {})};
          assert.equal(ready.core.state,'ready');assert.equal(ready.reflection.base,'ready');
          const states=[];
          for(const item of pairedCases){
            const {name,lightState}=item;
            if(item.view)Object.assign(input.view,item.view);
            input.packet.lineLightCount=0;input.frame.shadowMethod=0;input.frame.playerLightIntensity=lightState==='lit'?25:0;
            await awaitSamples();const gpuStart=samples.length,cpuStart=cpu.length,counterStart=counters.length;
            for(let i=0;i<40;i++)await draw(true,i>=12);
            await awaitSamples();await capture(`paired-${index}-${name}`);
            states.push({name,gpu:samples.slice(gpuStart),cpu:cpu.slice(cpuStart),counters:counters.slice(counterStart),image:images.at(-1),
              ...(cameraPaired?{view:{...input.view},frame:{shadowMode:input.frame.shadowMethod,
                headlampIntensity:input.frame.playerLightIntensity,lineCount:input.packet.lineLightCount}}: {})});
          }
          cohorts.push({index,localShadowQueries:queries,ready,states});
          await save('paired-cohort-'+index+'.json',cohorts.at(-1));
          await progress({stage:'paired',cohorts:cohorts.length,errors,diagnostics});
        }
        await save('paired.json',{schema:cameraPaired?2:1,sequence,cohorts,errors,diagnostics,
          ...(cameraPaired?{cameraResidency:true}: {})});
        if(cameraPaired)Object.assign(input.view,pairedOriginalView);
      }
      let changed=0,energy=0;for(let i=0;i<on.length;i+=4){energy+=on[i]+on[i+1]+on[i+2];if(on[i]!==off[i]||on[i+1]!==off[i+1]||on[i+2]!==off[i+2])changed++;}
      await save('witness.json',{changed,energy,images,errors,diagnostics});assert.ok(changed>100,'Actual rocket rigid image witness');assert.ok(energy>canvas.width*canvas.height,'Nonblack final scene');assert.deepEqual(errors,[]);assert.deepEqual(diagnostics,[]);
      if(primaryTail){const header=await tailHook.readHeader();await save('tail-state.json',{header,stats:tailHook.stats});
        assert.equal(header.overflow,0);assert.equal(header.pending,0);assert.equal(header.invalid,0);assert.ok(tailHook.stats.encoded>0);}
      await save('report.json',{passed:true,...(specularLocalShadowQueries?{specularLocalShadowQueries:true,diagnosticOnly:true}:{}),...(specularRetainedPair?{specularRetainedPair:true,initialOwner:'reference'}:{}),...(traceCounters?{traceCounters:true}:{}),...(primaryTail?{primaryTail:true}:{}),...(primaryTailTimings?{primaryTailTimings:true}:{}),adapter:Object.fromEntries(['vendor','architecture','device','description','isFallbackAdapter'].map(k=>[k,adapter.info[k]])),images,changed,energy,assets:assetInputs,
        ...(profilePasses?{profilePasses:true,profilePassRole:'workload',profilePassScope:'pass identity only; not candidate/reference attribution'}:{}),
        gpu:summarizeMs(samples.slice(12,40).map(x=>x.gpuFrameMs)),cpuSubmit:summarizeMs(cpu.slice(0,28).map(x=>x.submitMs)),
        scope:'Production RHI full frame to offscreen final display, real v3/mesh/atlases; no browser RAF/UI/streaming/ordinary-FPS qualification'});
      console.log(JSON.stringify({passed:true,samples:samples.length,changed,errors}));
    }catch(error){primaryFailure={error};}
    finally{
      const cleanup=[
        ()=>{if(scratchPoison)assert.equal(poisonedScratch.length,1,'Exactly one actual Direct scratch poisoned');},
        ()=>save('final-progress.json',{stages,assets:assetInputs,errors,diagnostics,samples,counters,cpu,
          ...(pairV3FastPathHook?{primaryFailure:primaryFailure?String(primaryFailure.error?.stack??primaryFailure.error):null}:{}),
          ...(profilePasses?{profilePasses:true,profilePassRole:'workload',profilePassScope:'pass identity only; not candidate/reference attribution'}:{}),
          ...(profileCapture?{profileCapture:true,queueSubmitCount:profileSubmitCount,profilePhase}:{}),
          ...(scratchPoison?{poisonedScratch}:{}),...(primaryTailTimings?{tailTimingSamples}: {})}),
        ()=>pairV3FastPathHook&&save('pair-v3-fast-path-sources.json',pairV3FastPathHook.snapshot()),
        async()=>{if(pointQa)await save('point-pair-runtime.json',await pointQa.snapshot());},
        async()=>{if(emitterDemand){await Promise.all(shaderWrites);await save('emitter-runtime.json',{reference:emitterReference?.snapshot(),modules:primaryModuleRecords});}},
        ()=>compilationEvents&&save('compilation-timeline.json',{scope:'QA API wall intervals, not isolated driver CPU or cold-cache proof',events:compilationEvents}),
        ()=>aerialVolumeQa&&save('aerial-volume-runtime.json',aerialVolumeQa.receipt()),
        ()=>aerialCapture?.restore(),
        async()=>{if(exactTerrainQa){await exactTerrainQa.dispose();await save('exact-terrain-cleanup.json',exactTerrainQa.status());}},
        ()=>primaryDepthCapture?.close(),
        ()=>seedTextureCapture?.close(),
        ()=>{closing=true;},
      ];
      if(specularRetainedPair){
        const failures=[];
        const retainedStep=work=>async()=>{
          try{await work();}catch(error){
            try{failures.push(String(error?.stack??error));}catch{failures.push('Unformattable cleanup rejection');}
            throw error;
          }
        };
        for(const owner of retainedOwners.slice().reverse())
          cleanup.push(retainedStep(()=>owner.layer?.dispose()),retainedStep(()=>owner.rhi.dispose()));
        cleanup.push(()=>save('retained-cleanup.json',{lease:retainedLeaseHost.snapshot(),budget:retainedBudget.snapshot(),failures}));
      }else cleanup.push(()=>seedOwner?.dispose(),()=>seedSurface?.dispose(),()=>seedBlankDepth?.destroy(),()=>budgetQa?.close(),()=>terrainLayer?.dispose(),()=>layer?.dispose(),()=>mappedAtmosphereOwner?.dispose(),()=>solarHistoryOwner?.dispose(),()=>rhi?.dispose(),()=>emitterReference?.restore());
      cleanup.push(()=>runtime?.dispose(),()=>tailHook?.dispose(),()=>eligibilityCapture?.dispose(),()=>volumeSnapshot?.dispose(),()=>primarySkyQa?.restore());
      if(parentCacheTextures.length){
        let submittedWorkComplete=false,texturesDestroyed=0;
        cleanup.push(async()=>{await rawDevice.queue.onSubmittedWorkDone();submittedWorkComplete=true;});
        for(const texture of parentCacheTextures)cleanup.push(()=>{texture.destroy();texturesDestroyed++;});
        cleanup.push(()=>save('parent-cache-cleanup.json',{texturesDestroyed,submittedWorkComplete}));
      }
      cleanup.push(()=>rawDevice?.destroy());
      await runRhiQaCleanup(cleanup,primaryFailure);
    }
  });
}
const [dawn,destination,sourceRoot,origin,child]=process.argv.slice(2);
if(child==='child')await run(dawn,destination,sourceRoot,origin);
else{
  assert.ok(dawn&&destination&&sourceRoot&&origin,'Dawn, output, source checkout, HTTPS point origin required');
  const out=resolve(destination);await mkdir(out);const logs={stdout:[],stderr:[]};
  const result=await runOwnedProcess(process.execPath,[fileURLToPath(import.meta.url),resolve(dawn),join(out,'probe'),resolve(sourceRoot),origin,'child'],
    {deadlineMs:process.env.AIR_LOCAL_EMITTER_DEMAND_RHI==='1'||process.env.AIR_ROCKET_SPECULAR_RETAINED_PAIR==='1'||process.env.AIR_ROCKET_SUN_SWEEP==='1'?900000:process.env.AIR_ROCKET_SOURCE_MIGRATION==='1'||process.env.AIR_ROCKET_PAIR_BOOTSTRAP==='1'?900000:480000,onOutput(name,data){logs[name].push(data);}});
  for(const[name,parts]of Object.entries(logs))await writeFile(join(out,name+'.log'),Buffer.concat(parts));
  await writeFile(join(out,'owner.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));if(!result.passed)process.exitCode=1;
}
