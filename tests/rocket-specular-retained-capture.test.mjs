import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PNG} from 'pngjs';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {validateRocketSpecularRetainedPair} from '../tools/rocket-specular-retained-evidence.mjs';
import {validateRocketRetainedPairInitialCapture,validateRocketSpecularShadowQueryCapture} from '../tools/rocket-camera-residency-evidence.mjs';

const evidence=loadRocketEvidence(new URL('../docs/evidence/rocket-specular-shadow-query-20261111/',import.meta.url),[
  ['../rocket-camera-residency-20261111/captures-v2.json.gz','7e683844f26279c19483620955f6145497b9d13b5a7936651548c05bbf5f1e8c'],
  ['../rocket-ui-lighting-20261111/capture-v2.json.gz','7f04ea1134267f1b82f04247f7e70070a9904ea2f93cce639328cbd77cb4e4d7'],
]);
const files=evidence.archive.cases['retained-v4'].files;
const bytes=path=>evidence.blob(files[path]),json=path=>JSON.parse(bytes(path));
const report=json('probe/specular-retained-pair.json');
const images=Object.fromEntries(report.cohorts.flatMap(cohort=>cohort.states.map(state=>[state.image.name,bytes('probe/'+state.image.name+'.rgba')])));
const input=()=>({report:structuredClone(report),settings:json('probe/input-settings.json'),cleanup:json('probe/retained-cleanup.json'),images});

test('actual retained owners qualify same-device ABBAAB but reject the all-state GPU gate',()=>{
  const owner=json('owner.json');assert.equal(owner.pid,8248);assert.equal(owner.passed,true);assert.equal(owner.code,0);
  assert.equal(owner.deadlineExpired,false);assert.equal(owner.elapsedMs,514243.95440000005);
  const result=validateRocketSpecularRetainedPair(input());
  assert.deepEqual(result,JSON.parse(readFileSync(new URL('../docs/evidence/rocket-specular-shadow-query-20261111/retained-comparison.json',import.meta.url))));
  assert.equal(result.gpuWithinFivePercent,false);assert.equal(result.promotionAccepted,false);
  assert.equal(result.states[0].medianRatio,1.0982218458933108);assert.equal(result.states[2].medianRatio,1.0829875518672198);
  assert.equal(result.states[0].passes['specular-tiled-light-transport'].reference.medianMs,.851968);
  assert.equal(result.states[0].passes['specular-tiled-light-transport'].candidate.medianMs,8.257536);
  assert.equal(result.logicalPeakBytes,1054464896);
  for(const state of result.states){assert.equal(state.reference.calls,84);assert.equal(state.candidate.calls,84);}
});

test('initial real field and full renderer sources remain authenticated; selected FrameUniforms is31vec4f',()=>{
  const packet=bytes('probe/global-relief.bin'),initialImages={};
  for(const name of ['ground','horizon','sky'])initialImages['view-'+name]=bytes('probe/view-'+name+'.rgba');
  const initial={fixture:json('probe/fixture.json'),settings:json('probe/input-settings.json'),owner:json('owner.json'),
    prepared:json('probe/prepared-status.json'),packet:new Float32Array(packet.buffer.slice(packet.byteOffset,packet.byteOffset+packet.byteLength)),
    report:json('probe/view-sweep.json'),images:initialImages,uiLightingProfile:json('probe/authored-ui-lighting.json')};
  assert.equal(validateRocketRetainedPairInitialCapture(initial).initialOwner,'reference');
  assert.throws(()=>validateRocketSpecularShadowQueryCapture(initial),/Retained pair/);
  const provenance=json('probe/source-provenance.json');
  for(const row of provenance.files)evidence.blob(evidence.archive.sources[row.sha256]);
  const source=path=>evidence.blob(evidence.archive.sources[provenance.files.find(row=>row.relativePath===path).sha256]).toString();
  const header=source('shaders/webgpu/ray-header.js').match(/struct FrameUniforms\s*\{([\s\S]*?)\};/)[1];
  assert.equal(header.match(/:\s*vec4f\s*,/g).length,31);
  assert.match(source('rhi/webgpu.js'),/uniformBufferSize = 31 \* 16/);
  for(const cohort of report.cohorts)for(const state of cohort.states)assert.equal(state.uniforms.wordCount,124);
});

