import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {PNG} from 'pngjs';
import {validateRocketViewSweep} from '../tools/rocket-rhi-view-evidence.mjs';
import {verifyRocketRhiEvidence} from '../tools/rocket-rhi-evidence.mjs';
const root=new URL('../',import.meta.url),base=new URL('docs/evidence/rocket-view-sweep-20261111/',root);
const packed=readFileSync(new URL('captures.json.gz',base));
const manifest=JSON.parse(readFileSync(new URL('manifest.json',base)));
const archive=JSON.parse(gunzipSync(packed)),parentBytes=readFileSync(new URL(archive.parent.path,root));
const parent=JSON.parse(gunzipSync(parentBytes)),run=archive.runs.reference;
const hash=b=>createHash('sha256').update(b).digest('hex');
const blob=key=>Buffer.from(archive.blobs[key]??parent.blobs[key],'base64');
const file=path=>blob(run.files[path]),json=path=>JSON.parse(file(path));
const report=json('probe/view-sweep.json'),settings=json('probe/input-settings.json');
const images=Object.fromEntries(json('probe/witness.json').images.map(i=>[i.name,PNG.sync.read(file('probe/'+i.name+'.png')).data]));
test('direction capture authenticates sources/parent and actual ready full RHI controls',()=>{
  assert.equal(packed.length,manifest.bytes);assert.equal(hash(packed),manifest.sha256);
  assert.equal(hash(parentBytes),archive.parent.sha256);
  for(const [key,value]of Object.entries(archive.blobs))assert.equal(hash(Buffer.from(value,'base64')),key);
  for(const key of [...Object.values(run.files),...Object.values(run.sources)])assert.equal(hash(blob(key)),key);
  for(const source of json('probe/source-provenance.json').files)assert.equal(run.sources[source.relativePath],source.sha256);
  assert.equal(archive.promotion.approved,false);
  const evidence={owner:json('owner.json'),report:json('probe/report.json'),prepared:json('probe/prepared-status.json'),
    timings:json('probe/timings.json'),witness:json('probe/witness.json'),stderr:file('stderr.log').toString()};
  assert.equal(verifyRocketRhiEvidence(evidence,images).passed,true);
});
test('actual direction receipts isolate horizon primary traversal cost',()=>{
  const r=validateRocketViewSweep(report,images,settings),[ground,horizon,sky]=r.states;
  assert.equal(ground.gpu.medianMs,3.211264);assert.equal(horizon.gpu.medianMs,7.143424);
  assert.equal(sky.gpu.medianMs,2.162688);
  assert.ok(horizon.passes['pro-trace'].medianMs>ground.passes['pro-trace'].medianMs*10);
  assert.ok(horizon.passes['pro-atmosphere'].medianMs<ground.passes['pro-atmosphere'].medianMs);
});
test('changed pose, missing pass, measured churn and altered output cannot qualify',()=>{
  for(const mutate of [r=>r.states[0].view.camPos.x++,r=>delete r.states[0].gpu[0].gpuPassMs['pro-trace'],
    r=>r.states[1].counters[0].textures++,r=>r.states[2].image.sha256='0'.repeat(64)]){
    const copy=structuredClone(report);mutate(copy);
    assert.throws(()=>validateRocketViewSweep(copy,images,settings));
  }
});
