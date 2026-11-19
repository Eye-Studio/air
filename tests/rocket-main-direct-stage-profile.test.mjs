/**
 * Smoke-only: direct-stage donor overlay markers, fail-closed transform,
 * owned-child inherited preload, isolated prepare receipt. No GPU/server/browser.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';
import {
  DONOR_SEARCH_MARKER,
  DIRECT_STAGE_SEARCH_REPLACEMENT,
  DIRECT_STAGE_QUERY,
  DIRECT_STAGE_LABELS,
  MATCHED_GROUPED_BASELINE,
  applyDirectStageSearchOverlay,
  assertProductionDirectStageMarkers,
  buildDirectStageOverlayFiles,
  buildDirectStageOwnedChildNodeOptions,
  prepareRocketMainDirectStageProfile,
  writeDirectStageOverlay,
} from '../tools/rocket-main-rhi-timing.mjs';

const ROOT=fileURLToPath(new URL('..',import.meta.url));
const DEFAULT_DONOR='C:/Users/f-sai/.codex/worktrees/packed-light-shadow-release/gl';
const DONOR_HARNESS=join(DEFAULT_DONOR,'tools/rocket-rhi-frame-gpu.mjs');

test('applyDirectStageSearchOverlay pins exact donor marker once', () => {
  const src=`pre\n      ${DONOR_SEARCH_MARKER}}});\npost`;
  const out=applyDirectStageSearchOverlay(src);
  assert.equal(out.includes(DIRECT_STAGE_QUERY),true);
  assert.equal(out.includes(DONOR_SEARCH_MARKER),false);
  assert.equal(out,`pre\n      ${DIRECT_STAGE_SEARCH_REPLACEMENT}}});\npost`);
});

test('applyDirectStageSearchOverlay fails closed on missing, duplicate, or pre-patched source', () => {
  assert.throws(()=>applyDirectStageSearchOverlay('no marker'),/exactly once/);
  assert.throws(()=>applyDirectStageSearchOverlay(DONOR_SEARCH_MARKER+DONOR_SEARCH_MARKER),/exactly once/);
  assert.throws(()=>applyDirectStageSearchOverlay(
    DONOR_SEARCH_MARKER.replace('gpuPassPerf=1',"gpuPassPerf=1&gpuStagePerf=direct")),
  /already mentions gpuStagePerf=direct/);
});

test('production main exposes direct stage profiling markers', () => {
  const markers=assertProductionDirectStageMarkers(ROOT);
  assert.deepEqual(markers.stages,DIRECT_STAGE_LABELS.slice());
});

test('buildDirectStageOverlayFiles embed donor href, owned-child preload, fail-closed hook', () => {
  const files=buildDirectStageOverlayFiles({
    donorHref:'file:///C:/donor/tools/rocket-rhi-frame-gpu.mjs',
    donorSha256:'a'.repeat(64),
  });
  assert.equal(Object.keys(files).sort().join(','),
    'direct-stage-owned-child-preload.mjs,direct-stage-transform-hook.mjs,rocket-rhi-frame-gpu-direct-stage.mjs');
  assert.match(files['direct-stage-transform-hook.mjs'],/Fail-closed overlay/);
  assert.match(files['direct-stage-transform-hook.mjs'],/donor source sha256 mismatch/);
  assert.match(files['direct-stage-owned-child-preload.mjs'],/register\(hookUrl/);
  assert.match(files['rocket-rhi-frame-gpu-direct-stage.mjs'],/await import\(donorHref\)/);
  assert.equal(files['rocket-rhi-frame-gpu-direct-stage.mjs'].includes("from 'node:module'"),false,
    'Runner must not supervisor-only register(); owned child would miss the hook');
});

test('matched grouped baseline documents budget-on Sun0 medians for HDR/overhead compare', () => {
  assert.equal(MATCHED_GROUPED_BASELINE.budget,1e-4);
  assert.equal(MATCHED_GROUPED_BASELINE.mediansMs.sun0Ground.frame,3.01);
  assert.equal(MATCHED_GROUPED_BASELINE.mediansMs.sun0Horizon.atmosphere,66.62);
  assert.match(MATCHED_GROUPED_BASELINE.hdr,/canonicalSha256/);
  assert.equal(MATCHED_GROUPED_BASELINE.searchAtCapture,'?framePerf=1&gpuPassPerf=1');
  assert.equal(MATCHED_GROUPED_BASELINE.searchAtCapture.includes('gpuStagePerf'),false,
    'Grouped baseline stays without launcher/stage overlay');
});

test('CLI smoke prepare writes isolated overlay and preserves donor bytes', async () => {
  assert.ok(existsSync(DONOR_HARNESS),'Donor harness required for smoke');
  const before=readFileSync(DONOR_HARNESS);
  const out=mkdtempSync(join(tmpdir(),'rocket-direct-stage-'));
  try{
    const receipt=await prepareRocketMainDirectStageProfile({
      main:ROOT,
      donor:DEFAULT_DONOR,
      destination:out,
    });
    assert.equal(receipt.kind,'rocket-main-direct-stage-profile-prepare');
    assert.equal(receipt.gpuGates.gpuAllowed,false);
    assert.ok(existsSync(receipt.prepare));
    assert.ok(existsSync(receipt.overlay.runner));
    assert.ok(existsSync(receipt.overlay.preload));
    assert.ok(existsSync(receipt.overlay.manifest));
    assert.equal(receipt.overlay.query||DIRECT_STAGE_QUERY,DIRECT_STAGE_QUERY);
    assert.equal(receipt.argv[1],receipt.overlay.runner);
    assert.match(receipt.overlay.nodeOptions,/--use-system-ca/);
    assert.match(receipt.overlay.nodeOptions,/--import /);
    assert.match(receipt.overlay.nodeOptions,/direct-stage-owned-child-preload\.mjs/);
    assert.equal(receipt.env.NODE_OPTIONS,receipt.overlay.nodeOptions);
    assert.match(receipt.command,/AIR_ROCKET_SUN_SWEEP=1/);
    assert.match(receipt.command,/AIR_ROCKET_ATMOSPHERE_BUDGET=1/);
    assert.match(receipt.command,/AIR_ROCKET_CAMERA_RESIDENCY=1/);
    assert.match(receipt.command,/--import/);
    assert.equal(receipt.matchedGroupedBaseline.mediansMs.sun0Ground.frame,3.01);
    assert.equal(receipt.matchedGroupedBaseline.searchAtCapture,'?framePerf=1&gpuPassPerf=1');
    assert.match(receipt.validation.labels,/direct-stage-directSolarVisibility/);
    const after=readFileSync(DONOR_HARNESS);
    assert.equal(Buffer.compare(before,after),0,'Donor harness must be byte-identical after prepare');
    const manifest=JSON.parse(readFileSync(receipt.overlay.manifest,'utf8'));
    assert.equal(manifest.donorSha256,receipt.overlay.donorSha256);
    assert.equal(manifest.query,DIRECT_STAGE_QUERY);
    assert.match(manifest.ownedChildStrategy,/inherited-NODE_OPTIONS/);
    assert.equal(manifest.nodeOptions,receipt.overlay.nodeOptions);
  }finally{
    rmSync(out,{recursive:true,force:true});
  }
});

test('CLI smoke mode exits 0 without GPU', () => {
  const out=mkdtempSync(join(tmpdir(),'rocket-direct-stage-cli-'));
  try{
    const result=spawnSync(process.execPath,[
      resolve(ROOT,'tools/rocket-main-rhi-timing.mjs'),
      'smoke',
      '--main',ROOT,
      '--donor',DEFAULT_DONOR,
      '--out',out,
    ],{encoding:'utf8',windowsHide:true});
    assert.equal(result.status,0,result.stderr||result.stdout);
    const payload=JSON.parse(result.stdout);
    assert.equal(payload.passed,true);
    assert.equal(payload.smokeOnly,true);
    assert.equal(payload.gpuAllowed,false);
    assert.equal(payload.query,DIRECT_STAGE_QUERY);
  }finally{
    rmSync(out,{recursive:true,force:true});
  }
});

test('fixture donor without marker is refused by transform', () => {
  const dir=mkdtempSync(join(tmpdir(),'rocket-direct-stage-bad-'));
  try{
    const bad=join(dir,'rocket-rhi-frame-gpu.mjs');
    writeFileSync(bad,"location:{search:'?framePerf=1',hostname:'localhost'}");
    assert.throws(()=>applyDirectStageSearchOverlay(readFileSync(bad,'utf8')),/exactly once/);
  }finally{
    rmSync(dir,{recursive:true,force:true});
  }
});

test('two-process owned child inherits preload and sees gpuStagePerf=direct', async () => {
  const dir=mkdtempSync(join(tmpdir(),'rocket-direct-stage-owned-'));
  const pinnedRoot=join(dir,'pinned-source-root');
  const destination=join(dir,'out');
  const donorTools=join(dir,'donor-tools');
  mkdirSync(pinnedRoot);
  mkdirSync(destination);
  mkdirSync(donorTools);
  const donorPath=join(donorTools,'fake-donor-rocket-rhi-frame-gpu.mjs');
  // Mimic donor supervisor: spawn real self path + child argv, no execArgv.
  // Keep the forbidden stage token out of on-disk donor text (fail-closed overlay).
  const stageToken='gpuStagePerf'+String.fromCharCode(61)+'direct';
  writeFileSync(donorPath,`import {spawnSync} from 'node:child_process';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
const SEARCH_HARDCODE=${JSON.stringify(DONOR_SEARCH_MARKER)};
const STAGE_TOKEN='gpuStagePerf'+String.fromCharCode(61)+'direct';
const self=fileURLToPath(import.meta.url);
const [, , dawn, destination, sourceRoot, origin, child]=process.argv;
if(child==='child'){
  writeFileSync(join(destination,'child-overlay-proof.json'),JSON.stringify({
    searchHardcode:SEARCH_HARDCODE,
    sourceRoot,
    dawn,origin,
    // Unpatched ends gpuPassPerf=1'; patched inserts &+STAGE_TOKEN. Embed marker only once above.
    originalMarkerCount:SEARCH_HARDCODE.includes('gpuPassPerf=1&')?0:(SEARCH_HARDCODE.includes("gpuPassPerf=1'")?1:0),
    directStageCount:SEARCH_HARDCODE.split(STAGE_TOKEN).length-1,
    hasGpuStagePerfDirect:SEARCH_HARDCODE.includes(STAGE_TOKEN),
    pid:process.pid,
  },null,2));
  process.exit(0);
}
const result=spawnSync(process.execPath,[self,dawn,destination,sourceRoot,origin,'child'],{
  windowsHide:true,
  encoding:'utf8',
  env:process.env,
});
if(result.status!==0){
  process.stderr.write(result.stderr||result.stdout||'owned child failed');
  process.exit(result.status??1);
}
`);
  assert.equal(readFileSync(donorPath,'utf8').includes(stageToken),false);
  try{
    const overlay=await writeDirectStageOverlay({
      donorHarness:donorPath,
      destination:join(dir,'overlay'),
    });
    assert.ok(existsSync(overlay.preload));
    const nodeOptions=buildDirectStageOwnedChildNodeOptions(overlay.preload);
    assert.equal(nodeOptions,overlay.nodeOptions);
    assert.match(nodeOptions,/--use-system-ca/);
    assert.equal(process.env.NODE_OPTIONS===nodeOptions,false,
      'Must not mutate global process.env.NODE_OPTIONS');

    const withoutImport=spawnSync(process.execPath,[overlay.runner,'dawn-stub',destination,pinnedRoot,'https://localhost:4196'],{
      encoding:'utf8',
      windowsHide:true,
      env:{...process.env,NODE_OPTIONS:'--use-system-ca'},
    });
    assert.equal(withoutImport.status,0,withoutImport.stderr||withoutImport.stdout);
    const miss=JSON.parse(readFileSync(join(destination,'child-overlay-proof.json'),'utf8'));
    assert.equal(miss.hasGpuStagePerfDirect,false,'Without inherited --import, owned child misses overlay');
    assert.equal(miss.searchHardcode,DONOR_SEARCH_MARKER);

    const withImport=spawnSync(process.execPath,[overlay.runner,'dawn-stub',destination,pinnedRoot,'https://localhost:4196'],{
      encoding:'utf8',
      windowsHide:true,
      env:{...process.env,NODE_OPTIONS:nodeOptions},
    });
    assert.equal(withImport.status,0,withImport.stderr||withImport.stdout);
    const proof=JSON.parse(readFileSync(join(destination,'child-overlay-proof.json'),'utf8'));
    assert.equal(proof.hasGpuStagePerfDirect,true);
    assert.equal(proof.directStageCount,1,'exactly one gpuStagePerf=direct marker in child source');
    assert.equal(proof.originalMarkerCount,0,'original donor marker must be rewritten');
    assert.equal(proof.sourceRoot,pinnedRoot,'sourceRoot stays pinned through owned child argv');
    assert.equal(proof.searchHardcode,DIRECT_STAGE_SEARCH_REPLACEMENT);
    assert.equal(MATCHED_GROUPED_BASELINE.searchAtCapture,'?framePerf=1&gpuPassPerf=1');
    assert.equal(readFileSync(donorPath,'utf8').includes(DONOR_SEARCH_MARKER),true,
      'On-disk donor fixture bytes stay unpatched');
  }finally{
    rmSync(dir,{recursive:true,force:true});
  }
});
