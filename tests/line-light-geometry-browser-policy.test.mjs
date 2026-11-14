import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const source=readFileSync(new URL('../env/browser/app.js',import.meta.url),'utf8');
const start=source.indexOf('function shouldOmitLineLightGeometry('),end=source.indexOf('function shouldUseProgressiveCore(',start);
const scope={URLSearchParams};vm.runInNewContext(source.slice(start,end),scope);
test('geometry omission requires explicit unique loopback Rocket profiling parameters',()=>{
  const input={hostname:'localhost',search:'?framePerf=1&omitLineLightGeometry=1',rocketMission:true};
  for(const hostname of ['localhost','127.0.0.1','[::1]'])assert.equal(scope.shouldOmitLineLightGeometry({...input,hostname}),true);
  for(const override of [{hostname:'airengine.tech'},{hostname:'localhost.evil.test'},{rocketMission:false},
    {search:''},{search:'?omitLineLightGeometry=1'},{search:'?framePerf=1'},
    {search:'?framePerf=1&omitLineLightGeometry=1&omitLineLightGeometry=0'},
    {search:'?framePerf=1&framePerf=1&omitLineLightGeometry=1'}])
    assert.equal(scope.shouldOmitLineLightGeometry({...input,...override}),false);
  assert.match(source,/lineLightGeometry=!shouldOmitLineLightGeometry/);
  assert.match(source,/localEmitterDemand,\s*lineLightGeometry,/);
});
