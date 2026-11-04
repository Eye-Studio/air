import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const html=await readFile(new URL('./fine-parent-secondary-gpu.html',import.meta.url),'utf8');
const contract=await readFile(new URL('../docs/fine-parent-secondary-contract.md',import.meta.url),'utf8');
const script=html.match(/<script type="module">([\s\S]*?)<\/script>/)[1];
const pure=script.match(/\/\/ BEGIN PURE HELPERS[^\n]*\n([\s\S]*?)\/\/ END PURE HELPERS/)[1];
const context=vm.createContext({Uint32Array,Float32Array});
vm.runInContext(pure+';globalThis.helpers={timingSchedule,timingSummary,validateRows};',context);
const {timingSchedule,timingSummary,validateRows}=context.helpers;

test('runner JavaScript parses, remains manual, and pins committed fixture metadata',()=>{
 assert.doesNotThrow(()=>new vm.Script(script));
 assert.match(script,/button\.addEventListener\('click',async/);
 assert.match(script,/\{once:true\}/);
 for(const value of ['5052','837891','secondaryMain']){assert.ok(contract.includes(value));assert.ok(script.includes(value));}
 assert.match(script,/f\.strideWords===8/);
 for(const name of ['uniforms.bin','rays.bin','canonical.bin','extended.bin','canonical-numeric.wgsl','extended-numeric.wgsl','canonical-timing.wgsl','extended-timing.wgsl'])assert.ok(script.includes(`'${name}'`));
 assert.ok(script.indexOf('await digest(bytes)')<script.indexOf('requestAdapter()'));
 assert.match(script,/actual===expected\.toLowerCase\(\)/);
 assert.doesNotMatch(script,/performance\.now|requestAnimationFrame|setInterval|setTimeout/);
});

test('pure timing schedule has 4 warmup pairs then 16 alternating AB/BA pairs of 8',()=>{
 const schedule=timingSchedule();assert.equal(schedule.length,20);
 assert.equal(schedule.filter(p=>p.warmup).length,4);
 assert.equal(schedule.filter(p=>!p.warmup).length,16);
 schedule.forEach((p,i)=>{
  assert.equal(p.pair,i);assert.equal(p.dispatches,8);assert.equal(p.warmup,i<4);
  assert.equal(p.arms.join(','),i%2?'extended,canonical':'canonical,extended');
 });
 const samples=Array.from({length:16},(_,i)=>(i+1)*8),copy=samples.slice();
 const summary=timingSummary(samples);assert.equal(summary.medianBatchMs,68);assert.equal(summary.medianPerDispatchMs,8.5);
 assert.deepEqual(samples,copy);
 for(const invalid of [[],samples.slice(1),[...samples.slice(1),NaN],[...samples.slice(1),0]])assert.throws(()=>timingSummary(invalid));
});

test('pure row checks reject NaN poison, incomplete rows, wrong arms and nonzero misses',()=>{
 const words=new Uint32Array(16),floats=new Float32Array(words.buffer);
 floats[0]=2;words.set([0,837891,0,7],4);
 floats[8]=-1;words.set([1,837891,0,3],12);
 assert.equal(validateRows(words,0,2,837891).ok,true);
 const poison=new Uint32Array(16).fill(0x7fc00000);
 assert.equal(validateRows(poison,0,2,837891).failures.length,2);
 words[6]=1;assert.equal(validateRows(words,0,2,837891).ok,false);words[6]=0;
 floats[9]=1;assert.equal(validateRows(words,0,2,837891).ok,false);floats[9]=0;
 floats[2]=Infinity;assert.equal(validateRows(words,0,2,837891).ok,false);floats[2]=0;
 words[15]=0x7fc00000;assert.equal(validateRows(words,0,2,837891).ok,false);
 assert.throws(()=>validateRows(words,0,3,837891));
});

test('packed word7 decodes low16 queries and high16 domain paths independently',()=>{
 const words=new Uint32Array(8);words.set([0,837891,1,(12<<16)|20],4);
 const result=validateRows(words,1,1,837891);
 assert.equal(result.ok,true);assert.equal(result.queryCount,20);assert.equal(result.domainPathCount,12);
 assert.ok(words[7]>1025);
 words[7]=(1025<<16)|1025;assert.equal(validateRows(words,1,1,837891).ok,true);
 for(const packed of [(1026<<16)|1026,(21<<16)|20,1026]){
  words[7]=packed;assert.equal(validateRows(words,1,1,837891).ok,false);
 }
});

test('source wiring separates four pipelines, arm packets, raw evidence and retirement',()=>{
 assert.match(script,/for\(const kind of \['numeric','timing'\]\)/);
 assert.match(script,/inputs\.get\(arm\+'\.bin'\)/);
 assert.match(script,/binding:18,resource:\{buffer:packet\}/);
 assert.match(script,/getBindGroupLayout\(1\),entries:\[\]/);assert.match(script,/getBindGroupLayout\(2\),entries:\[\]/);
 assert.match(script,/dispatch\(encoder,arm,'numeric',1\)/);assert.match(script,/dispatch\(encoder,arm,'timing',scheduled\.dispatches/);
 assert.match(script,/fill\(0x7fc00000\)/);assert.match(script,/report\[arm==='canonical'\?'words':'comparisonWords'\]=Array\.from\(words\)/);
 assert.match(script,/report\.timingUnavailable=true/);assert.match(script,/rawPairs\.push\(raw\)/);
 assert.match(script,/samples:16,batch:8/);assert.match(script,/rawMs\[arms\[arm\]\.index\]\.push\(batchMs\)/);
 assert.match(script,/extended\.domainPathCount>0/);
 assert.match(script,/beginNs:begin\.toString\(\),endNs:end\.toString\(\),batchMs/);
 for(const counter of ['uncapturedErrors','validationErrors','compilationErrors','pipelineFailures','deviceLosses'])assert.ok(script.includes(`report.${counter}++`)||script.includes(`report.${counter}+=`));
 assert.match(script,/getCompilationInfo\(\)/);assert.match(script,/pushErrorScope\('validation'\)/);assert.match(script,/popErrorScope\(\)/);
 const cleanup=script.slice(script.indexOf('await Promise.allSettled([...pendingMaps])'));
 assert.ok(cleanup.indexOf('onSubmittedWorkDone()')<cleanup.indexOf('resource.destroy()'));
 assert.ok(cleanup.indexOf('resource.destroy()')<cleanup.indexOf('device?.destroy()'));
 assert.match(script,/finally\{pendingMaps.delete\(p\);if\(buffer.mapState==='mapped'\)buffer.unmap\(\);\}/);
});
