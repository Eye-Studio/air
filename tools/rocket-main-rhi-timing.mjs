/**
 * QA launcher: donor full-Rocket harness + absolute CURRENT-main product sourceRoot.
 * Alternative to incomplete pad texture-pin capture. Default is prepare/command only.
 * Does not start browsers/servers, does not edit product, does not commit.
 * GPU launch is fail-closed when historical 480s owner deadline would time out
 * or when scene/point dependencies are absent.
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

const MAIN_SOURCE_PINS=Object.freeze([
  'rhi/webgpu.js',
  'rhi/webgpu-pro-pipelines.js',
  'rhi/webgpu-device-session.js',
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
  if(rest[0]&&['prepare','command','gpu','help'].includes(rest[0]))out.mode=rest.shift();
  assert.deepEqual(rest,[],'Unexpected argv; use prepare|command|gpu and optional --main/--donor/--dawn/--origin/--out');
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
  return {
    framePerfGate:/params\.get\('framePerf'\)\s*===\s*'1'/.test(webgpu),
    gpuPassPerfGate:/params\.get\('gpuPassPerf'\)\s*===\s*'1'/.test(webgpu),
    timestampQueryFeature:/timestamp-query/.test(webgpu)&&/timestamp-query/.test(device),
    getFrameGpuTimingStatus:/getFrameGpuTimingStatus\s*\(/.test(webgpu),
    harnessInjectsPerfSearch:true,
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

  const destination=resolve(options.destination??join(mainRoot,'.air-agents/rocket-main-rhi-timing-prepare'));
  assert.ok(isAbsolute(destination),'output must be absolute');
  const gpuDestination=options.destination
    ?destination
    :resolve(join(mainRoot,'.air-agents/rocket-main-rhi-timing-gpu'));

  const mainPins=pinSources(mainRoot);
  const vsDonor=compareAgainstDonor(mainPins,donorRoot);
  const diverged=vsDonor.filter(x=>x.donorPresent&&!x.identicalToDonor).map(x=>x.relative);
  const capabilities=capabilityProbe(mainRoot);
  const sceneDeps=sceneDependencyStatus(mainRoot,donorRoot);
  const missingMainScene=sceneDeps.filter(x=>!x.main).map(x=>x.relative);

  const resolution={
    harnessProcessFile:{path:norm(harness),role:'donor ESM entry; helpers/fixture builders resolve relative to donor'},
    rendererWgslAssets:{sourceRoot:norm(mainRoot),role:'loadHeadlessRhiHost(sourceRoot) + local asset fetch; never donor product tree'},
    sceneInput:{
      builderImports:'donor tools/helpers/rocket-pad-profile-fixture.mjs (harness-relative)',
      pointFetchOrigin:originUrl.href,
      authoredPose:'ROCKET_SITE pad / Sun0 sweeps inside harness',
      role:'Point/terrain bytes come from origin + main assets; builder code is donor-owned QA',
    },
    capabilities,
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
    mainDivergesFromDonorOnRenderer:diverged.length>0,
    sceneDepsCompleteOnMain:missingMainScene.length===0,
    pointOriginStartedByThisTool:false,
    browsersForbidden:true,
    serversForbidden:true,
    preferInFrameTimestampsOverTextureDump:true,
    requiredSteadyPassLabel:REQUIRED_STEADY_PASS,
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
  const argv=[
    'node',
    norm(harness),
    norm(dawn),
    norm(gpuDestination),
    norm(mainRoot),
    originHref,
  ];
  const env={
    NODE_OPTIONS:'--use-system-ca',
    preferred:'Default harness already injects ?framePerf=1&gpuPassPerf=1 for in-frame pass timestamps including pro-atmosphere. Prefer that over pad texture dumps. Optional AIR_ROCKET_PROFILE_PASSES=1 labels RocketCapture/*/pro-atmosphere. Avoid AIR_ROCKET_PROFILE_CAPTURE unless a live Nsight release protocol is owned (historically timed out).',
  };
  const command=[
    'NODE_OPTIONS=--use-system-ca',
    ...argv.map(x=>/[\\s:]/.test(x)?`"${x}"`:x),
  ].join(' ');

  return {
    schema:1,
    kind:'rocket-main-rhi-timing-prepare',
    synthetic:false,
    workload:'full-rocket-donor-harness-with-main-sourceRoot',
    mainSourceRoot:norm(mainRoot),
    donorRoot:norm(donorRoot),
    dawn:norm(dawn),
    origin:originHref,
    destination:norm(destination),
    gpuDestination:norm(gpuDestination),
    mainPins:vsDonor,
    divergedFromDonor:diverged,
    sceneDeps,
    resolution,
    gpuGates,
    argv,
    env,
    command,
    scope:'Tools-only QA prepare for CURRENT-main Rocket full-RHI timing via donor harness. Not GPU/visual/FPS acceptance.',
  };
}

async function writePrepare(receipt){
  await mkdir(receipt.destination,{recursive:true});
  const file=join(receipt.destination,'prepare.json');
  await writeFile(file,JSON.stringify(receipt,null,2));
  return file;
}

function printHelp(){
  console.log(`Usage:
  node tools/rocket-main-rhi-timing.mjs prepare [--main ABS] [--donor ABS] [--dawn ABS] [--origin https://localhost:4196] [--out ABS]
  node tools/rocket-main-rhi-timing.mjs command ...
  node tools/rocket-main-rhi-timing.mjs gpu ...   # refused unless gates + AIR_ROCKET_MAIN_RHI_TIMING_GPU=1

Default main sourceRoot = this worktree. Donor harness = packed-light-shadow gl/tools/rocket-rhi-frame-gpu.mjs.
Prepare validates absolute source resolution; does not launch GPU/browsers/servers.`);
}

async function main(){
  const args=parseArgs(process.argv.slice(2));
  if(args.mode==='help'){printHelp();return;}
  const receipt=prepareRocketMainRhiTiming(args);
  if(args.mode==='command'){
    console.log(receipt.command);
    return;
  }
  const file=await writePrepare(receipt);
  if(args.mode==='prepare'){
    console.log(JSON.stringify({
      passed:true,
      mode:'prepare',
      prepare:file,
      mainSourceRoot:receipt.mainSourceRoot,
      donorHarness:receipt.argv[1],
      divergedFromDonor:receipt.divergedFromDonor,
      gpuAllowed:receipt.gpuGates.gpuAllowed,
      gpuBlockReasons:receipt.gpuGates.gpuBlockReasons,
      command:receipt.command,
    },null,2));
    return;
  }
  if(args.mode==='gpu'){
    assert.equal(process.env.AIR_ROCKET_MAIN_RHI_TIMING_GPU,'1',
      'GPU mode requires AIR_ROCKET_MAIN_RHI_TIMING_GPU=1');
    assert.equal(receipt.gpuGates.gpuAllowed,true,
      `GPU refused: ${receipt.gpuGates.gpuBlockReasons.join('; ')}`);
    const result=spawnSync(process.execPath,receipt.argv.slice(1),{
      env:{...process.env,NODE_OPTIONS:receipt.env.NODE_OPTIONS},
      stdio:'inherit',windowsHide:true,
    });
    process.exitCode=result.status??1;
    return;
  }
  throw Error(`Unknown mode ${args.mode}`);
}

if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)await main();
