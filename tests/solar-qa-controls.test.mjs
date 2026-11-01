import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {attachSolarSkyComparisonQA} from '../env/browser/solar-sky-comparison-qa.mjs';

function fixture(){
  const nodes=[],requests=[],moves=[];let busy=false,state={requested:'canonical',actual:'canonical',variant:'parent-grazing',bank:'full/clear'};
  const doc={body:{append:n=>nodes.push(n)},createElement:tag=>({tag,style:{},children:[],listeners:{},attributes:{},
    append(...n){this.children.push(...n);},setAttribute(k,v){this.attributes[k]=v;},addEventListener(k,fn){this.listeners[k]=fn;},remove(){this.removed=true;}})};
  const abort=new AbortController();
  const rhi={getSolarSkyTimingStatus:()=>state,async prepareSolarSkyComparison(){},async requestSolarSkyComparison(options){
    requests.push(options);return {analysis:{failedComponents:3,worstPixel:{x:5,y:7}}};}};
  const owner=attachSolarSkyComparisonQA({document:doc,signal:abort.signal,rhi,
    location:{hostname:'localhost',search:'?framePerf=1&solarSkyCompare=1&solarSkyVariant=parent-grazing&solarSkyCost=1&solarSkyWitness=346,202'},
    isBusy:()=>busy,setTimingMode:mode=>{state={...state,requested:mode,actual:mode};},moveCamera:command=>{moves.push(command);return {command};}});
  const flat=n=>[n,...(n.children??[]).filter(v=>typeof v==='object').flatMap(flat)];
  const all=()=>nodes.flatMap(flat),button=text=>all().find(n=>n.tag==='button'&&n.textContent===text);
  return {owner,abort,requests,moves,all,button,setBusy:v=>{busy=v;owner.refresh();}};
}

test('cost controls report actual mode, disable during burst and recover on explicit refresh',async()=>{
  const f=fixture(),candidate=f.button('Use candidate Solar'),canonical=f.button('Use canonical Solar');
  assert.match(f.owner.panel.style.cssText,/min-inline-size:0/);
  assert.match(f.all().find(n=>n.id==='solarSkyTimingStatus').style.cssText,/white-space:pre-wrap/);
  assert.equal(candidate.disabled,true);assert.equal(canonical.attributes['aria-pressed'],'true');
  await f.button('Prepare Solar sky comparison').listeners.click();assert.equal(candidate.disabled,false);
  await candidate.listeners.click();assert.equal(candidate.attributes['aria-pressed'],'true');
  f.setBusy(true);assert.equal(candidate.disabled,true);assert.equal(canonical.disabled,true);
  assert.equal(f.button('Compare Solar sky next view').disabled,true);
  await canonical.listeners.click();assert.equal(candidate.attributes['aria-pressed'],'true');
  await f.button('QA move right 5m').listeners.click();assert.deepEqual(f.moves,[]);
  f.setBusy(false);assert.equal(canonical.disabled,false);assert.equal(f.button('Compare Solar sky next view').disabled,false);
  await canonical.listeners.click();assert.equal(canonical.attributes['aria-pressed'],'true');
  await f.button('QA move right 5m').listeners.click();assert.deepEqual(f.moves,['right']);
  f.abort.abort();f.owner.refresh();assert.equal(f.owner.panel.removed,true);
});

test('witness coordinates can change without reload; old worst is only a next-capture request',async()=>{
  const f=fixture();await f.button('Prepare Solar sky comparison').listeners.click();
  const inputs=f.all().filter(n=>n.tag==='input');assert.deepEqual(inputs.map(n=>n.value),['346','202']);
  inputs[0].value='12';inputs[1].value='13';await f.button('Compare Solar sky next view').listeners.click();
  assert.deepEqual(f.requests,[{witnessPoint:{x:12,y:13}}]);
  await f.button('Use previous worst pixel').listeners.click();assert.deepEqual(inputs.map(n=>n.value),['5','7']);
  assert.equal(f.requests.length,1);await f.button('Compare Solar sky next view').listeners.click();
  assert.deepEqual(f.requests[1],{witnessPoint:{x:5,y:7}});
  inputs[0].value='';await f.button('Compare Solar sky next view').listeners.click();assert.equal(f.requests.length,2);
  f.abort.abort();
});

test('actual QA camera callback changes f64 pose while simulation is frozen and obeys burst guard',()=>{
  const source=readFileSync(new URL('../env/browser/app.js',import.meta.url),'utf8').replace(/\r\n/g,'\n');
  const start=source.indexOf('      moveCamera(command){'),end=source.indexOf('\n      },\n    });',start);
  assert.ok(start>0&&end>start);const method=source.slice(start,end)+'\n      }';
  const original={eye:{x:1e12,y:2,z:3},forward:{x:0,y:0,z:1},right:{x:1,y:0,z:0},up:{x:0,y:1,z:0}};
  let busy=false,syncs=0;
  const context={solarQaPose:original,precisionQA:true,freeCamPos:{...original.eye},freeCamForward:{...original.forward},
    freeCamRight:{...original.right},freeCamUp:{...original.up},freeCamVel:{x:99,y:0,z:0},cameraMode:'free',
    forceResetAccumulation:false,lastRayCamState:{},requireSolarQaIdle(){if(busy)throw Error('burst');},
    normalize3:v=>{const n=Math.hypot(v.x,v.y,v.z);return {x:v.x/n,y:v.y/n,z:v.z/n};},
    cross3:(a,b)=>({x:a.y*b.z-a.z*b.y,y:a.z*b.x-a.x*b.z,z:a.x*b.y-a.y*b.x}),
    syncFreeCameraAngles(){syncs++;},updateCameraModeToggle(){}};
  const api=vm.runInNewContext('({'+method+'})',context);
  api.moveCamera('right');assert.equal(context.freeCamPos.x,1e12+5);assert.equal(context.lastRayCamState,null);
  assert.equal(context.forceResetAccumulation,true);assert.equal(context.freeCamVel.x,0);
  api.moveCamera('yaw-right');assert.ok(Math.abs(context.freeCamForward.x-Math.sin(Math.PI/12))<1e-14);
  busy=true;assert.throws(()=>api.moveCamera('up'),/burst/);busy=false;
  api.moveCamera('reset');assert.equal(context.freeCamPos.x,1e12);assert.equal(context.freeCamForward.z,1);
  assert.equal(syncs,3);assert.throws(()=>api.moveCamera('unknown'),/Unknown/);
});
