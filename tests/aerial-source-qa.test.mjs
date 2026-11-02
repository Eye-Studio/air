import test from 'node:test';
import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import {attachAerialSourceQA} from '../env/browser/aerial-source-qa.mjs';

function element(tag) {
  return {tag,children:[],handlers:{},disabled:false,checked:false,style:{},textContent:'',
    append(...items){this.children.push(...items);},
    addEventListener(name,fn){this.handlers[name]=fn;},remove(){this.removed=true;}};
}
function fixture(extra={}) {
  const body=element('body'),doc={body,createElement:element},controller=new AbortController();
  let selected='single-point-v3',resets=0;
  const requests=[],rhi={
    async prepareAerialSourceComparison(){return {reference:{capability:'full',producer:'full-p',resolve:'full-r'},
      candidate:{capability:'single-point-v3',producer:'single-p',resolve:'single-r'}};},
    setAerialFieldSourceMode(mode){selected=mode==='full'?'full':'single-point-v3';},
    setAerialFieldEnabled(value){assert.equal(value,true);},
    getAerialFieldStatus(){return {sourceCapability:selected};},
    async requestAerialSourceComparison(options){requests.push(options);return {analysis:{status:'PASS'}};},
    ...extra,
  };
  const result=attachAerialSourceQA({location:{hostname:'localhost',
    search:'?framePerf=1&aerialSourceCompare=1&aerialSourceSpecialization=1'},
    signal:controller.signal,rhi,document:doc,crypto:webcrypto,onSelectionChange(){resets++;}});
  const [legend,prepare,label,capture,omit,status]=result.panel.children,toggle=label.children[0];
  return {body,controller,rhi,prepare,toggle,capture,omit,status,requests,get resets(){return resets;}};
}
test('source UI requires exact loopback and both explicit source QA flags',()=>{
  for(const hostname of ['airengine.tech','localhost.example','192.168.2.80'])
    assert.equal(attachAerialSourceQA({location:{hostname,search:'?framePerf=1&aerialSourceCompare=1&aerialSourceSpecialization=1'},
      signal:new AbortController().signal,document:{}}),null);
  for(const search of ['', '?framePerf=1&aerialSourceCompare=1','?aerialSourceSpecialization=1&aerialSourceCompare=1'])
    assert.equal(attachAerialSourceQA({location:{hostname:'localhost',search},
      signal:new AbortController().signal,document:{}}),null);
});
test('explicit preparation hashes actual sources and starts the FULL field reference, with history reset',async()=>{
  const f=fixture();
  assert.equal(f.toggle.disabled,true);assert.equal(f.capture.disabled,true);
  await f.prepare.handlers.click();
  const status=JSON.parse(f.status.textContent);
  assert.equal(status.state,'ready');assert.equal(status.selected,'full');
  assert.match(status.identities.reference.producerSHA256,/^[a-f0-9]{64}$/);
  assert.notEqual(status.identities.reference.producerSHA256,status.identities.candidate.producerSHA256);
  assert.equal(f.toggle.disabled,false);assert.equal(f.capture.disabled,false);
  assert.equal(f.resets,1);
  f.toggle.checked=true;f.toggle.handlers.change();
  assert.equal(JSON.parse(f.status.textContent).selected,'single-point-v3');assert.equal(f.resets,2);
  await f.capture.handlers.click();await f.omit.handlers.click();
  assert.deepEqual(f.requests,[{omitProducer:false,expectedSource:'single-point-v3'},
    {omitProducer:true,expectedSource:'single-point-v3'}]);
  assert.equal(JSON.parse(f.status.textContent).omitProducer,true);
});
test('closed preparation cannot publish/select; explicit failures remain visible and retryable',async()=>{
  let resolve,selected=0;
  const f=fixture({prepareAerialSourceComparison:()=>new Promise(r=>{resolve=r;}),
    setAerialFieldSourceMode(){selected++;}});
  const pending=f.prepare.handlers.click();f.controller.abort();
  resolve({reference:{capability:'full',producer:'p',resolve:'r'},
    candidate:{capability:'single-point-v3',producer:'q',resolve:'s'}});
  await pending;assert.equal(selected,0);assert.equal(f.body.children[0].removed,true);
  const failed=fixture({async prepareAerialSourceComparison(){throw Error('controlled');}});
  await failed.prepare.handlers.click();
  assert.equal(JSON.parse(failed.status.textContent).state,'error');
  assert.equal(failed.prepare.disabled,false);assert.equal(failed.toggle.disabled,true);
});
