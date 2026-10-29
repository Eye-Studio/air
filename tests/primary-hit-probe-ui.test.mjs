import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {setImmediate as tick} from 'node:timers/promises';
const source=readFileSync(new URL('../env/browser/primary-hit-probe-ui.js',import.meta.url),'utf8');
function fixture({aborted=false,contextFailure=false}={}){
 const nodes=[],body=[];let resolve,reject,requests=0;
 const pending=new Promise((a,b)=>{resolve=a;reject=b;});
 const document={body:{append(node){body.push(node);}},createElement(){const node=new EventTarget();
  Object.assign(node,{style:{},children:[],disabled:false,append(...children){this.children.push(...children);},
   remove(){const i=body.indexOf(this);if(i>=0)body.splice(i,1);}});nodes.push(node);return node;}};
 const window={},controller=new AbortController();if(aborted)controller.abort();
 vm.runInNewContext(source,{window,document});
 const renderer={getPrimaryHitSnapshot(){requests++;return pending;},getReflectionCompilationStatus:()=>({base:'ready'})};
 window.EnginePrimaryHitProbe.mount({renderer,signal:controller.signal,getContext(){if(contextFailure)throw Error('context failure');return{scene:'earth'};}});
 return {nodes,body,controller,resolve,reject,get requests(){return requests;},button:nodes[1],output:nodes[2]};
}
test('probe is one manual request and exposes bounded JSON then restores button',async()=>{
 const f=fixture();assert.equal(f.requests,0);f.button.dispatchEvent(new Event('click'));f.button.dispatchEvent(new Event('click'));
 assert.equal(f.requests,1);assert.equal(f.button.disabled,true);
 f.resolve({serial:2,stats:{primaryGlass:0}});await tick();
 assert.equal(f.button.disabled,false);const result=JSON.parse(f.output.textContent);
 assert.equal(result.serial,2);assert.equal(result.context.scene,'earth');assert.equal(result.pipelineStatus.base,'ready');
 f.controller.abort();assert.equal(f.body.length,0);
});
test('scene abort removes panel/listener and late map result cannot revive it',async()=>{
 const f=fixture();f.button.dispatchEvent(new Event('click'));const before=f.output.textContent;
 f.controller.abort();assert.equal(f.body.length,0);f.resolve({serial:3});await tick();
 assert.equal(f.output.textContent,before);f.button.dispatchEvent(new Event('click'));assert.equal(f.requests,1);
});
test('pre-aborted scene allocates no UI and rejected/context-failed request unlocks control',async()=>{
 assert.equal(fixture({aborted:true}).nodes.length,0);
 const f=fixture();f.button.dispatchEvent(new Event('click'));f.reject(Error('map failed'));await tick();
 assert.match(f.output.textContent,/map failed/);assert.equal(f.button.disabled,false);f.controller.abort();
 const g=fixture({contextFailure:true});g.button.dispatchEvent(new Event('click'));await tick();
 assert.equal(g.requests,0);assert.match(g.output.textContent,/context failure/);assert.equal(g.button.disabled,false);g.controller.abort();
});
