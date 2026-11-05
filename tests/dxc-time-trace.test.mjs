import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync}from'node:fs';
import {summarizeDxcTrace}from'../tools/summarize-dxc-time-trace.mjs';
const fixture=JSON.parse(readFileSync(new URL('../docs/evidence/dxc-llvm-20261105-input.json',import.meta.url),'utf8'));
const analyze=x=>summarizeDxcTrace(x.profile,x.trace,x.report,x.native);
test('actual source-bound profile reports separate passes, not summed nested scopes',()=>{
 const before=structuredClone(fixture),result=analyze(fixture);assert.deepEqual(fixture,before);
 assert.equal(result.topPassRows[0].name,'Inliner for always_inline functions');
 assert.equal(result.topPassRows[0].percentOfPassReport,52.1);
 assert.equal(result.artifactBytes['shader.dxil'],6319696);
 assert.equal(result.traceCompileMilliseconds,12408.812);
});
test('changed source/arguments, fake compiler events, incomplete reports and foreign files reject',()=>{
 for(const mutate of [x=>x.profile.sourceSha256='bad',x=>x.profile.arguments.push('-O3'),x=>x.profile.nativeArguments.pop(),
  x=>x.trace.traceEvents=x.trace.traceEvents.filter(e=>e.name!=='Compile'),
  x=>x.trace.traceEvents.find(e=>e.name==='Compile').dur=Infinity,
  x=>x.report=x.report.replace(/Total\r?\n/,'Missing\n'),x=>x.report=x.report.replace('10.8605','9'.repeat(400)),
  x=>x.profile.files[0].name='../outside',x=>x.profile.files.pop(),x=>x.profile.exitCode=1]){
  const copy=structuredClone(fixture);mutate(copy);assert.throws(()=>analyze(copy));
 }
});
