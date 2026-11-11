import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';

test('exact-zero archive authenticates both captures and preserves failed admission',()=>{
  const evidence=loadRocketEvidence(new URL('../docs/evidence/sky-camera-zero-20261111/',import.meta.url),[
    ['../rocket-camera-residency-20261111/captures-v2.json.gz','7e683844f26279c19483620955f6145497b9d13b5a7936651548c05bbf5f1e8c'],
    ['../rocket-ui-lighting-20261111/capture-v2.json.gz','7f04ea1134267f1b82f04247f7e70070a9904ea2f93cce639328cbd77cb4e4d7'],
    ['../atmosphere-query-budget-20261111/capture.json.gz','1978f1cc8096e6833d1b2933e9f0efa7c2022135275cd2c6a4c080b6ba9964fb'],
  ]);
  assert.equal(evidence.manifest.sha256,'11c5f50096299b5c1bce4aa834ea902678961cb1788bfd850f4f4e7769d4db59');
  assert.deepEqual(Object.keys(evidence.archive.cases),['short-failed','inclusive']);
  for(const record of Object.values(evidence.archive.cases)){
    for(const ref of [...Object.values(record.files),...Object.values(record.sources)])evidence.blob(ref);
    const analysis=JSON.parse(evidence.blob(record.files['independent-analysis.json']));
    assert.equal(analysis.allHdrAccepted,true);assert.equal(analysis.allDeliveredImagesExact,true);
    assert.equal(analysis.pairedCompleteFrameAccepted,false);
    assert.equal(analysis.states.length,12);
  }
  const inclusive=JSON.parse(evidence.blob(evidence.archive.cases.inclusive.files['independent-analysis.json']));
  assert.equal(inclusive.inclusive,true);
  assert.deepEqual(inclusive.states.filter(s=>!s.accepted).map(s=>s.name),
    ['view-ground','sun-10-ground','sun-10-horizon','sun-0-ground']);
});
