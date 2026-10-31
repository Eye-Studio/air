import test from 'node:test';
import assert from 'node:assert/strict';
import {attachAerialComparisonQA} from '../env/browser/aerial-comparison-qa.mjs';

test('comparison UI is absent unless explicitly profiled on exact loopback',()=>{
  const signal=new AbortController().signal;
  for(const hostname of ['airengine.tech','192.168.2.80','localhost.evil','localhost']) {
    for(const search of ['', '?aerialCompare=1','?framePerf=1','?framePerf=1&aerialCompare=1']) {
      if(hostname==='localhost'&&search.includes('framePerf=1&aerialCompare=1'))continue;
      assert.equal(attachAerialComparisonQA({signal,location:{hostname,search},rhi:null,
        document:{createElement(){assert.fail('unrequested allocation');}}}),null);
    }
  }
});

test('manual preparation and capture stay explicit, errors visible, abort removes UI',async()=>{
  const abort=new AbortController(),nodes=[];let prepares=0,captures=0;
  const doc={body:{append:node=>nodes.push(node)},createElement(){return {style:{},children:[],listeners:{},
    append(...children){this.children.push(...children);},addEventListener(name,callback){this.listeners[name]=callback;},
    remove(){nodes.splice(nodes.indexOf(this),1);}};}};
  const rhi={async prepareAerialField(){prepares++;},async requestAerialFieldComparison(){captures++;throw Error('invalid view');}};
  attachAerialComparisonQA({signal:abort.signal,location:{hostname:'localhost',search:'?framePerf=1&aerialCompare=1'},document:doc,rhi});
  const [,prepare,capture,status]=nodes[0].children;
  assert.match(nodes[0].style.cssText,/min-width:0/);
  assert.match(nodes[0].style.cssText,/z-index:8/);
  assert.match(status.style.cssText,/white-space:pre-wrap;overflow-wrap:anywhere/);
  assert.equal(prepares,0);assert.equal(captures,0);assert.equal(capture.disabled,true);
  await prepare.listeners.click();assert.equal(prepares,1);assert.equal(capture.disabled,false);
  await capture.listeners.click();assert.equal(captures,1);assert.match(status.textContent,/CAPTURE FAILED: invalid view/);
  abort.abort();assert.equal(nodes.length,0);
});
