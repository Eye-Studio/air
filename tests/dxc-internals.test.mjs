import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync}from'node:fs';
import {analyzeDxcInternals}from'../tools/analyze-dxc-internals.mjs';
const input=JSON.parse(readFileSync(new URL('../docs/evidence/dxc-internals-20261105-input.json',import.meta.url),'utf8'));
test('actual nested API evidence preserves complete outer controls and source bytes',()=>{
 const before=structuredClone(input),result=analyzeDxcInternals(input);
 assert.deepEqual(input,before);assert.equal(result.outputsAndSemanticRecordsPreserved,true);
 assert.equal(result.nestedMilliseconds['dxc-validate-api'],145.778);
 assert.equal(result.hlslSourceBytes,138102);assert.equal(result.compilerArguments.at(-1),'-Od');
});
test('nested omissions, failures, policy/source changes and escaping durations reject',()=>{
 for(const mutate of [x=>x.onLog=x.onLog.split('\n').filter(line=>!line.includes('dxc-validate-api')).join('\n'),
  x=>x.onLog=x.onLog.replace('"phase":"dxc-compile-api"','"phase":"unknown"'),
  x=>x.onLog=x.onLog.replace('12476.697400000001','99999999'),
  x=>x.compilerRequest.arguments.pop(),x=>x.compilerRequest.arguments.push('-O3'),x=>x.compilerRequest.sourceBytes++,
  x=>x.hlslSource='X'+x.hlslSource.slice(1),x=>x.hlslSourceSha256='a'.repeat(64),
  x=>x.onReports[0].actualOutputSha256='a'.repeat(64)]){const copy=structuredClone(input);mutate(copy);assert.throws(()=>analyzeDxcInternals(copy));}
});
