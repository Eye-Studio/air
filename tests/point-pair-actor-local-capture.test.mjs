import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {validateRocketSunElevationCapture} from '../tools/rocket-sun-elevation-evidence.mjs';
const parents=[
  ['../rocket-camera-residency-20261111/captures-v2.json.gz','7e683844f26279c19483620955f6145497b9d13b5a7936651548c05bbf5f1e8c'],
  ['../rocket-ui-lighting-20261111/capture-v2.json.gz','7f04ea1134267f1b82f04247f7e70070a9904ea2f93cce639328cbd77cb4e4d7'],
];
test('completed actor-local candidate retains failed image and horizon-Sun cost gates',()=>{
  const {manifest,archive,blob}=loadRocketEvidence(new URL('../docs/evidence/point-pair-actor-local-20261111/',import.meta.url),parents);
  assert.equal(manifest.sha256,'1cff99eb1c8987c954d9c75c4414b5ef923f38728cc22e23b97826aa2dd354f6');
  const files=archive.cases['completed-rejected'].files,file=p=>blob(files[p]),json=p=>JSON.parse(file(p));
  const report=json('probe/sun-sweep.json'),baseline=json('probe/view-sweep.json'),images={};
  for(const s of [...baseline.states,...report.states])images[s.image.name]=file('probe/'+s.image.name+'.rgba');
  const owner=json('owner.json');assert.equal(owner.pid,21748);assert.equal(owner.code,0);
  const settings=json('probe/input-settings.json');
  const result=validateRocketSunElevationCapture({owner,fixture:json('probe/fixture.json'),settings,
    prepared:json('probe/prepared-status.json'),baseline,report,images});
  assert.equal(result.states.find(s=>s.elevation===0&&s.name==='ground').gpu.medianMs,376.569856);
  const ref=loadRocketEvidence(new URL('../docs/evidence/rocket-near-ground-sun-20261111/',import.meta.url),parents);
  const before=p=>ref.blob(ref.archive.cases.canonical.files[p]);
  assert.deepEqual(settings,JSON.parse(before('probe/input-settings.json')));
  assert.ok(file('probe/global-relief.bin').equals(before('probe/global-relief.bin')));
  const a=before('probe/view-horizon.rgba'),b=images['view-horizon'];let changed=0,max=0;
  for(let i=0;i<a.length;i+=4){let diff=false;for(let k=0;k<4;k++){const d=Math.abs(a[i+k]-b[i+k]);max=Math.max(max,d);diff||=d!==0;}if(diff)changed++;}
  assert.equal(changed,4227);assert.equal(max,102);
  for(const row of json('probe/source-provenance.json').files)blob(archive.sources[row.sha256]);
  const failed=JSON.parse(blob(archive.cases['failed-policy'].files['owner.json']));
  assert.equal(failed.pid,28888);assert.equal(failed.code,1);assert.equal(failed.passed,false);
});
