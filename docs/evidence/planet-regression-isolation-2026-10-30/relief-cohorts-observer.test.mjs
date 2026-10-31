import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const source=readFileSync(new URL('./relief-cohorts-observer.js',import.meta.url),'utf8');
test('observer preserves frozen transactions, asynchronous readiness and original frame/disposal calls',async()=>{
  let node,commits=0,frames=0,disposed=0;
  const listeners={},window={},context={window,performance:{now:()=>1},
    setInterval(){return 1;},clearInterval(){},
    document:{getElementById:()=>node,createElement:()=>({style:{}}),body:{append(value){node=value;}}}};
  window.addEventListener=(name,fn)=>listeners[name]=fn;
  vm.runInNewContext(source,context);
  const tx=Object.freeze({commit(){commits++;},dispose(){},isReady(){return true;}});
  const original={getReliefSourceStatus:()=>({current:'overview-v1'}),
    prepareGlobalRelief:async()=>tx,beginFrame(){frames++;return 12;},dispose(){disposed++;}};
  window.createRHI=async()=>original;
  const rhi=await window.createRHI(null,{reliefSourceCapability:'overview-v1'});
  const result=await rhi.prepareGlobalRelief(new Float32Array(16));
  assert.equal(result.isReady(),true);result.commit();result.dispose();
  assert.equal(rhi.beginFrame({skipSceneRender:false}),12);rhi.beginFrame({skipSceneRender:true});
  await rhi.dispose(); assert.equal(commits,1);assert.equal(frames,2);assert.equal(disposed,1);
  const evidence=JSON.parse(node.textContent);
  assert.equal(evidence.realFrames,1);assert.equal(evidence.generatedFrames,1);
  assert.deepEqual(evidence.events.map(x=>x.event),['create','created','packet-prepare','packet-prepared','packet-commit','dispose','disposed']);
  listeners.error({message:'control'});assert.deepEqual(JSON.parse(node.textContent).errors,['control']);
});
