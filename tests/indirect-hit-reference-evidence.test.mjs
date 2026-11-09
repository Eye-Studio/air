import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {packIndirectHitInputs,compareIndirectHitReference,summarizeIndirectHitQualification}
  from '../tools/helpers/indirect-hit-validation.mjs';

const root=new URL('../docs/evidence/indirect-hit-reference-20261109/',import.meta.url);
const json=async name=>JSON.parse(await readFile(new URL(name,root)));
test('actual hit reference artifacts authenticate raw inputs, shader requests and process scope',async()=>{
  const index=await json('index.json');
  for(const [name,pin] of Object.entries(index.files)) {
    const bytes=await readFile(new URL(name,root));assert.equal(bytes.length,pin.bytes,name);
    assert.equal(createHash('sha256').update(bytes).digest('hex'),pin.sha256,name);
  }
  const receipt=await json('process-receipt.json'),report=await json('report.json');
  assert.equal(receipt.childExitCode,0);assert.equal(receipt.allNineCasesPassed,true);
  assert.equal(receipt.gameActivated,false);assert.equal(report.passed,true);assert.deepEqual(report.errors,[]);
  assert.equal(report.records.length,11);
  for(const record of report.records) {
    const request=await json(record.id+'-request.json');
    assert.equal(request.sha256,record.sha256);
    assert.equal(index.files[record.id+'.wgsl'].sha256,record.sha256);
  }
  assert.equal((await readFile(new URL('smoke-spheres.bin',root))).length,32*64);
  assert.equal((await readFile(new URL('smoke-boxes.bin',root))).length,32*96);
});

test('reconstruct nine actual comparisons from lane captures and independent raw reference words',async()=>{
  const report=await json('report.json'),results=[];let maxDelta=0,litCompleted=0;
  for(const recorded of report.smoke.results) {
    const mode=recorded.mode,raw=await json('smoke-'+mode+'.json'),reference=await json('smoke-'+mode+'-reference.json');
    const input=packIndirectHitInputs(raw.lanes,1,{allowInactive:mode==='no-gi'});
    assert.deepEqual(Array.from(new Uint32Array(input.buffer)),reference.inputWords);
    const comparison=compareIndirectHitReference(raw.lanes,reference.output.map(v=>v==='NaN'?NaN:v),raw.frame,
      {omittedHit:mode==='missing-hit-root',allowInactive:mode==='no-gi'});
    assert.deepEqual(comparison,recorded.comparison);
    for(const hit of comparison)if(!hit.pending) {
      maxDelta=Math.max(maxDelta,...hit.actual.slice(0,3).map((v,c)=>Math.abs(v-hit.reference[c])));
      if(hit.lit&&hit.energy>1e-5)litCompleted++;
    }
    for(const suffix of ['-validation','-reference-validation'])
      assert.equal((await json('smoke-'+mode+suffix+'.json')).message,null);
    results.push({...raw,comparison});
  }
  assert.equal(summarizeIndirectHitQualification(results).passed,true);
  assert.equal(maxDelta,0);assert.ok(litCompleted>=4);
  const missing=results.find(r=>r.mode==='missing-hit-root');
  assert.ok(missing.comparison.some(h=>h.pending&&h.energy>1));
  const sunOff=results.find(r=>r.mode==='sun-off');assert.deepEqual(sunOff.output,[0,0,0,7.25]);
});
