/**
 * Smoke-only: direct-stage donor overlay markers, fail-closed transform,
 * isolated prepare receipt. No GPU/server/browser.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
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
  prepareRocketMainDirectStageProfile,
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

test('buildDirectStageOverlayFiles embed donor href and fail-closed hook', () => {
  const files=buildDirectStageOverlayFiles({
    donorHref:'file:///C:/donor/tools/rocket-rhi-frame-gpu.mjs',
    donorSha256:'a'.repeat(64),
  });
  assert.equal(Object.keys(files).sort().join(','),
    'direct-stage-transform-hook.mjs,rocket-rhi-frame-gpu-direct-stage.mjs');
  assert.match(files['direct-stage-transform-hook.mjs'],/Fail-closed overlay/);
  assert.match(files['rocket-rhi-frame-gpu-direct-stage.mjs'],/gpuStagePerf=direct/);
  assert.match(files['rocket-rhi-frame-gpu-direct-stage.mjs'],/register\(hookUrl/);
});

test('matched grouped baseline documents budget-on Sun0 medians for HDR/overhead compare', () => {
  assert.equal(MATCHED_GROUPED_BASELINE.budget,1e-4);
  assert.equal(MATCHED_GROUPED_BASELINE.mediansMs.sun0Ground.frame,3.01);
  assert.equal(MATCHED_GROUPED_BASELINE.mediansMs.sun0Horizon.atmosphere,66.62);
  assert.match(MATCHED_GROUPED_BASELINE.hdr,/canonicalSha256/);
  assert.equal(MATCHED_GROUPED_BASELINE.searchAtCapture,'?framePerf=1&gpuPassPerf=1');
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
    assert.ok(existsSync(receipt.overlay.manifest));
    assert.equal(receipt.overlay.query||DIRECT_STAGE_QUERY,DIRECT_STAGE_QUERY);
    assert.equal(receipt.argv[1],receipt.overlay.runner);
    assert.match(receipt.command,/AIR_ROCKET_SUN_SWEEP=1/);
    assert.match(receipt.command,/AIR_ROCKET_ATMOSPHERE_BUDGET=1/);
    assert.match(receipt.command,/AIR_ROCKET_CAMERA_RESIDENCY=1/);
    assert.equal(receipt.matchedGroupedBaseline.mediansMs.sun0Ground.frame,3.01);
    assert.match(receipt.validation.labels,/direct-stage-directSolarVisibility/);
    const after=readFileSync(DONOR_HARNESS);
    assert.equal(Buffer.compare(before,after),0,'Donor harness must be byte-identical after prepare');
    const manifest=JSON.parse(readFileSync(receipt.overlay.manifest,'utf8'));
    assert.equal(manifest.donorSha256,receipt.overlay.donorSha256);
    assert.equal(manifest.query,DIRECT_STAGE_QUERY);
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
