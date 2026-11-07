import test from 'node:test';
import assert from 'node:assert/strict';
import { realSourceSession } from './helpers/pro-real-source-session.mjs';

for(const legacyPostRelief of [true,false])test(`real Lab/Earth/Lab lifecycle: ${legacyPostRelief?'legacy declarations':'isolated post targets'}`,async()=>{
  const f=await realSourceSession({legacyPostRelief});
  async function prepare(options){
    const graph=await f.create(options);
    await graph.compileReflectionPasses({skipIndirect:true});
    await graph.ensureOutputDof();
    return graph;
  }
  const lab=await prepare({});
  const first=f.snapshot();
  await lab.stopCompilation();
  const earth=await prepare({worldGeometry:true,globalRelief:true,reliefSourceCapability:'single-point-v3'});
  const second=f.snapshot();
  await earth.stopCompilation();
  const beforeReturn=f.modules;
  const returned=await prepare({});
  const third=f.snapshot();
  assert.equal(first.observedModuleCalls,21);
  assert.equal(second.observedModuleCalls,legacyPostRelief?42:41);
  assert.equal(second.hits,legacyPostRelief?0:1);
  assert.equal(third.hits,legacyPostRelief?21:22);
  assert.equal(f.modules,beforeReturn,'Lab reentry must reuse all requested real-source pipelines');
  assert.equal(third.entries,second.observedModuleCalls,'every built pipeline remains retained');
  for(const name of Object.keys(lab.pipelines))assert.equal(returned.pipelines[name],lab.pipelines[name],name);
  await returned.stopCompilation();
});

for(const legacyPostRelief of [true,false])test(`real Earth cohort change: ${legacyPostRelief?'legacy declarations':'isolated post targets'}`,async()=>{
  const f=await realSourceSession({legacyPostRelief});
  const graph=await f.create({worldGeometry:true,globalRelief:true,reliefSourceCapability:'single-point-v3'});
  await graph.compileReflectionPasses({skipIndirect:true});
  await graph.ensureOutputDof();
  const original={...graph.pipelines};
  assert.equal(f.modules,21);
  const transaction=await graph.prepareReliefSourceCapability('point-pair-v3-v4');
  assert.equal(transaction.isReady(),true);
  transaction.commit();
  assert.equal(f.modules,34,'existing cohort reuse remains unchanged');
  assert.equal(f.snapshot().hits,8);
  for(const name of ['resolve','output','outputDof'])
    assert.equal(graph.pipelines[name],original[name],name);
  transaction.dispose();
  await graph.stopCompilation();
});
