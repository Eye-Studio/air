import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {attachTransmissionStatus} from '../env/browser/transmission-status.mjs';

test('transmission status labels opaque fallback, exposes explicit retry and retires with scene',async()=>{
  const dom=new JSDOM('<body></body>'),doc=dom.window.document,abort=new dom.window.AbortController();
  let state='unrequested',calls=0;
  const rhi={getTransmissionCompilationStatus:()=>({state,error:state==='error'?'bad shader':null}),
    retryTransmissionPreparation(){calls++;state='compiling';return Promise.resolve();}};
  const update=attachTransmissionStatus({rhi,signal:abort.signal,document:doc});
  const panel=doc.querySelector('[role=status]'),label=panel.querySelector('span'),button=panel.querySelector('button');
  for(const next of ['unrequested','compiling','prepared','error']){
    state=next;update();assert.match(label.textContent,/temporarily opaque; not final/);
    assert.equal(button.hidden,next!=='error');
  }
  assert.match(label.textContent,/bad shader/);button.click();
  await new Promise(resolve=>setImmediate(resolve));assert.equal(calls,1);assert.equal(button.hidden,true);
  state='ready';update();assert.equal(label.textContent,'Primary transmission ready');
  abort.abort();assert.equal(doc.querySelector('[role=status]'),null);
  const before=label.textContent;state='error';update();button.click();
  await new Promise(resolve=>setImmediate(resolve));assert.equal(calls,1);assert.equal(label.textContent,before);
  attachTransmissionStatus({rhi:null,signal:abort.signal,document:doc})();
  assert.equal(doc.body.children.length,0);dom.window.close();
});

test('Russian transmission status and retry have localized text',()=>{
  const dom=new JSDOM('<body></body>'),abort=new dom.window.AbortController();
  attachTransmissionStatus({signal:abort.signal,document:dom.window.document,language:'ru',
    rhi:{getTransmissionCompilationStatus:()=>({state:'error',error:'compile failed'})}});
  assert.match(dom.window.document.body.textContent,/временно непрозрачны/);
  assert.equal(dom.window.document.querySelector('button').textContent,'Повторить');
  abort.abort();dom.window.close();
});
