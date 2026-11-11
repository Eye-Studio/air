import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {PNG} from 'pngjs';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {decodeHalf} from '../tools/dof-prefilter-gpu.mjs';
import {instrumentPrimaryTerrainCounters,summarizePrimaryTerrainCounters} from '../tools/helpers/primary-terrain-counters.mjs';
import {verifyRocketRhiEvidence} from '../tools/rocket-rhi-evidence.mjs';
const root=new URL('../',import.meta.url),base=new URL('docs/evidence/rocket-terrain-counters-20261111/',root);
const packed=readFileSync(new URL('captures.json.gz',base)),manifest=JSON.parse(readFileSync(new URL('manifest.json',base)));
const archive=JSON.parse(gunzipSync(packed)),parentBytes=readFileSync(new URL(archive.parent.path,root));
const parent=JSON.parse(gunzipSync(parentBytes)),sha=b=>createHash('sha256').update(b).digest('hex');
const blob=key=>Buffer.from(archive.blobs[key]??parent.blobs[key],'base64');
const file=(run,path)=>blob(archive.runs[run].files[path]),json=(run,path)=>JSON.parse(file(run,path));

test('diagnostic source transformation and raw output archive authenticate independently',async()=>{
  assert.equal(packed.length,manifest.bytes);assert.equal(sha(packed),manifest.sha256);assert.equal(sha(parentBytes),archive.parent.sha256);
  for(const [key,value]of Object.entries(archive.blobs))assert.equal(sha(Buffer.from(value,'base64')),key);
  for(const r of Object.values(archive.runs)){
    for(const key of [...Object.values(r.files),...Object.values(r.sources)])assert.equal(sha(blob(key)),key);
    for(const s of JSON.parse(blob(r.files['probe/source-provenance.json'])).files)assert.equal(r.sources[s.relativePath],s.sha256);
  }
  const h=await loadRayTransport('glass'),records=json('instrumented','probe/trace-counter-modules.json');
  assert.equal(records.length,1);
  const original=file('instrumented','probe/trace-counter-original-0.wgsl'),modified=file('instrumented','probe/trace-counter-instrumented-0.wgsl');
  assert.equal(sha(original),records[0].originalSha256);assert.equal(sha(modified),records[0].instrumentedSha256);
  assert.equal(instrumentPrimaryTerrainCounters(original.toString(),h.window.EngineWgslModuleSelector.functionRange),modified.toString());
});
test('actual half-float readbacks reconstruct all counters and preserve ordinary final display bytes',()=>{
  const owner=json('instrumented','owner.json'),status=json('instrumented','probe/prepared-status.json');
  assert.equal(owner.passed,true);assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);
  assert.equal(status.core.state,'ready');assert.equal(status.reflection.base,'ready');
  const report=json('instrumented','probe/trace-counter-results.json');assert.deepEqual(report.errors,[]);assert.deepEqual(report.diagnostics,[]);
  assert.deepEqual(report.states.map(s=>s.name),['ground','horizon','sky']);
  const summaries=[];
  for(const state of report.states){
    const raw=file('instrumented','probe/trace-counters-'+state.name+'.bin');assert.equal(raw.length,512*320*8);assert.equal(sha(raw),state.sha256);
    const values=new Float32Array(512*320*2);
    for(let i=0;i<512*320;i++){values[i*2]=decodeHalf(raw.readUInt16LE(i*8+4));values[i*2+1]=decodeHalf(raw.readUInt16LE(i*8+6));}
    const summary=summarizePrimaryTerrainCounters(values);summaries.push(summary);
    assert.deepEqual({...state,name:undefined,sha256:undefined},{...summary,name:undefined,sha256:undefined});
  }
  assert.equal(summaries[0].steps.maximum,10);assert.equal(summaries[1].steps.total,7619369);
  assert.equal(summaries[1].steps.histogram[1024],931);assert.equal(summaries[2].steps.maximum,12);
  for(const name of ['rigid-on','rigid-off','view-ground','view-horizon','view-sky']){
    const decode=r=>PNG.sync.read(file(r,'probe/'+name+'.png')).data;
    assert.ok(decode('reference').equals(decode('instrumented')),'Ordinary image parity: '+name);
  }
});
test('instrumented receipt cannot be accepted as ordinary RHI performance evidence',()=>{
  const r='instrumented',evidence={owner:json(r,'owner.json'),report:json(r,'probe/report.json'),prepared:json(r,'probe/prepared-status.json'),
    timings:json(r,'probe/timings.json'),witness:json(r,'probe/witness.json'),stderr:file(r,'stderr.log').toString()};
  assert.equal(evidence.report.traceCounters,true);assert.equal(json(r,'probe/input-settings.json').traceCounters,true);
  assert.throws(()=>verifyRocketRhiEvidence(evidence,{}),/do not qualify performance/);
});
