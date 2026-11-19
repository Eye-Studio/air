/**
 * QA launcher: isolated donor-harness overlay enabling gpuStagePerf=direct on
 * CURRENT-main sourceRoot for the resident budget-on Sun0 sweep.
 * No product edits. Default is prepare/smoke/command only; does not start
 * browsers/servers/GPU. Fail-closed on donor search-marker or production
 * stage-profiling marker mismatch. Generated overlay files stay under --out.
 */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync,readFileSync,realpathSync,statSync} from 'node:fs';
import {mkdir,writeFile} from 'node:fs/promises';
import {isAbsolute,join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';

const WORKTREE=fileURLToPath(new URL('..',import.meta.url));
const DEFAULT_DONOR='C:/Users/f-sai/.codex/worktrees/packed-light-shadow-release/gl';
const DEFAULT_DAWN=join(DEFAULT_DONOR,'.air-agents/dawn-node-062/node_modules/webgpu/index.js');
const DEFAULT_ORIGIN='https://localhost:4196';
const OWNER_DEADLINE_MS=480_000;
/** Historical canonical-ground readiness under same owner (docs/rocket-canonical-ground-profile-2026-11-15.md). */
const HISTORICAL_READY_MS=455_907;
const REQUIRED_STEADY_PASS='RocketCapture/steady/pro-atmosphere';

/** Exact donor hardcode at tools/rocket-rhi-frame-gpu.mjs ~917. */
export const DONOR_SEARCH_MARKER="location:{search:'?framePerf=1&gpuPassPerf=1',hostname:'localhost'}";
export const DIRECT_STAGE_SEARCH_REPLACEMENT="location:{search:'?framePerf=1&gpuPassPerf=1&gpuStagePerf=direct',hostname:'localhost'}";
export const DIRECT_STAGE_QUERY='?framePerf=1&gpuPassPerf=1&gpuStagePerf=direct';
export const DIRECT_STAGE_LABELS=Object.freeze([
  'direct-stage-directPrepare',
  'direct-stage-directLighting',
  'direct-stage-directSolarVisibility',
  'direct-stage-directSolarLighting',
  'direct-stage-directCompose',
]);

/** Matched grouped (non-stage) baseline from budget-on Sun0 harness probe. */
export const MATCHED_GROUPED_BASELINE=Object.freeze({
  probe:'.air-agents/main-rhi-sun-sweep-budget-20261119/probe/',
  twinResident:'.air-agents/main-rhi-sun-sweep-resident-20261119/probe/',
  budget:1e-4,
  adapter:'NVIDIA RTX 3060 Ti / D3D12 32.0.16.2114',
  warm:4,
  measure:16,
  resolution:{width:512,height:320},
  searchAtCapture:'?framePerf=1&gpuPassPerf=1',
  mediansMs:Object.freeze({
    sun0Ground:{frame:3.01,atmosphere:0.20},
    sun0Horizon:{frame:133.10,atmosphere:66.62},
  }),
  hdr:'hdr-sun-0-{ground,horizon}.json raw.canonicalSha256===raw.candidateSha256; failedComponents:0',
  scope:'Grouped pass timestamps (transport aggregate), not per-stage direct-* labels. Stage overlay is additive QA; expect splitter overhead vs these medians.',
  evidenceDoc:'docs/rocket-main-atmosphere-witness-2026-11-19.md',
});

const MAIN_SOURCE_PINS=Object.freeze([
  'rhi/webgpu.js',
  'rhi/webgpu-pro-pipelines.js',
  'rhi/webgpu-device-session.js',
  'rhi/webgpu-glass-transport.js',
  'shaders/webgpu/ray-atmosphere.js',
  'shaders/webgpu/ray-pass-manifest.js',
  'shaders/webgpu.js',
  'engine/game/rocket-mission-spec.mjs',
  'env/browser/app.js',
]);

const SCENE_DEPS=Object.freeze([
  'assets/world/terrain/global/relief-10min.airdem',
  'assets/world/terrain/global/tiles-60s/manifest.json',
  'assets/world/terrain/copernicus-dem-30m',
]);

const RESIDENT_BUDGET_SUN_SWEEP_ENV=Object.freeze({
  AIR_ROCKET_SUN_SWEEP:'1',
  AIR_ROCKET_ATMOSPHERE_BUDGET:'1',
  AIR_ROCKET_CAMERA_RESIDENCY:'1',
});

const sha256=bytes=>createHash('sha256').update(bytes).digest('hex');
const readText=path=>readFileSync(path,'utf8');
const norm=path=>resolve(path).replaceAll('\\','/');

function requireAbsExisting(label,path,{file=false,dir=false}={}){
  assert.ok(typeof path==='string'&&path.length>0,`${label} required`);
  assert.ok(isAbsolute(path),`${label} must be absolute: ${path}`);
  assert.ok(existsSync(path),`${label} missing: ${path}`);
  const st=statSync(path);
  if(file)assert.ok(st.isFile(),`${label} must be a file`);
  if(dir)assert.ok(st.isDirectory(),`${label} must be a directory`);
  return realpathSync(path);
}

function parseArgs(argv){
  const out={mode:'prepare',main:WORKTREE,donor:DEFAULT_DONOR,dawn:DEFAULT_DAWN,origin:DEFAULT_ORIGIN,destination:null};
  const rest=[];
  for(let i=0;i<argv.length;i++){
    const a=argv[i];
    if(a==='--main')out.main=argv[++i];
    else if(a==='--donor')out.donor=argv[++i];
    else if(a==='--dawn')out.dawn=argv[++i];
    else if(a==='--origin')out.origin=argv[++i];
    else if(a==='--out')out.destination=argv[++i];
    else if(a==='--help'||a==='-h')out.mode='help';
    else rest.push(a);
  }
  if(rest[0]&&['prepare','smoke','command','gpu','help'].includes(rest[0]))out.mode=rest.shift();
  assert.deepEqual(rest,[],'Unexpected argv; use prepare|smoke|command|gpu and optional --main/--donor/--dawn/--origin/--out');
  return out;
}

function pinSources(root){
  return MAIN_SOURCE_PINS.map(relative=>{
    const path=join(root,relative);
    assert.ok(existsSync(path),`Main source pin missing under sourceRoot: ${relative}`);
    const bytes=readFileSync(path);
    return {relative,path:norm(path),bytes:bytes.length,sha256:sha256(bytes)};
  });
}

function capabilityProbe(mainRoot){
  const webgpu=readText(join(mainRoot,'rhi/webgpu.js'));
  const device=readText(join(mainRoot,'rhi/webgpu-device-session.js'));
  const glass=readText(join(mainRoot,'rhi/webgpu-glass-transport.js'));
  return {
    framePerfGate:/params\.get\('framePerf'\)\s*===\s*'1'/.test(webgpu),
    gpuPassPerfGate:/params\.get\('gpuPassPerf'\)\s*===\s*'1'/.test(webgpu),
    gpuStagePerfDirectGate:/params\.get\('gpuStagePerf'\)\s*===\s*label/.test(glass)
      &&/framePerfPassLimit/.test(webgpu)
      &&/\['direct',\s*'glass',\s*'specular'\]/.test(webgpu),
    timestampQueryFeature:/timestamp-query/.test(webgpu)&&/timestamp-query/.test(device),
    getFrameGpuTimingStatus:/getFrameGpuTimingStatus\s*\(/.test(webgpu),
    directStageLabels:DIRECT_STAGE_LABELS.slice(),
    directStageQuery:DIRECT_STAGE_QUERY,
    requiredSteadyPassLabel:REQUIRED_STEADY_PASS,
    scope:'Source-level capability presence on CURRENT-main RHI; not a live adapter.features proof.',
  };
}

function sceneDependencyStatus(mainRoot,donorRoot){
  return SCENE_DEPS.map(relative=>({
    relative,
    main:existsSync(join(mainRoot,relative)),
    donor:existsSync(join(donorRoot,relative)),
  }));
}

function compareAgainstDonor(mainPins,donorRoot){
  return mainPins.map(pin=>{
    const donorPath=join(donorRoot,pin.relative);
    if(!existsSync(donorPath))return {...pin,donorPresent:false,identicalToDonor:false};
    const donorSha=sha256(readFileSync(donorPath));
    return {...pin,donorPresent:true,donorSha256:donorSha,identicalToDonor:donorSha===pin.sha256};
  });
}

/** Fail-closed pure transform of donor harness source. */
export function applyDirectStageSearchOverlay(source,{marker=DONOR_SEARCH_MARKER,replacement=DIRECT_STAGE_SEARCH_REPLACEMENT}={}){
  assert.equal(typeof source,'string','Donor harness source must be a string');
  assert.ok(!source.includes("gpuStagePerf=direct"),
    'Fail-closed: donor harness already mentions gpuStagePerf=direct; refuse ambiguous overlay');
  const parts=source.split(marker);
  assert.equal(parts.length,2,
    `Fail-closed: donor search marker must appear exactly once (found ${parts.length-1}). Expected: ${marker}`);
  return parts[0]+replacement+parts[1];
}

/** Fail-closed production markers that activate per-stage Direct timing. */
export function assertProductionDirectStageMarkers(mainRoot){
  const glass=readText(join(mainRoot,'rhi/webgpu-glass-transport.js'));
  const webgpu=readText(join(mainRoot,'rhi/webgpu.js'));
  const manifest=readText(join(mainRoot,'shaders/webgpu/ray-pass-manifest.js'));
  assert.match(glass,/function stageProfilingRequested\(label\)/);
  assert.match(glass,/params\.get\('framePerf'\)\s*===\s*'1'/);
  assert.match(glass,/params\.get\('gpuPassPerf'\)\s*===\s*'1'/);
  assert.match(glass,/params\.get\('gpuStagePerf'\)\s*===\s*label/);
  assert.match(glass,/\$\{label\}-stage-\$\{stage\.id\}/);
  assert.match(webgpu,/function framePerfPassLimit/);
  assert.match(webgpu,/\['direct',\s*'glass',\s*'specular'\]/);
  assert.match(manifest,/id:\s*'directPrepare'/);
  assert.match(manifest,/id:\s*'directSolarVisibility'/);
  assert.match(manifest,/id:\s*'directCompose'/);
  return {
    glassTransport:'rhi/webgpu-glass-transport.js stageProfilingRequested(label)+direct-stage-${id}',
    passLimit:'rhi/webgpu.js framePerfPassLimit → 240 when framePerf+gpuPassPerf+gpuStagePerf∈{direct,glass,specular}',
    stages:DIRECT_STAGE_LABELS.slice(),
  };
}

/** Narrow NODE_OPTIONS for overlay parent+owned-child only (no process.env mutation). */
export function buildDirectStageOwnedChildNodeOptions(preloadPath){
  const abs=requireAbsExisting('direct-stage owned-child preload',preloadPath,{file:true});
  const importSpec=pathToFileURL(abs).href;
  assert.ok(!/\s/.test(importSpec),'preload import spec must be whitespace-free (use file: URL)');
  return `--use-system-ca --import ${importSpec}`;
}

export function buildDirectStageOverlayFiles({donorHref,donorSha256,marker=DONOR_SEARCH_MARKER,replacement=DIRECT_STAGE_SEARCH_REPLACEMENT}){
  assert.ok(typeof donorHref==='string'&&donorHref.startsWith('file:'),'donorHref must be file: URL');
  assert.ok(/^[0-9a-f]{64}$/.test(donorSha256),'donorSha256 required');
  const hook=`/**
 * Generated QA-only Node module hook. Do not import from product code.
 * Transforms donor rocket-rhi-frame-gpu.mjs search hardcode while preserving
 * the donor file URL so relative imports and import.meta.url stay donor-rooted.
 * Parent and owned child both load this hook via inherited --import preload.
 */
import {createHash} from 'node:crypto';
let config=null;
export async function initialize(data){
  config=data;
  if(!config?.donorHref||!config?.marker||!config?.replacement||!config?.donorSha256){
    throw new Error('direct-stage hook missing donorHref/marker/replacement/donorSha256');
  }
}
export async function load(url,context,nextLoad){
  const result=await nextLoad(url,context);
  if(!config||url!==config.donorHref)return result;
  const raw=result.source;
  const text=typeof raw==='string'?raw:Buffer.from(raw).toString('utf8');
  const actualSha=createHash('sha256').update(text).digest('hex');
  if(actualSha!==config.donorSha256){
    throw new Error('Fail-closed overlay: donor source sha256 mismatch (parent/child hash guard)');
  }
  const parts=text.split(config.marker);
  if(parts.length!==2){
    throw new Error('Fail-closed overlay: donor search marker count='+(parts.length-1));
  }
  if(text.includes('gpuStagePerf=direct')){
    throw new Error('Fail-closed overlay: donor already contains gpuStagePerf=direct');
  }
  const source=parts[0]+config.replacement+parts[1];
  return {format:result.format||'module',shortCircuit:true,source};
}
`;
  const preload=`/**
 * Generated QA-only owned-child preload. Register the donor search overlay hook
 * before entry. Intended only via narrowly scoped NODE_OPTIONS --import so the
 * donor runOwnedProcess child (real donor path, empty execArgv) inherits it.
 * Preserves --use-system-ca in the same NODE_OPTIONS string; never mutates globals.
 */
import {register} from 'node:module';
import {pathToFileURL} from 'node:url';
import {fileURLToPath} from 'node:url';

const donorHref=${JSON.stringify(donorHref)};
const marker=${JSON.stringify(marker)};
const replacement=${JSON.stringify(replacement)};
const donorSha256=${JSON.stringify(donorSha256)};
const hookUrl=pathToFileURL(fileURLToPath(new URL('./direct-stage-transform-hook.mjs',import.meta.url)));
register(hookUrl,{data:{donorHref,marker,replacement,donorSha256}});
`;
  const runner=`/**
 * Generated QA-only donor runner. Requires inherited --import preload (see
 * buildDirectStageOwnedChildNodeOptions). Loads the real donor harness by
 * absolute file URL so helpers/import.meta.url stay donor-relative. Does not
 * register the hook here: supervisor-only register() misses the owned child.
 */
const donorHref=${JSON.stringify(donorHref)};
await import(donorHref);
`;
  return {
    'direct-stage-transform-hook.mjs':hook,
    'direct-stage-owned-child-preload.mjs':preload,
    'rocket-rhi-frame-gpu-direct-stage.mjs':runner,
  };
}

export async function writeDirectStageOverlay({donorHarness,destination}){
  const absDonor=requireAbsExisting('donor harness',donorHarness,{file:true});
  const absOut=resolve(destination);
  assert.ok(isAbsolute(absOut),'overlay destination must be absolute');
  const donorTools=norm(join(absDonor,'..'));
  assert.ok(norm(absOut)!==norm(absDonor),
    'Refuse overwriting donor harness path');
  assert.ok(!norm(absOut).startsWith(donorTools+'/'),
    'Refuse writing overlay into donor tools tree');
  const source=readText(absDonor);
  const patched=applyDirectStageSearchOverlay(source);
  assert.ok(patched.includes(DIRECT_STAGE_QUERY),'Patched source must contain direct-stage query');
  assert.ok(!patched.includes(DONOR_SEARCH_MARKER)||patched.includes(DIRECT_STAGE_SEARCH_REPLACEMENT));
  const donorSha=sha256(Buffer.from(source,'utf8'));
  const donorHref=pathToFileURL(absDonor).href;
  const files=buildDirectStageOverlayFiles({donorHref,donorSha256:donorSha});
  await mkdir(absOut,{recursive:true});
  const written=[];
  for(const [name,contents] of Object.entries(files)){
    const path=join(absOut,name);
    await writeFile(path,contents,'utf8');
    written.push({
      relative:name,
      path:norm(path),
      bytes:Buffer.byteLength(contents),
      sha256:sha256(Buffer.from(contents,'utf8')),
    });
  }
  const preloadPath=join(absOut,'direct-stage-owned-child-preload.mjs');
  const nodeOptions=buildDirectStageOwnedChildNodeOptions(preloadPath);
  const manifest={
    schema:1,
    kind:'rocket-main-direct-stage-overlay',
    synthetic:false,
    donorHarness:norm(absDonor),
    donorSha256:donorSha,
    donorHref,
    marker:DONOR_SEARCH_MARKER,
    replacement:DIRECT_STAGE_SEARCH_REPLACEMENT,
    query:DIRECT_STAGE_QUERY,
    expectedLabels:DIRECT_STAGE_LABELS.slice(),
    ownedChildStrategy:'inherited-NODE_OPTIONS --import preload (donor spawns real file, empty execArgv)',
    nodeOptions,
    files:written,
    isolation:'Generated under destination only; donor bytes unread-mutated; product tree untouched; NODE_OPTIONS scoped to launcher spawn env only',
  };
  const manifestPath=join(absOut,'overlay-manifest.json');
  const manifestBytes=Buffer.from(JSON.stringify(manifest,null,2));
  await writeFile(manifestPath,manifestBytes);
  return {
    destination:norm(absOut),
    runner:norm(join(absOut,'rocket-rhi-frame-gpu-direct-stage.mjs')),
    hook:norm(join(absOut,'direct-stage-transform-hook.mjs')),
    preload:norm(preloadPath),
    nodeOptions,
    manifest:norm(manifestPath),
    donorSha256:donorSha,
    patchedPreviewSha256:sha256(Buffer.from(patched,'utf8')),
    files:written,
  };
}

export function prepareRocketMainRhiTiming(options={}){
  const mainRoot=requireAbsExisting('main sourceRoot',options.main??WORKTREE,{dir:true});
  const donorRoot=requireAbsExisting('donor root',options.donor??DEFAULT_DONOR,{dir:true});
  assert.ok(norm(mainRoot)!==norm(donorRoot),
    'Refuse mixed roots: absolute CURRENT-main sourceRoot must not equal donor product root');
  assert.ok(existsSync(join(mainRoot,'rhi/webgpu.js'))&&existsSync(join(mainRoot,'shaders/webgpu/ray-atmosphere.js')),
    'Main sourceRoot must contain product renderer/WGSL');

  const harness=requireAbsExisting('donor harness',join(donorRoot,'tools/rocket-rhi-frame-gpu.mjs'),{file:true});
  assert.ok(!existsSync(join(mainRoot,'tools/rocket-rhi-frame-gpu.mjs')),
    'Expected main to lack tools/rocket-rhi-frame-gpu.mjs; use donor harness explicitly');
  const dawn=requireAbsExisting('dawn module',options.dawn??DEFAULT_DAWN,{file:true});
  const origin=options.origin??DEFAULT_ORIGIN;
  const originUrl=new URL(origin);
  assert.equal(originUrl.protocol,'https:');
  assert.ok(['localhost','127.0.0.1'].includes(originUrl.hostname),'Loopback HTTPS point origin required');
  assert.ok(!originUrl.username&&!originUrl.password&&originUrl.pathname==='/'&&!originUrl.search&&!originUrl.hash,
    'HTTPS point origin must be bare https host with optional port');

  const destination=resolve(options.destination??join(mainRoot,'.air-agents/rocket-main-direct-stage-profile-prepare'));
  assert.ok(isAbsolute(destination),'output must be absolute');
  const gpuDestination=options.destination
    ?resolve(join(destination,'gpu'))
    :resolve(join(mainRoot,'.air-agents/rocket-main-direct-stage-profile-gpu'));
  const overlayDestination=resolve(join(destination,'overlay'));

  const donorSource=readText(harness);
  applyDirectStageSearchOverlay(donorSource); // fail closed before writing
  const productionMarkers=assertProductionDirectStageMarkers(mainRoot);

  const mainPins=pinSources(mainRoot);
  const vsDonor=compareAgainstDonor(mainPins,donorRoot);
  const diverged=vsDonor.filter(x=>x.donorPresent&&!x.identicalToDonor).map(x=>x.relative);
  const capabilities=capabilityProbe(mainRoot);
  assert.equal(capabilities.gpuStagePerfDirectGate,true,'Main must expose gpuStagePerf=direct activation gates');
  const sceneDeps=sceneDependencyStatus(mainRoot,donorRoot);
  const missingMainScene=sceneDeps.filter(x=>!x.main).map(x=>x.relative);

  const resolution={
    harnessProcessFile:{path:norm(harness),role:'donor ESM entry; helpers/fixture builders resolve relative to donor'},
    overlayRunner:{role:'QA-only Node hook runner; patches search to gpuStagePerf=direct without editing donor/product'},
    rendererWgslAssets:{sourceRoot:norm(mainRoot),role:'loadHeadlessRhiHost(sourceRoot) + local asset fetch; never donor product tree'},
    sceneInput:{
      builderImports:'donor tools/helpers/rocket-pad-profile-fixture.mjs (harness-relative)',
      pointFetchOrigin:originUrl.href,
      authoredPose:'ROCKET_SITE pad / Sun0 sweeps inside harness',
      role:'Point/terrain bytes come from origin + main assets; builder code is donor-owned QA',
    },
    capabilities,
    productionMarkers,
  };

  const timeoutRisk={
    ownerDeadlineMs:OWNER_DEADLINE_MS,
    historicalReadyMs:HISTORICAL_READY_MS,
    willLikelyTimeout:HISTORICAL_READY_MS>=OWNER_DEADLINE_MS-30_000,
    evidence:'docs/rocket-canonical-ground-profile-2026-11-15.md readiness 455.907s vs owner 480s; docs/rocket-atmosphere-profiler-startup-2026-11-13.md SIGKILL at 480s',
  };

  const gpuGates={
    dawnPresent:true,
    donorHarnessPresent:true,
    mainSourcePinned:true,
    directStageOverlayRequired:true,
    mainDivergesFromDonorOnRenderer:diverged.length>0,
    sceneDepsCompleteOnMain:missingMainScene.length===0,
    pointOriginStartedByThisTool:false,
    browsersForbidden:true,
    serversForbidden:true,
    preferInFrameTimestampsOverTextureDump:true,
    requiredSteadyPassLabel:REQUIRED_STEADY_PASS,
    residentBudgetSunSweepEnv:RESIDENT_BUDGET_SUN_SWEEP_ENV,
    timeoutRisk,
    gpuAllowed:false,
    gpuBlockReasons:[
      process.env.AIR_ROCKET_MAIN_RHI_TIMING_GPU==='1'
        ?''
        :'GPU requires coordinator approval + AIR_ROCKET_MAIN_RHI_TIMING_GPU=1',
      timeoutRisk.willLikelyTimeout?'Historical full-Rocket readiness ~456s against 480s owner deadline → refuse launch here':'',
      missingMainScene.length?`Missing main scene deps: ${missingMainScene.join(', ')}`:'',
      'HTTPS point origin must already be coordinator-owned; this tool does not start servers',
      'gpuAllowed stays false until timeout risk and scene/origin gates clear',
    ].filter(Boolean),
  };

  const originHref=originUrl.href.replace(/\/$/,'');
  // Overlay runner path filled after async write in prepareAsync; sync prepare returns placeholder plan.
  const overlayPlan={
    destination:norm(overlayDestination),
    runner:norm(join(overlayDestination,'rocket-rhi-frame-gpu-direct-stage.mjs')),
    preload:norm(join(overlayDestination,'direct-stage-owned-child-preload.mjs')),
    marker:DONOR_SEARCH_MARKER,
    replacement:DIRECT_STAGE_SEARCH_REPLACEMENT,
    query:DIRECT_STAGE_QUERY,
    // Filled after writeDirectStageOverlay; placeholder keeps --use-system-ca explicit.
    nodeOptions:'--use-system-ca',
  };

  const argv=[
    'node',
    overlayPlan.runner,
    norm(dawn),
    norm(gpuDestination),
    norm(mainRoot),
    originHref,
  ];
  const env={
    NODE_OPTIONS:overlayPlan.nodeOptions,
    ...RESIDENT_BUDGET_SUN_SWEEP_ENV,
    preferred:'Owned-child-inherited --import preload injects ?framePerf=1&gpuPassPerf=1&gpuStagePerf=direct while preserving --use-system-ca. Env enables resident budget-on Sun0 sweep. Compare stage labels/sums to MATCHED_GROUPED_BASELINE; HDR via harness hdr-sun-0-*.json. Optional AIR_ROCKET_PROFILE_PASSES=1 labels RocketCapture/*/pro-atmosphere.',
  };
  const quoteShell=(value)=>/[\\s:]/.test(value)?JSON.stringify(value):value;
  const command=[
    `NODE_OPTIONS=${quoteShell(env.NODE_OPTIONS)}`,
    'AIR_ROCKET_SUN_SWEEP=1',
    'AIR_ROCKET_ATMOSPHERE_BUDGET=1',
    'AIR_ROCKET_CAMERA_RESIDENCY=1',
    ...argv.map(x=>/[\\s:]/.test(x)?`"${x}"`:x),
  ].join(' ');

  return {
    schema:2,
    kind:'rocket-main-direct-stage-profile-prepare',
    synthetic:false,
    workload:'resident-budget-sun0-direct-stage-overlay',
    mainSourceRoot:norm(mainRoot),
    donorRoot:norm(donorRoot),
    dawn:norm(dawn),
    origin:originHref,
    destination:norm(destination),
    gpuDestination:norm(gpuDestination),
    overlay:overlayPlan,
    matchedGroupedBaseline:MATCHED_GROUPED_BASELINE,
    validation:{
      hdr:'After authorized GPU: require hdr-sun-0-ground.json and hdr-sun-0-horizon.json PASS with raw.canonicalSha256===raw.candidateSha256 (same as budget grouped probe). Stage overlay must not change HDR bytes.',
      timingOverhead:'Grouped baseline frame/atmo medians are without gpuStagePerf. Stage mode splits Direct into per-stage passes; sum of direct-stage-* labels plus unchanged passes is not guaranteed equal to grouped direct-* aggregate — treat delta as instrumentation overhead, not a win/loss.',
      labels:`Expect gpuPassMs keys among ${DIRECT_STAGE_LABELS.join(', ')} with gpuPassTruncated===false (240-slot capacity). Missing labels or truncation invalidate stage attribution.`,
    },
    mainPins:vsDonor,
    divergedFromDonor:diverged,
    sceneDeps,
    resolution,
    gpuGates,
    argv,
    env,
    command,
    scope:'Tools-only QA prepare for CURRENT-main Rocket Direct per-stage timing via isolated donor overlay. Not GPU/visual/FPS acceptance.',
  };
}

export async function prepareRocketMainDirectStageProfile(options={}){
  const receipt=prepareRocketMainRhiTiming(options);
  const overlay=await writeDirectStageOverlay({
    donorHarness:join(receipt.donorRoot,'tools/rocket-rhi-frame-gpu.mjs'),
    destination:receipt.overlay.destination,
  });
  receipt.overlay={...receipt.overlay,...overlay};
  receipt.argv[1]=overlay.runner;
  receipt.env={...receipt.env,NODE_OPTIONS:overlay.nodeOptions};
  const quoteShell=(value)=>/[\\s:]/.test(value)?JSON.stringify(value):value;
  receipt.command=[
    `NODE_OPTIONS=${quoteShell(overlay.nodeOptions)}`,
    'AIR_ROCKET_SUN_SWEEP=1',
    'AIR_ROCKET_ATMOSPHERE_BUDGET=1',
    'AIR_ROCKET_CAMERA_RESIDENCY=1',
    ...receipt.argv.map(x=>/[\\s:]/.test(x)?`"${x}"`:x),
  ].join(' ');
  await mkdir(receipt.destination,{recursive:true});
  const file=join(receipt.destination,'prepare.json');
  await writeFile(file,JSON.stringify(receipt,null,2));
  receipt.prepare=norm(file);
  return receipt;
}

function printHelp(){
  console.log(`Usage:
  node tools/rocket-main-rhi-timing.mjs prepare [--main ABS] [--donor ABS] [--dawn ABS] [--origin https://localhost:4196] [--out ABS]
  node tools/rocket-main-rhi-timing.mjs smoke ...
  node tools/rocket-main-rhi-timing.mjs command ...
  node tools/rocket-main-rhi-timing.mjs gpu ...   # refused unless gates + AIR_ROCKET_MAIN_RHI_TIMING_GPU=1

Writes an isolated donor overlay that rewrites the ~917 search hardcode to
${DIRECT_STAGE_QUERY} via an inherited --import preload + load hook so the
donor owned child (real donor path, empty execArgv) also sees the transform.
Preserves NODE_OPTIONS --use-system-ca; donor/product files unchanged.
Default main sourceRoot = this worktree. Smoke validates markers/overlay without GPU.`);
}

async function main(){
  const args=parseArgs(process.argv.slice(2));
  if(args.mode==='help'){printHelp();return;}
  if(args.mode==='prepare'||args.mode==='smoke'||args.mode==='command'||args.mode==='gpu'){
    const receipt=await prepareRocketMainDirectStageProfile(args);
    if(args.mode==='command'){
      console.log(receipt.command);
      return;
    }
    if(args.mode==='prepare'||args.mode==='smoke'){
      console.log(JSON.stringify({
        passed:true,
        mode:args.mode,
        prepare:receipt.prepare,
        mainSourceRoot:receipt.mainSourceRoot,
        overlayRunner:receipt.overlay.runner,
        overlayManifest:receipt.overlay.manifest,
        donorSha256:receipt.overlay.donorSha256,
        query:DIRECT_STAGE_QUERY,
        matchedGroupedBaseline:MATCHED_GROUPED_BASELINE.mediansMs,
        gpuAllowed:receipt.gpuGates.gpuAllowed,
        gpuBlockReasons:receipt.gpuGates.gpuBlockReasons,
        command:receipt.command,
        smokeOnly:args.mode==='smoke',
      },null,2));
      return;
    }
    if(args.mode==='gpu'){
      assert.equal(process.env.AIR_ROCKET_MAIN_RHI_TIMING_GPU,'1',
        'GPU mode requires AIR_ROCKET_MAIN_RHI_TIMING_GPU=1');
      assert.equal(receipt.gpuGates.gpuAllowed,true,
        `GPU refused: ${receipt.gpuGates.gpuBlockReasons.join('; ')}`);
      const result=spawnSync(process.execPath,receipt.argv.slice(1),{
        env:{
          ...process.env,
          NODE_OPTIONS:receipt.env.NODE_OPTIONS,
          AIR_ROCKET_SUN_SWEEP:RESIDENT_BUDGET_SUN_SWEEP_ENV.AIR_ROCKET_SUN_SWEEP,
          AIR_ROCKET_ATMOSPHERE_BUDGET:RESIDENT_BUDGET_SUN_SWEEP_ENV.AIR_ROCKET_ATMOSPHERE_BUDGET,
          AIR_ROCKET_CAMERA_RESIDENCY:RESIDENT_BUDGET_SUN_SWEEP_ENV.AIR_ROCKET_CAMERA_RESIDENCY,
        },
        stdio:'inherit',windowsHide:true,
      });
      process.exitCode=result.status??1;
      return;
    }
  }
  throw Error(`Unknown mode ${args.mode}`);
}

if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)await main();
