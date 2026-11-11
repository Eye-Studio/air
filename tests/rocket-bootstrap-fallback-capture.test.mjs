import test from 'node:test';
import assert from 'node:assert/strict';
import {PNG} from 'pngjs';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {summarizeMs} from '../tools/rocket-idle-cpu-profile.mjs';
import {validateRocketPairBootstrapCapture,validateRocketUiLightingCapture} from '../tools/rocket-camera-residency-evidence.mjs';
const {archive,parents,blob}=loadRocketEvidence(new URL('../docs/evidence/rocket-bootstrap-fallback-20261111/',import.meta.url),[
  ['../rocket-camera-residency-20261111/captures-v2.json.gz','7e683844f26279c19483620955f6145497b9d13b5a7936651548c05bbf5f1e8c'],
  ['../rocket-ui-lighting-20261111/capture-v2.json.gz','7f04ea1134267f1b82f04247f7e70070a9904ea2f93cce639328cbd77cb4e4d7'],
  ['../rocket-source-migration-20261111/capture-v2.json.gz','f7b3fbb2f4ed1692c8292abe1e5a528147d292d5b1e6c11b939bcbdb1e2d6091'],
  ['../rocket-pair-bootstrap-20261111/capture.json.gz','a25ad0de013494a0154827c1522cbe456ecbd0c6354a05192815037c8249698d'],
]);
const file=(name,path)=>blob(archive.cases[name].files[path]);
const json=(name,path)=>JSON.parse(file(name,path));
const packet=(name,path)=>{const b=file(name,path);return new Float32Array(b.buffer.slice(b.byteOffset,b.byteOffset+b.length));};
function image(name,label){const bytes=PNG.sync.read(file(name,'probe/'+label+'.png')).data;assert.ok(bytes.equals(file(name,'probe/'+label+'.rgba')));return bytes;}
test('canonical actor fallback is visually exact but pair-bank performance gate FAILS and must remain rejected',()=>{
  const name='actorControl',images={};for(const view of ['ground','horizon','sky'])images['view-'+view]=image(name,'view-'+view);
  validateRocketPairBootstrapCapture({fixture:json(name,'probe/fixture.json'),settings:json(name,'probe/input-settings.json'),
    prepared:json(name,'probe/prepared-status.json'),owner:json(name,'owner.json'),packet:packet(name,'probe/global-relief.bin'),
    actorPacket:packet(name,'probe/actor-relief.bin'),actorPointFrame:json(name,'probe/actor-point-frame.json'),
    bootstrapPointFrame:json(name,'probe/bootstrap-point-frame.json'),report:json(name,'probe/view-sweep.json'),images,
    uiLightingProfile:json(name,'probe/authored-ui-lighting.json'),bootstrap:json(name,'probe/pair-bootstrap.json')});
  const actor=json(name,'probe/bootstrap-actor-control.json');assert.equal(actor.pointFrameWords,32);
  assert.equal(actor.core.state,'ready');assert.equal(actor.reflection.base,'ready');assert.equal(actor.gpu.length,40);
  const reference=parents[2].cases.migration.files;
  assert.ok(image(name,'bootstrap-actor-ready').equals(blob(reference['probe/rigid-on.rgba'])));
  const before=JSON.parse(blob(reference['probe/timings.json'])).gpu.slice(12,40);
  const a=summarizeMs(before.map(f=>f.gpuFrameMs)),b=summarizeMs(actor.gpu.slice(12,40).map(f=>f.gpuFrameMs));
  assert.equal(a.medianMs,6.619136);assert.equal(b.medianMs,12.845056);
  assert.equal(b.medianMs/a.medianMs<=1.05&&b.p95Ms/a.p95Ms<=1.05,false,'No rounding or waiver of failed candidate');
  for(const view of ['ground','horizon','sky'])assert.ok(images['view-'+view].equals(blob(parents[1].cases.uiLighting.files['probe/view-'+view+'.rgba'])));
});
test('specialized single-v3 Rocket preview has a real omission witness, pending core and completed cleanup',()=>{
  const name='singlePreview',owner=json(name,'owner.json'),value=json(name,'probe/single-preview.json');
  assert.equal(owner.passed,true);assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);assert.equal(owner.pid,25680);
  assert.equal(value.initial.core.state,'preview');assert.equal(value.initial.source.current,'single-point-v3');
  assert.equal(value.source.current,'single-point-v3');assert.equal(value.source.requested,null);
  assert.equal(value.pointFrameWords,32);assert.equal(value.core.state,'compiling');assert.equal(value.firstVisibleMs,7077.4152);
  assert.deepEqual(value.errors,[]);assert.deepEqual(value.diagnostics,[]);assert.equal(value.gpu.length,2);
  for(const frame of value.gpu){assert.equal(frame.gpuPassTruncated,false);assert.ok(Number.isFinite(frame.gpuFrameMs));}
  const on=image(name,'single-preview-on'),off=image(name,'single-preview-off');let changed=0;
  for(let i=0;i<on.length;i+=4)if(on[i]!==off[i]||on[i+1]!==off[i+1]||on[i+2]!==off[i+2])changed++;
  assert.equal(changed,6808);assert.equal(value.changed,changed);
  assert.match(file(name,'stdout.log').toString(),/"pending":0/);
  assert.throws(()=>validateRocketUiLightingCapture({settings:json(name,'probe/input-settings.json')}),/Preview-only/);
});
test('both actual owners retain complete registered source bytes rather than current-file assumptions',()=>{
  for(const name of ['actorControl','singlePreview'])for(const row of json(name,'probe/source-provenance.json').files)
    blob(archive.sources[row.sha256]);
});
