import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('compilation phase telemetry requires unique loopback profiling flags before any GPU acquisition',()=>{
  const requests=[],window={EngineWebGPUPipelineCache:{create(options){requests.push(options);return {};}}};
  vm.runInNewContext(read('rhi/webgpu-device-session.js'),{window,URLSearchParams,
    location:{hostname:'localhost',search:'?framePerf=1&compilePhasePerf=1'}});
  assert.equal(requests.length,1);assert.equal(requests[0].observeCompilation,true);
  const requested=window.EngineWebGPUDeviceSession.compilationPhasesRequested;
  const base={hostname:'localhost',search:'?framePerf=1&compilePhasePerf=1'};
  for(const hostname of ['localhost','127.0.0.1','[::1]'])assert.equal(requested({...base,hostname}),true);
  for(const override of [{hostname:'airengine.tech'},{hostname:'localhost.example'},
    {search:'?compilePhasePerf=1'},{search:'?framePerf=1'},
    {search:'?framePerf=1&compilePhasePerf=1&compilePhasePerf=0'},
    {search:'?framePerf=1&framePerf=1&compilePhasePerf=1'}])assert.equal(requested({...base,...override}),false);
  assert.equal(requested(null),false);
  assert.match(read('env/browser/app.js'),/deviceSession: window\.EngineWebGPUDeviceSession\?\.snapshot\?\.\(\) \?\? null/);
  assert.match(read('rhi/webgpu-pro-pipelines.js'),/getCompute\(device, \{ code, entryPoint, diagnosticStageId: passId,/);
});
