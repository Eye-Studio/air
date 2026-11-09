import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {compareIndirectHitReference,compareIndirectComposedReference,summarizeIndirectHitQualification}
  from '../tools/helpers/indirect-hit-validation.mjs';

const root=new URL('../docs/evidence/indirect-composed-reference-20261109/',import.meta.url);
const json=async name=>JSON.parse(await readFile(new URL(name,root)));
const numbers=a=>a.map(v=>v==='NaN'?NaN:v);
test('actual composed run retains exact bytes, all requests and reused root pipeline identity',async()=>{
  const index=await json('index.json'),report=await json('report.json');
  for(const [name,pin] of Object.entries(index.files)) {
    const bytes=await readFile(new URL(name,root));assert.equal(bytes.length,pin.bytes,name);
    assert.equal(createHash('sha256').update(bytes).digest('hex'),pin.sha256,name);
  }
  assert.equal(report.passed,true);assert.deepEqual(report.errors,[]);
  assert.equal(report.records.length,17);assert.equal(report.smoke.composedReferencePassed,true);
  for(const record of report.records) {
    const request=await json(record.id+'-request.json');
    assert.equal(request.sha256,record.sha256);assert.equal(index.files[record.id+'.wgsl'].sha256,record.sha256);
  }
  for(const id of ['skyRef-firstRoot','skyRef-volumeRoot'])
    assert.equal(report.records.find(r=>r.id===id).reuses,'hitRoot');
  const receipt=await json('process-receipt.json');
  assert.equal(receipt.childExitCode,0);assert.equal(receipt.gameActivated,false);
});

test('reconstruct complete composed results from independent raw hit/sky inputs and 27 null scopes',async()=>{
  const report=await json('report.json'),fixture=await json('smoke-fixture.json'),results=[];
  let maxError=0;
  for(const recorded of report.smoke.results) {
    const mode=recorded.mode,raw=await json('smoke-'+mode+'.json');
    const hit=await json('smoke-'+mode+'-reference.json'),sky=await json('smoke-'+mode+'-sky-reference.json');
    const rays=new Float32Array(raw.lanes.flatMap(l=>[...l.origin,...l.direction]));
    assert.deepEqual(Array.from(new Uint32Array(rays.buffer)),sky.inputWords);
    for(const [name,offset] of [['east',4],['up',8],['north',12]])
      assert.deepEqual(sky.config.slice(offset,offset+3),fixture.surface[name].map(Math.fround));
    const hitValues=numbers(hit.output),skyValues=numbers(sky.output);
    if(mode==='no-gi')assert.ok(skyValues.every(Number.isNaN));
    else for(let i=0;i<4;i++){assert.equal(skyValues[i*4+3],1);assert.ok(skyValues.slice(i*4,i*4+3).every(Number.isFinite));}
    const comparison=compareIndirectHitReference(raw.lanes,hitValues,raw.frame,
      {omittedHit:mode==='missing-hit-root',allowInactive:mode==='no-gi'});
    const composed=compareIndirectComposedReference(raw,hitValues,skyValues);
    assert.deepEqual(comparison,recorded.comparison);assert.deepEqual(composed,recorded.composed);
    if(!composed.omitted)maxError=Math.max(maxError,composed.maxError);
    for(const suffix of ['-validation','-reference-validation','-sky-validation'])
      assert.equal((await json('smoke-'+mode+suffix+'.json')).message,null);
    if(mode==='active') {
      const black=skyValues.map((v,i)=>i%4===3?v:0);
      assert.throws(()=>compareIndirectComposedReference(raw,hitValues,black),'All-black sky cannot hide behind direct light');
    }
    results.push({...raw,comparison});
  }
  assert.equal(summarizeIndirectHitQualification(results).passed,true);
  assert.equal(maxError,(await json('process-receipt.json')).composedMaxAbsoluteDifference);
});
