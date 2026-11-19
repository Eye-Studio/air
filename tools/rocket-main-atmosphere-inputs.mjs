/**
 * Fail-closed loader for pinned real Rocket pad atmosphere pass inputs.
 * Does not synthesize G-buffer/uniform defaults. Does not import donor
 * tools/rocket-rhi-frame-gpu.mjs. Isolated pass inputs are not full-frame RHI.
 * Historical synthetic pass median 0.196608ms is not the canonical 348.454912ms.
 */
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {existsSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {isAbsolute,join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {ROCKET_SITE} from '../engine/game/rocket-mission-spec.mjs';

const ROOT=fileURLToPath(new URL('..',import.meta.url));
export const PIN_KIND='rocket-main-atmosphere-pad-inputs';
export const PIN_SCHEMA=1;
export const WIDTH=512,HEIGHT=320;
export const UNIFORM_BYTES=496;
export const HISTORICAL_SUN0_GROUND_MS=348.454912;
export const SYNTHETIC_PASS_MEDIAN_MS=0.196608;
export const DEFAULT_PIN_REL='docs/evidence/rocket-main-atmosphere-pad-inputs-20261119';

/** Pro atmosphere target bindings that must be supplied as real dumps. */
export const ATMOSPHERE_READ_TEXTURES=Object.freeze([
  {binding:0,file:'hit.bin',format:'rgba32float',bytesPerTexel:16},
  {binding:1,file:'normal.bin',format:'rgba16float',bytesPerTexel:8},
  {binding:2,file:'material.bin',format:'rgba16float',bytesPerTexel:8},
  {binding:3,file:'emission.bin',format:'rgba16float',bytesPerTexel:8},
  {binding:9,file:'base.bin',format:'rgba16float',bytesPerTexel:8},
]);

export const ATMOSPHERE_WRITE_BINDING=5;
export const ATMOSPHERE_BINDINGS=Object.freeze([0,1,2,3,5,9]);

export const PAD_POSE_CONTRACT=Object.freeze({
  label:'sun-0-ground',
  sunElevationDeg:0,
  resolution:{width:WIDTH,height:HEIGHT},
  rocketSite:ROCKET_SITE,
  cameraClearanceM:1.7,
  fovDeg:70,
  enableAtmosphere:1,
  atmosphereDensity:1,
  enableSun:1,
  sunIntensity:36,
  autoExposure:false,
  synthetic:false,
  scope:'Pinned real Rocket pad atmosphere inputs for isolated pro-atmosphere pass; not live tab, not synthetic G-buffer.',
});

const sha256=bytes=>createHash('sha256').update(bytes).digest('hex');
const texBytes=texel=>WIDTH*HEIGHT*texel;

export function expectedTextureBytes(format){
  if(format==='rgba32float')return texBytes(16);
  if(format==='rgba16float')return texBytes(8);
  throw Error(`Unsupported atmosphere texture format ${format}`);
}

export function defaultPinRoot(root=ROOT){
  const env=process.env.AIR_ROCKET_MAIN_ATMOSPHERE_INPUTS;
  if(env){
    assert.ok(isAbsolute(env),'AIR_ROCKET_MAIN_ATMOSPHERE_INPUTS must be absolute');
    return env;
  }
  return join(root,DEFAULT_PIN_REL);
}

function rejectSynthetic(manifest){
  assert.equal(manifest?.synthetic,false,'Pinned inputs must declare synthetic:false');
  assert.ok(manifest?.kind===PIN_KIND,'Unexpected pin kind');
  assert.equal(manifest?.schema,PIN_SCHEMA,'Unexpected pin schema');
  assert.ok(manifest?.workload==='real-pad-atmosphere','workload must be real-pad-atmosphere');
  assert.ok(manifest?.relabelSynthetic!==true,'Refuse synthetic-default relabel');
}

function assertPoseContract(manifest){
  const pose=manifest.pose||{};
  assert.equal(pose.label,PAD_POSE_CONTRACT.label);
  assert.equal(pose.sunElevationDeg,0);
  assert.deepEqual(pose.resolution,{width:WIDTH,height:HEIGHT});
  assert.equal(pose.fovDeg,70);
  assert.equal(pose.enableAtmosphere,1);
  assert.equal(manifest.width,WIDTH);
  assert.equal(manifest.height,HEIGHT);
  assert.deepEqual(manifest.atmosphereBindings,ATMOSPHERE_BINDINGS);
}

async function readExact(path,expectedBytes,label){
  assert.ok(existsSync(path),`Missing required atmosphere input ${label}: ${path}`);
  const bytes=await readFile(path);
  assert.equal(bytes.length,expectedBytes,`${label} byte length mismatch`);
  return bytes;
}

/**
 * Load pinned real pad atmosphere uniforms + read textures.
 * Fail closed on absence, size/format mismatch, synthetic markers, or hash drift.
 */
export async function loadPinnedRocketAtmosphereInputs({
  root=ROOT,
  pinRoot=defaultPinRoot(root),
  contracts=null,
}={}){
  assert.ok(isAbsolute(pinRoot),'Absolute pin root required');
  const manifestPath=join(pinRoot,'manifest.json');
  assert.ok(existsSync(manifestPath),
    `Fail-closed: pinned Rocket pad atmosphere inputs absent at ${pinRoot} (need manifest.json + uniform/hit/normal/material/emission/base). Do not fall back to synthetic G-buffer.`);
  const manifest=JSON.parse(await readFile(manifestPath,'utf8'));
  rejectSynthetic(manifest);
  assertPoseContract(manifest);
  if(contracts){
    assert.equal(JSON.stringify(contracts.bindings?.atmosphere),JSON.stringify(ATMOSPHERE_BINDINGS),
      'Pro atmosphere binding contract mismatch');
    const layout=contracts.layouts?.atmosphere;
    assert.ok(Array.isArray(layout),'Pro atmosphere layout contract required');
    for(const tex of ATMOSPHERE_READ_TEXTURES){
      const entry=[...layout].find(e=>e.binding===tex.binding);
      assert.ok(entry?.storageTexture?.format===tex.format,
        `Layout format mismatch binding ${tex.binding}`);
    }
  }

  const uniform=await readExact(join(pinRoot,'uniform.bin'),UNIFORM_BYTES,'uniform.bin');
  const artifacts={
    'manifest.json':{bytes:Buffer.byteLength(JSON.stringify(manifest)),sha256:sha256(Buffer.from(JSON.stringify(manifest)))},
    'uniform.bin':{bytes:uniform.length,sha256:sha256(uniform)},
  };
  if(manifest.artifacts?.['uniform.bin']?.sha256)
    assert.equal(artifacts['uniform.bin'].sha256,manifest.artifacts['uniform.bin'].sha256,'SHA mismatch uniform.bin');
  const textures=[];
  for(const tex of ATMOSPHERE_READ_TEXTURES){
    const expected=expectedTextureBytes(tex.format);
    const data=await readExact(join(pinRoot,tex.file),expected,tex.file);
    const record={bytes:data.length,sha256:sha256(data),format:tex.format,binding:tex.binding};
    artifacts[tex.file]=record;
    if(manifest.artifacts?.[tex.file]?.sha256)
      assert.equal(record.sha256,manifest.artifacts[tex.file].sha256,`SHA mismatch ${tex.file}`);
    textures.push({
      binding:tex.binding,
      file:tex.file,
      format:tex.format,
      bytesPerRow:WIDTH*tex.bytesPerTexel,
      width:WIDTH,
      height:HEIGHT,
      data,
      sha256:record.sha256,
    });
  }

  return {
    kind:PIN_KIND,
    schema:PIN_SCHEMA,
    pinRoot,
    synthetic:false,
    workload:'real-pad-atmosphere',
    pose:PAD_POSE_CONTRACT,
    width:WIDTH,
    height:HEIGHT,
    uniform,
    textures,
    writeBinding:ATMOSPHERE_WRITE_BINDING,
    atmosphereBindings:ATMOSPHERE_BINDINGS,
    manifest,
    artifacts,
    historicalNote:{
      syntheticPassMedianMs:SYNTHETIC_PASS_MEDIAN_MS,
      sun0GroundMs:HISTORICAL_SUN0_GROUND_MS,
      equivalent:false,
      meaning:'Synthetic isolated-pass 0.196608ms is not historical canonical-ground 348.454912ms; real pinned inputs do not close that equivalence.',
    },
    scope:'Pinned real Rocket pad atmosphere pass inputs only. Not full Rocket RHI frame, browser RAF, or 3FPS.',
  };
}

/** Contract/smoke status without inventing inputs. */
export async function checkRocketAtmosphereInputs({root=ROOT,pinRoot=defaultPinRoot(root)}={}){
  const contract={
    pinKind:PIN_KIND,
    schema:PIN_SCHEMA,
    width:WIDTH,
    height:HEIGHT,
    uniformBytes:UNIFORM_BYTES,
    atmosphereBindings:ATMOSPHERE_BINDINGS,
    readTextures:ATMOSPHERE_READ_TEXTURES.map(t=>({
      binding:t.binding,file:t.file,format:t.format,bytes:expectedTextureBytes(t.format),
    })),
    defaultPinRel:DEFAULT_PIN_REL,
    pinRoot,
    pinRootExists:existsSync(pinRoot),
    syntheticDefaultsForbidden:true,
  };
  try{
    const inputs=await loadPinnedRocketAtmosphereInputs({root,pinRoot});
    return {
      ok:true,
      failClosed:false,
      inputsPresent:true,
      synthetic:false,
      contract,
      artifacts:inputs.artifacts,
      historicalNote:inputs.historicalNote,
      scope:inputs.scope,
    };
  }catch(error){
    return {
      ok:false,
      failClosed:true,
      inputsPresent:false,
      synthetic:false,
      refusedSyntheticFallback:true,
      contract,
      error:String(error.message||error),
      historicalNote:{
        syntheticPassMedianMs:SYNTHETIC_PASS_MEDIAN_MS,
        sun0GroundMs:HISTORICAL_SUN0_GROUND_MS,
        equivalent:false,
      },
      scope:'Inputs absent or mismatched; GPU real-workload path must fail closed. Do not relabel synthetic defaults as pad inputs.',
    };
  }
}

export async function smokeRocketAtmosphereInputs({root=ROOT}={}){
  assert.equal(expectedTextureBytes('rgba32float'),WIDTH*HEIGHT*16);
  assert.equal(expectedTextureBytes('rgba16float'),WIDTH*HEIGHT*8);
  assert.deepEqual(ATMOSPHERE_BINDINGS,[0,1,2,3,5,9]);
  assert.equal(SYNTHETIC_PASS_MEDIAN_MS===HISTORICAL_SUN0_GROUND_MS,false);
  const missing=await checkRocketAtmosphereInputs({
    root,pinRoot:join(root,'.air-agents','rocket-main-atmosphere-inputs-missing-smoke'),
  });
  assert.equal(missing.ok,false);
  assert.equal(missing.failClosed,true);
  assert.equal(missing.refusedSyntheticFallback,true);
  assert.match(missing.error,/Fail-closed|absent|Missing/i);
  const status=await checkRocketAtmosphereInputs({root});
  return {
    kind:'rocket-main-atmosphere-inputs-smoke',
    contractOk:true,
    missingPinFailClosed:true,
    defaultPinStatus:status,
    historicalEquivalenceClaimed:false,
    scope:'Contract/smoke only. Missing pins remain fail-closed; not GPU execution.',
  };
}

export async function run(argv=process.argv.slice(2)){
  const mode=argv[0]||'check';
  if(mode==='check'){
    const pinRoot=argv[1]?resolve(argv[1]):defaultPinRoot();
    return checkRocketAtmosphereInputs({pinRoot});
  }
  if(mode==='load'){
    const pinRoot=argv[1]?resolve(argv[1]):defaultPinRoot();
    return loadPinnedRocketAtmosphereInputs({pinRoot});
  }
  if(mode==='smoke')return smokeRocketAtmosphereInputs();
  throw Error('Usage: check [pinDir] | load [pinDir] | smoke');
}

if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  run().then(report=>{
    const summary=report.artifacts
      ?{mode:'load',ok:true,pinRoot:report.pinRoot,synthetic:report.synthetic,artifactCount:Object.keys(report.artifacts).length}
      :report.kind==='rocket-main-atmosphere-inputs-smoke'
        ?{mode:'smoke',contractOk:report.contractOk,missingPinFailClosed:report.missingPinFailClosed,defaultInputsPresent:report.defaultPinStatus?.inputsPresent??false}
        :{mode:'check',ok:report.ok,failClosed:report.failClosed,inputsPresent:report.inputsPresent,pinRoot:report.contract?.pinRoot,error:report.error??null};
    console.log(JSON.stringify(summary,null,2));
    if(report.kind==='rocket-main-atmosphere-inputs-smoke')process.exitCode=0;
    else if(report.ok===false)process.exitCode=1;
  }).catch(error=>{
    console.error(error);
    process.exitCode=1;
  });
}
