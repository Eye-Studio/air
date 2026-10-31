import test from 'node:test';
import assert from 'node:assert/strict';
import {attachProgressiveCoreStatus} from '../env/browser/progressive-core-status.mjs';
test('preview status never calls pending or failed core final; retirement removes UI and stops updates',()=>{
  const abort=new AbortController(),nodes=[];let state='preview';
  const doc={body:{append:node=>nodes.push(node)},createElement:()=>({style:{},setAttribute(){},remove(){nodes.splice(nodes.indexOf(this),1);}})};
  const update=attachProgressiveCoreStatus({signal:abort.signal,document:doc,rhi:{getCoreCompilationStatus:()=>({state,error:'bad shader'})}});
  const label=nodes[0];assert.match(label.textContent,/PREVIEW/);
  state='prepared';update();assert.match(label.textContent,/not final rendering/);
  state='error';update();assert.match(label.textContent,/PREVIEW FAILED: bad shader/);
  state='ready';update();assert.match(label.textContent,/Canonical core ready/);
  abort.abort();assert.equal(nodes.length,0);const before=label.textContent;state='error';update();assert.equal(label.textContent,before);
  const stopped=attachProgressiveCoreStatus({signal:abort.signal,document:doc,rhi:null});stopped();assert.equal(nodes.length,0);
});

test('public status is localized, hides only at ready and retains visible failures',()=>{
  for(const language of ['en','ru']) {
    const abort=new AbortController();let label,state='preview';
    const doc={body:{append:node=>{label=node;}},createElement:()=>({style:{},setAttribute(){},remove(){}})};
    const update=attachProgressiveCoreStatus({signal:abort.signal,document:doc,language,compact:true,
      rhi:{getCoreCompilationStatus:()=>({state,error:'compile failed'})}});
    assert.equal(label.hidden,false);
    assert.match(label.textContent,language==='ru'?/\u041f\u0440\u0435\u0434\u043f\u0440\u043e\u0441\u043c\u043e\u0442\u0440/:/Preview/);
    state='prepared';update();assert.equal(label.hidden,false);
    state='ready';update();assert.equal(label.hidden,true);
    state='error';update();assert.equal(label.hidden,false);assert.match(label.textContent,/compile failed/);
    abort.abort();
  }
});
