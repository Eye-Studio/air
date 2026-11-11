import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {validateAtmosphereFramePair} from '../tools/atmosphere-budget-evidence.mjs';
import {analyzeHdrPair} from '../engine/render/hdr-pair-error.mjs';

test('quadrature archive recomputes raw quality/cost and retains failed admission',()=>{
  const e=loadRocketEvidence(new URL('../docs/evidence/atmosphere-quadrature-reuse-20261111/',import.meta.url),[
    ['../rocket-camera-residency-20261111/captures-v2.json.gz','7e683844f26279c19483620955f6145497b9d13b5a7936651548c05bbf5f1e8c'],
    ['../rocket-ui-lighting-20261111/capture-v2.json.gz','7f04ea1134267f1b82f04247f7e70070a9904ea2f93cce639328cbd77cb4e4d7'],
    ['../atmosphere-query-budget-20261111/capture.json.gz','1978f1cc8096e6833d1b2933e9f0efa7c2022135275cd2c6a4c080b6ba9964fb'],
  ]);
  assert.equal(e.manifest.sha256,'ad91c891b1df10fae4617621747f0416edb350ec8211650eb8396ab406beba4d');
  const record=e.archive.cases.inclusive;
  for(const ref of [...Object.values(record.files),...Object.values(record.sources)])e.blob(ref);
  const bytes=name=>e.blob(record.files[name]),json=name=>JSON.parse(bytes(name));
  const analysis=json('independent-analysis.json');assert.equal(analysis.pairedCompleteFrameAccepted,false);
  assert.equal(analysis.allHdrExact,true);assert.equal(analysis.allDeliveredImagesExact,true);
  const owner=json('owner.json');assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);
  for(const state of analysis.states){
    const frame=json('probe/frame-pair-'+state.name+'.json'),images={};
    for(const c of frame.cohorts)images[c.image.name]=bytes('probe/'+c.image.name+'.rgba');
    const {hdrExact,deliveredImageExact,...stored}=state;
    assert.deepEqual(validateAtmosphereFramePair(frame,images),stored);
    const a=bytes('probe/hdr-'+state.name+'-canonical.bin'),b=bytes('probe/hdr-'+state.name+'-candidate.bin');
    assert.ok(a.equals(b));assert.equal(hdrExact,true);
    assert.deepEqual(analyzeHdrPair({width:512,height:320,bytesPerRow:4096,baseline:a,candidate:b}),json('probe/hdr-'+state.name+'.json').analysis);
  }
  assert.deepEqual(analysis.states.filter(s=>!s.accepted).map(s=>s.name),
    ['view-horizon','view-sky','sun-0-sky','sun--5-ground','sun--5-horizon']);
  const timeline=json('probe/compilation-timeline.json');
  const compute=timeline.events.filter(e=>e.kind==='createComputePipelineAsync'&&e.status==='resolved');
  assert.ok(compute.some(e=>e.stages[0].module.sha256==='8a37de050cf6020e23576727a20b0e0c30048214c5b3939da9de0ec2cadaca42'&&e.endMs-e.startMs>100000));
});
