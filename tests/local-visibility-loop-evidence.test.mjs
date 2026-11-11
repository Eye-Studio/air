import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {readLocalVisibilityLoopEvidence} from '../tools/local-visibility-loop-evidence.mjs';
import {LOCAL_VISIBILITY_BOUNDARY_METHODS} from '../tools/helpers/local-emitter-execution.mjs';

const direct=loadRocketEvidence(new URL('../docs/evidence/local-visibility-loop-direct-20261112/',import.meta.url),[]);
const read=name=>direct.blob(direct.archive.cases.loop.files[name]);
const verify=overrides=>readLocalVisibilityLoopEvidence('',{read:async name=>overrides?.[name]??read(name)});
const editJson=(name,fn)=>{const value=JSON.parse(read(name));fn(value);return {[name]:Buffer.from(JSON.stringify(value))};};

test('actual Direct pipeline source/layout execution preserves 18 cases and separate compile observation',async()=>{
  assert.equal(direct.manifest.sha256,'a28eaa0c252fe5de0e479a6048ef5531294d5cd66fde27fb034c276c103e2491');
  assert.deepEqual(await verify(),direct.manifest.result);
  assert.equal(direct.manifest.result.materialCompileGain,true);
  assert.equal(direct.manifest.result.defaultActivated,false);
  assert.ok(Object.isFrozen(LOCAL_VISIBILITY_BOUNDARY_METHODS));
  assert.ok(LOCAL_VISIBILITY_BOUNDARY_METHODS.every(m=>Math.fround(m)===m));
});

test('actual Specular family keeps its own source, 384-byte records and 18 exact cases',async()=>{
  const e=loadRocketEvidence(new URL('../docs/evidence/local-visibility-loop-specular-20261112/',import.meta.url),[]);
  assert.equal(e.manifest.sha256,'84752fb48653ea702c793f30f99f878c4cb23453ee95c27d5e94a43ec443692d');
  const result=await readLocalVisibilityLoopEvidence('',{read:async name=>e.blob(e.archive.cases.loop.files[name])});
  assert.deepEqual(result,e.manifest.result);assert.equal(result.kind,'specular');
  assert.equal(result.cases,18);assert.equal(result.materialCompileGain,true);
  assert.ok(e.blob(e.archive.cases.loop.files['probe/execution-seed.f32.bin']).length===64*384);
});

test('matching no-op outputs cannot replace actual positive-light and shadow witnesses',async()=>{
  const execution=JSON.parse(read('probe/execution-report.json')),report=JSON.parse(read('probe/report.json'));
  const seed=read('probe/execution-seed.f32.bin'),overrides={};
  for(const c of execution.cases){
    for(const role of ['canonical','candidate'])overrides['probe/execution-'+c.name+'-'+role+'.bin']=seed;
    c.canonicalSha256=createHash('sha256').update(seed).digest('hex');
    c.firstColor=[0,4,8].map(offset=>seed.readFloatLE(offset));
  }
  report.execution=execution;overrides['probe/report.json']=Buffer.from(JSON.stringify(report));
  overrides['probe/execution-report.json']=Buffer.from(JSON.stringify(execution));
  await assert.rejects(verify(overrides),/Positive light witness/);
});

test('source, output record and uniform threshold corruption reject',async()=>{
  const name='probe/visibility-loop.wgsl';
  await assert.rejects(verify({[name]:Buffer.concat([read(name),Buffer.from('\n// drift')])}));
  const output='probe/execution-line-clear-candidate.bin',raw=Buffer.from(read(output));raw[0]^=1;
  await assert.rejects(verify({[output]:raw}));
  const uniform='probe/execution-line-method-2.5-uniform.bin',u=Buffer.from(read(uniform));u.writeFloatLE(3,56);
  await assert.rejects(verify({[uniform]:u}));
  const line='probe/execution-lines.bin',data=Buffer.from(read(line));data[0]^=1;
  await assert.rejects(verify({[line]:data}));
  const gbuffer='probe/execution-gbuffer-1.bin',g=Buffer.from(read(gbuffer));g[0]^=1;
  await assert.rejects(verify({[gbuffer]:g}));
});

test('missing cases, activation claims and altered manifests cannot reuse the observation',async()=>{
  await assert.rejects(verify(editJson('probe/execution-report.json',v=>v.cases.pop())));
  await assert.rejects(verify(editJson('probe/report.json',v=>v.defaultActivated=true)));
  await assert.rejects(verify(editJson('probe/candidate-manifest.json',v=>v.bytesPerPixel=32)));
});

test('slow pipeline timings remain a failed material-gain observation, not a relabeled speedup',async()=>{
  const report=JSON.parse(read('probe/report.json')),timing=JSON.parse(read('probe/visibility-loop-timing.json'));
  timing.pipelineMs=report.records[0].pipelineMs*2;
  report.records[1]=timing;report.candidateTotalMs=timing.moduleMs+timing.pipelineMs;
  const result=await verify({'probe/report.json':Buffer.from(JSON.stringify(report)),
    'probe/visibility-loop-timing.json':Buffer.from(JSON.stringify(timing))});
  assert.equal(result.materialCompileGain,false);assert.equal(result.pipelineRatio,2);
  assert.equal(result.exact,true);assert.equal(result.defaultActivated,false);
});