test('every retained PNG agrees with raw output and all60 frames match the independent canonical control',()=>{
  const reference=evidence.archive.cases['canonical-light-reference'].files;
  for(const cohort of report.cohorts)for(const state of cohort.states){
    const raw=images[state.image.name];assert.ok(raw.equals(PNG.sync.read(bytes('probe/'+state.image.name+'.png')).data));
    assert.ok(raw.equals(evidence.blob(reference['probe/specular-light-'+state.index+'.rgba'])));
  }
  const cleanup=json('probe/retained-cleanup.json');assert.equal(cleanup.budget.liveBytes,0);
  assert.equal(cleanup.lease.releases,2);assert.equal(cleanup.budget.created,cleanup.budget.destroyed);
});

test('retained acceptance rejects changed devices, schedule, staging ABI, readiness, resources and samples',()=>{
  for(const change of [
    x=>{x.report.device.physicalDeviceRequests=2;},x=>{x.report.lease.physicalSameDevice=false;},
    x=>{x.report.sequence[1]='reference';},x=>{x.report.cohorts[0].ready.core.state='loading';},
    x=>{x.report.cohorts[0].states[0].gpu.pop();},x=>{x.report.cohorts[0].states[0].uniforms.words.pop();},
    x=>{x.report.cohorts[0].states[3].uniforms.words[14]=0;},x=>{x.report.cohorts[0].states[0].counters[0].buffers=1;},
    x=>{x.cleanup.lease.releases=1;},x=>{x.cleanup.budget.liveBytes=1;},
    x=>{x.report.budget.peakBytes=3*1024**3;},x=>{x.report.cache.pending=1;},
    x=>{x.report.specularShadowStorage='external-f32-v1/384+180';},
    x=>{x.settings.specularShadowStorage='external-f32-v1/384+180';},
    x=>{x.settings.specularShadowStorage='unknown';},
  ]){
    const value=input();change(value);assert.throws(()=>validateRocketSpecularRetainedPair(value));
  }
});

test('actual six-stage batch keeps all60canonical frames and closes median gaps without waiving one tail failure',()=>{
  const own=evidence.archive.cases['retained-batch-v5'].files,read=path=>evidence.blob(own[path]);
  const json=path=>JSON.parse(read(path)),owner=json('owner.json');
  assert.equal(owner.pid,26256);assert.equal(owner.passed,true);assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);
  assert.equal(owner.elapsedMs,524533.7813);
  const report=json('probe/specular-retained-pair.json');
  const packet=read('probe/global-relief.bin'),initialImages={};
  for(const name of ['ground','horizon','sky'])initialImages['view-'+name]=read('probe/view-'+name+'.rgba');
  const initial={fixture:json('probe/fixture.json'),settings:json('probe/input-settings.json'),owner,
    prepared:json('probe/prepared-status.json'),packet:new Float32Array(packet.buffer.slice(packet.byteOffset,packet.byteOffset+packet.byteLength)),
    report:json('probe/view-sweep.json'),images:initialImages,uiLightingProfile:json('probe/authored-ui-lighting.json')};
  assert.equal(validateRocketRetainedPairInitialCapture(initial).initialOwner,'reference');
  assert.ok(packet.equals(bytes('probe/global-relief.bin')),'Same actual pair field as previous retained qualification');
  const images=Object.fromEntries(report.cohorts.flatMap(cohort=>cohort.states.map(state=>[state.image.name,read('probe/'+state.image.name+'.rgba')])));
  const result=validateRocketSpecularRetainedPair({report,images,settings:json('probe/input-settings.json'),cleanup:json('probe/retained-cleanup.json')});
  assert.deepEqual(result,JSON.parse(readFileSync(new URL('../docs/evidence/rocket-specular-shadow-query-20261111/batch-comparison.json',import.meta.url))));
  assert.equal(result.specularShadowBatch,true);assert.equal(result.gpuWithinFivePercent,false);assert.equal(result.promotionAccepted,false);
  assert.ok(result.states.every(state=>state.medianRatio<=1.05));
  assert.deepEqual(result.states.filter(state=>state.p95Ratio>1.05).map(state=>state.index),[9]);
  assert.equal(result.states[9].p95Ratio,1.0921052631578947);
  assert.equal(result.logicalPeakBytes,1062853504);
  assert.equal(result.states[0].passes['specular-tiled-light-transport'].candidate.medianMs,1.96608);
  const canonical=evidence.archive.cases['canonical-light-reference'].files;
  for(const cohort of report.cohorts)for(const state of cohort.states){
    assert.ok(images[state.image.name].equals(PNG.sync.read(read('probe/'+state.image.name+'.png')).data));
    assert.ok(images[state.image.name].equals(evidence.blob(canonical['probe/specular-light-'+state.index+'.rgba'])));
  }
  for(const row of json('probe/source-provenance.json').files)evidence.blob(evidence.archive.sources[row.sha256]);
  const wrong=structuredClone(report);delete wrong.specularShadowBatch;
  assert.throws(()=>validateRocketSpecularRetainedPair({report:wrong,images,settings:json('probe/input-settings.json'),cleanup:json('probe/retained-cleanup.json')}));
});

