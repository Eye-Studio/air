import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {conformingDepthRootWitnessFixture} from '../tools/conforming-depth-root-witness-gpu.mjs';
import {CONFORMING_ROOT_WITNESS_ABI as ABI,createConformingDepthRootWitnessPrograms,verifyConformingRootScalarControl,
  verifyConformingRootSeedControl} from '../tools/helpers/conforming-depth-root-witness.mjs';
import {loadRayTransport} from './helpers/ray-transport.mjs';

const data=await conformingDepthRootWitnessFixture(),h=await loadRayTransport('direct'),selector=h.window.EngineWgslModuleSelector;
const fn=(source,name)=>selector.functionRange(source,name).text;
const driver=readFileSync(new URL('../tools/conforming-depth-root-witness-gpu.mjs',import.meta.url),'utf8');

test('pinned archive yields only the eight recorded pixels and exact recorded depth bits, not F64 reconstructed rays',()=>{
  assert.equal(data.inputs.length,128);assert.equal(data.records.length,8);assert.equal(data.uniform.length,496);
  assert.equal(data.records.filter(r=>r.canonical>=0).length,4);
  for(const [i,r]of data.records.entries()){
    assert.equal(data.inputs.readUInt32LE(i*16),r.x);assert.equal(data.inputs.readUInt32LE(i*16+4),r.y);
    assert.equal(data.inputs.readFloatLE(i*16+8),r.canonical);assert.equal(data.inputs.readFloatLE(i*16+12),r.candidate);
    assert.equal(r.index,r.y*512+r.x);
  }
  assert.equal(ABI.deadlineMs,90000);assert.equal(ABI.resultBytes,144);
});

