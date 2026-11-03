import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {attachPrimaryPlanetSeedQA} from '../env/browser/primary-planet-seed-qa.mjs';
import {readFile} from 'node:fs/promises';
const search='?planetPrimary=1&primaryMeshControlQA=1&framePerf=1';
test('boot attachment uses the scene-owned scheduler, not initRHI lexical locals',async()=>{
  const source=await readFile(new URL('../env/browser/app.js',import.meta.url),'utf8');
  const boot=source.slice(source.indexOf('async function boot()'));
  assert.match(boot,/if\(primaryPlanetScheduler\|\|rhi.getPrimaryPlanetSeedStatus\?\.\(\)\?\.mode==='point'\)window\.EnginePrimaryPlanetSeedQA\?\.attach/);
  assert.doesNotMatch(boot,/\bprimaryPlanetRequested\b/);
});
function fixture(patch={}) {
  const dom=new JSDOM('<body></body>'),controller=new AbortController();
  let enabled=true,changed=0,writes=0;
  const rhi={getPrimaryPlanetSeedStatus:()=>({enabled}),setPrimaryPlanetSeedEnabled(value){enabled=value;writes++;}};
  const control=attachPrimaryPlanetSeedQA({location:{hostname:'localhost',search},document:dom.window.document,
    signal:controller.signal,rhi,onChange(){changed++;},...patch});
  return {dom,controller,control,rhi,get enabled(){return enabled;},get changed(){return changed;},get writes(){return writes;}};
}
test('primary mesh A/B is local and explicit; rejected routes do not read renderer state',()=>{
  for(const location of [{hostname:'airengine.tech',search},{hostname:'localhost',search:'?planetPrimary=1&framePerf=1'},
    {hostname:'localhost',search:search+'&planetPrimary=1'},{hostname:'localhost',search:search+'&qa=planet-space'},
    {hostname:'localhost',search:search.replace('framePerf=1','framePerf=0')}]){
    const f=fixture({location,rhi:{}});assert.equal(f.control,null);assert.equal(f.dom.window.document.body.children.length,0);f.dom.window.close();
  }
});
test('toggle calls only the enabled API, reports mode, and abort removes listeners/UI',()=>{
  const f=fixture(),doc=f.dom.window.document,input=doc.querySelector('input');
  assert.equal(input.checked,true);assert.equal(f.writes,0);
  input.checked=false;input.dispatchEvent(new f.dom.window.Event('change'));
  assert.equal(f.enabled,false);assert.equal(f.changed,1);assert.match(doc.body.textContent,/Canonical primary query/);
  input.checked=true;input.dispatchEvent(new f.dom.window.Event('change'));
  assert.equal(f.enabled,true);assert.equal(f.changed,2);
  f.controller.abort();assert.equal(doc.body.children.length,0);
  input.dispatchEvent(new f.dom.window.Event('change'));assert.equal(f.writes,2);f.control.dispose();f.dom.window.close();
});
test('rejected resource mutation restores the actual checked state and reports error',()=>{
  const f=fixture(),input=f.dom.window.document.querySelector('input');
  f.rhi.setPrimaryPlanetSeedEnabled=()=>{throw Error('idle encoder required');};
  input.checked=false;input.dispatchEvent(new f.dom.window.Event('change'));
  assert.equal(input.checked,true);assert.equal(f.changed,0);assert.match(f.dom.window.document.body.textContent,/idle encoder/);
  f.controller.abort();f.dom.window.close();
});
test('a running GPU burst rejects toggles before mutating the renderer',()=>{
  const f=fixture({isBusy:()=>true}),input=f.dom.window.document.querySelector('input');
  input.checked=false;input.dispatchEvent(new f.dom.window.Event('change'));
  assert.equal(input.checked,true);assert.equal(f.writes,0);assert.equal(f.changed,0);
  assert.match(f.dom.window.document.body.textContent,/burst is running/);
  f.controller.abort();f.dom.window.close();
});