test('external flags retain the real nine-versus-eight layout rejection, not a fabricated timing cohort',()=>{
  const own=evidence.archive.cases['external-v6-layout-rejected'].files,read=path=>evidence.blob(own[path]);
  const json=path=>JSON.parse(read(path)),owner=json('owner.json');
  assert.equal(owner.pid,25992);assert.equal(owner.passed,false);assert.equal(owner.code,1);
  assert.equal(owner.deadlineExpired,false);assert.equal(owner.elapsedMs,293671.30059999996);
  assert.equal(own['probe/specular-retained-pair.json'],undefined);
  const settings=json('probe/input-settings.json');
  assert.equal(settings.specularShadowStorage,'external-f32-v1/384+180');
  assert.equal(settings.specularShadowResourceContract.recordStride,384);
  assert.equal(settings.specularShadowResourceContract.flagStride,180);
  assert.match(json('probe/final-progress.json').errors.join('\n'),/storage buffers \(9\).*limit \(8\)/);
  const cleanup=json('probe/retained-cleanup.json');
  assert.deepEqual(cleanup.failures,[]);assert.equal(cleanup.lease.releases,2);
  assert.equal(cleanup.budget.created,124);assert.equal(cleanup.budget.destroyed,124);
  assert.equal(cleanup.budget.liveBytes,0);assert.deepEqual(cleanup.budget.live,[]);
  for(const name of ['ground','horizon','sky']){
    const raw=read('probe/view-'+name+'.rgba');
    assert.ok(raw.equals(PNG.sync.read(read('probe/view-'+name+'.png')).data));
    assert.ok(raw.equals(bytes('probe/view-'+name+'.rgba')),'Canonical reference remains exact');
  }
  for(const row of json('probe/source-provenance.json').files)evidence.blob(evidence.archive.sources[row.sha256]);
});

test('portable v2 runs on enabled eight-buffer device with all ten GPU gates and canonical pixels',()=>{
  const own=evidence.archive.cases['portable-v7'].files,read=path=>evidence.blob(own[path]);
  const json=path=>JSON.parse(read(path)),owner=json('owner.json');
  assert.equal(owner.pid,10672);assert.equal(owner.passed,true);assert.equal(owner.code,0);
  assert.equal(owner.deadlineExpired,false);assert.equal(owner.elapsedMs,458087.0317);
  const report=json('probe/specular-retained-pair.json'),settings=json('probe/input-settings.json');
  assert.deepEqual(report.specularStorageLimits,{adapter:16,device:8});
  const images=Object.fromEntries(report.cohorts.flatMap(cohort=>cohort.states.map(state=>
    [state.image.name,read('probe/'+state.image.name+'.rgba')])));
  const input=()=>({report:structuredClone(report),settings:structuredClone(settings),images,cleanup:json('probe/retained-cleanup.json')});
  const result=validateRocketSpecularRetainedPair(input());
  assert.deepEqual(result,JSON.parse(readFileSync(new URL('../docs/evidence/rocket-specular-shadow-query-20261111/portable-comparison.json',import.meta.url))));
  assert.equal(result.gpuWithinFivePercent,true);assert.equal(result.promotionAccepted,false);
  assert.ok(result.states.every(state=>state.medianRatio<=1.05&&state.p95Ratio<=1.05));
  const canonical=evidence.archive.cases['canonical-light-reference'].files;
  for(const cohort of report.cohorts)for(const state of cohort.states){
    assert.ok(images[state.image.name].equals(PNG.sync.read(read('probe/'+state.image.name+'.png')).data));
    assert.ok(images[state.image.name].equals(evidence.blob(canonical['probe/specular-light-'+state.index+'.rgba'])));
  }
  for(const change of [x=>{x.report.specularStorageLimits.device=9;},
    x=>{x.settings.specularShadowResourceContract.excludedSceneBindings=[];},
    x=>{x.report.specularShadowStorage='external-f32-v1/384+180';}]){
    const value=input();change(value);assert.throws(()=>validateRocketSpecularRetainedPair(value));
  }
  for(const row of json('probe/source-provenance.json').files)evidence.blob(evidence.archive.sources[row.sha256]);
});
