import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const source=readFileSync('rhi/webgpu.js','utf8');
const start=source.indexOf('      async requestSpecularCapture('),end=source.indexOf('      getSpecularCaptureStatus()',start);
function deferred(){let resolve;const promise=new Promise(r=>resolve=r);return{promise,resolve};}
test('concurrent actual RHI requests share serialized creation, including a delayed old owner close',async()=>{
  for(const oldOwner of [false,true]){
    const close=deferred(),result=deferred();let creations=0,requests=0;
    const context={captureReadback:true,disposed:false,encoder:null,device:{},capturePreparation:null,
      specularCapture:oldOwner?{getStatus:()=>({state:'complete'}),close:()=>close.promise}:null,
      proPipelines:{isCoreReady:()=>true,hasReflectionPasses:()=>true},
      window:{EngineSpecularFrameCapture:{create(){creations++;return{request(){requests++;return result.promise}}}}}};
    assert.ok(start>=0&&end>start);
    const request=vm.runInNewContext('({'+source.slice(start,end)+'}).requestSpecularCapture',context);
    const first=request(),second=request();close.resolve();
    await new Promise(r=>setImmediate(r));
    assert.equal(creations,1);assert.equal(requests,1);
    const value={frame:7};result.resolve(value);
    assert.equal(await first,value);assert.equal(await second,value);
    assert.equal(context.capturePreparation,null);
  }
});
