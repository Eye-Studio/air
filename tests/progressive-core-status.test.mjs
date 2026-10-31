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

test('Russian status distinguishes preview, compilation, publication and error without English state labels',()=>{
  const abort=new AbortController(),nodes=[];let state='preview';
  const doc={body:{append:node=>nodes.push(node)},createElement:()=>({style:{},setAttribute(){},remove(){nodes.splice(nodes.indexOf(this),1);}})};
  const update=attachProgressiveCoreStatus({signal:abort.signal,document:doc,language:'ru-RU',rhi:{getCoreCompilationStatus:()=>({state,error:'GPU отказ'})}});
  for(const [next,word]of [['preview','ожидание'],['compiling','компиляция'],['prepared','готово к включению'],['closed','закрыто']]){
    state=next;update();assert.match(nodes[0].textContent,/не окончательный вид/);assert.ok(nodes[0].textContent.includes(word));
    assert.doesNotMatch(nodes[0].textContent,/PREVIEW|canonical|prepared|compiling/);
  }
  state='ready';update();assert.match(nodes[0].textContent,/Основной рендер готов/);assert.match(nodes[0].textContent,/отдельно/);
  state='error';update();assert.match(nodes[0].textContent,/Ошибка основного рендера: GPU отказ/);
  abort.abort();assert.equal(nodes.length,0);
});