test('production camera and root/field helpers remain exact, scalar root-only and seed use original shell/range',()=>{
  for(const p of Object.values(data.programs))for(const name of ['proCameraRay','proScreenUv'])assert.equal(fn(p.code,name),fn(data.source,name));
  assert.equal(fn(data.programs.scalar.code,'intersectGlobalReliefDistance'),fn(data.source,'intersectGlobalReliefDistance'));
  assert.equal(fn(data.programs.field.code,'globalReliefField'),fn(data.source,'globalReliefField'));
  const scalar=fn(data.programs.scalar.code,'rootWitnessScalarMain');
  assert.match(scalar,/intersectGlobalReliefDistance\(ro,rd,0.01,1.0e12\)/);
  assert.doesNotMatch(scalar,/globalReliefField\(|seedReliefRoot\(/);
  const seed=fn(data.programs.seed.code,'rootWitnessSeedMain');
  assert.match(seed,/seedReliefRoot\(ro,rd,0.01,1.0e12,7u,11u\)/);assert.doesNotMatch(seed,/input\.candidate/);
  const kernel=fn(data.programs.seed.code,'seedReliefRoot');
  for(const anchor of ['var tEnter = max(minT, shell.x);','let tExit = min(maxT, shell.y);',
    'let stepLimit = select(GLOBAL_RELIEF_MAX_STEPS, 1024, globalRelief[0] >= 3.0);',
    'abs(fNext) <= tol','retryConservative = true;'])assert.ok(kernel.includes(anchor));
  const field=fn(data.programs.field.code,'rootWitnessFieldMain');
  assert.match(field,/if\(input.canonical>=0.0\)/);assert.match(field,/globalReliefField\(ro\+rd\*input.candidate\)/);
  assert.doesNotMatch(field,/intersectGlobalReliefDistance\(|seedReliefRoot\(/);
});

test('source drift is rejected before any module compilation, all bindings refer only to captured bytes',()=>{
  assert.throws(()=>createConformingDepthRootWitnessPrograms(data.source+'\n',selector,{}),/Exact archived/);
  for(const p of Object.values(data.programs)){
    const keys=p.bindGroups.flatMap((d,g)=>d.entries.map(e=>g+':'+e.binding));
    assert.deepEqual(keys,['0:0','0:18','3:0','3:1']);
    assert.equal(p.bindGroups[3].entries[1].buffer.minBindingSize,144);
  }
});

function fakeOutputs(){
  const scalar=Buffer.alloc(8*144),seed=Buffer.alloc(8*144);
  for(let i=0;i<8;i++){
    const at=i*144,t=data.inputs.readFloatLE(i*16+8),root=t<0?-1:t;
    for(const b of [scalar,seed]){
      [1,2,3,.01,0,0,-1,1e12].forEach((x,k)=>b.writeFloatLE(x,at+k*4));b.writeFloatLE(root,at+32);
    }
    seed.writeFloatLE(root,at+120);seed.writeFloatLE(200,at+112);
    seed.writeUInt32LE(root>=0?1:(i%2===0?0:2),at+128);seed.writeUInt32LE(1024,at+132);
    seed.writeUInt32LE(7,at+136);seed.writeUInt32LE(11,at+140);
  }
  return {scalar,seed};
}

test('successful scalar controls require recorded bits; negative sentinel never becomes a physical miss claim',()=>{
  const {scalar}=fakeOutputs(),result=verifyConformingRootScalarControl(data.inputs,scalar);
  assert.equal(result.successfulControls,4);assert.equal(result.records.filter(r=>r.recordedStatus==='negative-sentinel-budget-ambiguous').length,4);
  const bad=Buffer.from(scalar);bad.writeUInt32LE(bad.readUInt32LE(32)+1,32);
  assert.throws(()=>verifyConformingRootScalarControl(data.inputs,bad),/root bits/);
  const negative=Buffer.from(scalar);negative.writeFloatLE(123,4*144+32);
  const changed=verifyConformingRootScalarControl(data.inputs,negative);assert.equal(changed.records[4].successfulControlMatched,null);
  assert.equal(changed.records[4].scalarStatus,'nonnegative');
});

test('seed full state retains explicit pending/hit/miss and original root result, epoch and bounded steps',()=>{
  const {scalar,seed}=fakeOutputs(),r=verifyConformingRootSeedControl(scalar,seed);
  assert.deepEqual(r.counts,{pending:2,hit:4,miss:2,invalid:0});
  for(const [offset,value]of [[120,99],[128,3],[132,1025],[136,8]]){
    const b=Buffer.from(seed);if(offset===120)b.writeFloatLE(value,offset);else b.writeUInt32LE(value,offset);
    assert.throws(()=>verifyConformingRootSeedControl(scalar,b));
  }
});

test('driver gates seed compilation on scalar parity, records failures, uses one dispatch per entry and fences cleanup',()=>{
  assert.ok(driver.includes("for(const kind of ['scalar','seed','field'])"));
  assert.ok(driver.includes("if(kind==='scalar')report.scalarControl=verifyConformingRootScalarControl(data.inputs,bytes)"));
  assert.match(driver,/pass\.dispatchWorkgroups\(1,1,1\)/);assert.match(driver,/deadlineMs:ABI.deadlineMs/);
  assert.ok(driver.indexOf('await device.queue.onSubmittedWorkDone()')<driver.indexOf('for(const b of owned.reverse())'));
  assert.ok(driver.includes("finally{await save('report.json',report);}"));
  assert.doesNotMatch(driver,/prepareAdaptive|createPackedReliefSurface|advanceReliefRoot\(|Newton\(|timestamp-query/);
});

test('Naga checks the three actual archived-source entries without GPU execution',t=>{
  const validator=process.env.AIR_WGSL_VALIDATOR??fileURLToPath(new URL('../native/target/debug/wgsl-validate.exe',import.meta.url));
  if(!existsSync(validator)){t.skip('Existing Naga binary unavailable');return;}
  for(const [name,p]of Object.entries(data.programs)){
    const result=spawnSync(validator,[],{input:p.code,encoding:'utf8',timeout:30000,windowsHide:true});
    assert.ifError(result.error);assert.equal(result.status,0,name+': '+result.stderr+result.stdout);
  }
});

test('input field packet and every output buffer have disjoint artifact names',()=>{
  assert.ok(driver.includes("'field.bin':data.field"));
  assert.ok(driver.includes("await save('output-'+kind+'.bin',bytes)"));
  assert.doesNotMatch(driver,/await save\(kind\+'\.bin',bytes\)/);
  const names=['field.bin',...['scalar','seed','field'].map(k=>'output-'+k+'.bin')];
  assert.equal(new Set(names).size,names.length);
});
