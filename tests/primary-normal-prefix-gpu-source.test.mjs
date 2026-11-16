import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync,existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {reliefFieldGpuFixture} from '../tools/relief-field-gpu-probe.mjs';
import {primaryNormalPrefixGpuFixture,primaryPrefixSampleReference} from '../tools/primary-normal-prefix-gpu.mjs';

const data=await primaryNormalPrefixGpuFixture();
const h=await loadRayTransport('direct'),selector=h.window.EngineWgslModuleSelector;
const driver=readFileSync(new URL('../tools/primary-normal-prefix-gpu.mjs',import.meta.url),'utf8');
const sha=b=>createHash('sha256').update(b).digest('hex');

test('19 authenticated domains use original rays, proposed ends and original scalar helpers',()=>{
  const captured=unzipSync(readFileSync(new URL('../docs/evidence/primary-segment-feasibility-20261116.zip',import.meta.url)));
  const raw=Buffer.from(captured['probe/output.bin']);
  assert.equal(data.contexts.length,19);assert.equal(data.fixture.input.length,19*96);
  for(let i=0;i<19;i++){
    assert.equal(data.contexts[i].t1,data.cpu.rows[i].proposal.t1);
    assert.equal(data.contexts[i].t0,data.cpu.rows[i].proposal.t0);
    assert.equal(data.fixture.rows[i].samples.length,5);
    assert.deepEqual(data.contexts[i].origin,[0,4,8].map(k=>raw.readFloatLE(i*48+k)));
    assert.deepEqual(data.contexts[i].direction,[16,20,24].map(k=>raw.readFloatLE(i*48+k)));
    assert.ok(Math.abs(Math.hypot(...data.contexts[i].direction)-1)<2e-5);
  }
  for(const m of data.reference.matchAll(/\bfn\s+(\w+)\s*\(/g)){
    if(m[1]==='primaryPrefixReferenceMain')continue;
    assert.equal(selector.functionRange(data.reference,m[1]).text,selector.functionRange(data.original,m[1]).text);
  }
  for(const name of ['globalReliefField','globalReliefLatLon','globalReliefSampleHeight','globalReliefPointSampleAt'])
    assert.ok(selector.functionRange(data.reference,name));
  assert.ok(!data.reference.includes('pointPairReliefSource:'));
});

test('guarded adapter retains only exact original point helpers in executable bound closure',()=>{
  assert.ok(data.adapted.startsWith('// pointPairReliefSource:v3-v4-parent1\n'));
  assert.deepEqual(Object.keys(data.sources),['radial','point','parent','compose']);
  for(const [stage,source]of Object.entries(data.sources)){
    const names=[...source.matchAll(/\bfn\s+(globalRelief\w+)\s*\(/g)].map(m=>m[1]).sort();
    assert.deepEqual(names,stage==='point'?['globalReliefPointFrameAt','globalReliefPointVector']:[]);
    for(const name of names)assert.equal(selector.functionRange(source,name).text,selector.functionRange(data.original,name).text);
    assert.doesNotMatch(source,/\bfn\s+(?:globalReliefField|airFinitePointAngle)\s*\(/);
  }
  assert.ok(driver.includes('assertPointPairReliefPacket(f.field)'));
  assert.ok(driver.includes('canonicalGraph:true,tightSmoothstep:true'));
});

test('legacy 2461 fixture input and hierarchy remain byte-identical to archived generation',()=>{
  const e=loadRocketEvidence(new URL('../docs/evidence/relief-field-gpu-20261112/',import.meta.url),[]);
  const p=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]);
  const c=loadRocketEvidence(new URL('../docs/evidence/composed-relief-controls-20261111/',import.meta.url),[]);
  const field=p.blob(p.archive.cases.attribution.files['probe/global-relief.bin']);
  const rows=JSON.parse(c.blob(c.archive.cases.composed.files['probe/contexts.json']));
  const old=reliefFieldGpuFixture(field,rows);
  const ref=name=>e.blob(e.archive.cases.field.files['probe/'+name]);
  assert.deepEqual(old.input,ref('input.bin'));
  assert.equal(sha(old.packet),JSON.parse(ref('report.json')).packetSha256);
  for(const invalid of [[],Array(2462),{length:19},null])assert.throws(()=>reliefFieldGpuFixture(field,invalid),/count/);
  assert.equal(reliefFieldGpuFixture(field,[rows[0]]).input.length,96);
});

test('strict eight-channel synthesis rejects missing/nonfinite original samples',()=>{
  const work=Buffer.alloc(19*96),samples=Buffer.alloc(19*160);
  for(let i=0;i<samples.length;i+=4)samples.writeFloatLE(i/4+.25,i);
  const reference=primaryPrefixSampleReference(work,samples);assert.equal(reference.length,19*240);
  for(let i=0;i<19;i++)assert.deepEqual(reference.subarray(i*240+80,(i+1)*240),samples.subarray(i*160,(i+1)*160));
  assert.throws(()=>primaryPrefixSampleReference(work,samples.subarray(4)));
  samples.writeFloatLE(NaN,0);assert.throws(()=>primaryPrefixSampleReference(work,samples),/finite/);
});

test('driver retains ordered five-pass runs, poisoned missing-camera control, progress and fenced cleanup',()=>{
  assert.ok(driver.includes("const stages=[['radial',actor],['point',actor],['parent',actor],['point',camera],['compose',actor]]"));
  assert.ok(driver.includes('for(let i=0;i<5;i++)'));
  assert.ok(driver.includes("poison(work);await progress('dispatch','missing-camera')"));
  assert.ok(driver.includes('stages.filter((_,i)=>i!==3)'));
  assert.ok(driver.includes('checkReliefSplitSamples(bytes,reference)'));
  assert.ok(driver.includes('checkReliefMissingCamera(negative,firstReference)'));
  for(const phase of ['module','validation','pipeline'])assert.ok(driver.includes(`await progress('${phase}',name)`));
  assert.ok(driver.includes('await device.queue.onSubmittedWorkDone()'));
  assert.ok(driver.includes('deadlineMs:180000'));
  assert.ok(driver.includes("finally{await save('report.json',report)}")||driver.includes("finally{await save('report.json',report);}"));
});

test('Naga validates actual four bounds modules and original scalar reference without GPU',t=>{
  const validator=process.env.AIR_WGSL_VALIDATOR??fileURLToPath(new URL('../native/target/debug/wgsl-validate.exe',import.meta.url));
  if(!existsSync(validator)){t.skip('Existing Naga validator unavailable');return;}
  for(const [name,source]of Object.entries({...data.sources,reference:data.reference})){
    const result=spawnSync(validator,[],{input:source,encoding:'utf8',timeout:30000,windowsHide:true});
    assert.ifError(result.error);assert.equal(result.status,0,name+': '+result.stderr+result.stdout);
  }
});
