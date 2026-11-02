import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {createPrimaryPlanetViewScheduler} from '../env/browser/primary-planet-view-scheduler.mjs';

const tick=async()=>{for(let i=0;i<12;i++)await Promise.resolve();};
function harness() {
  let token={}, plan=null, pending=null, installs=0, desired=null, fail=false;
  const requests=[], sources=[];
  const owner={request(input){sources.push(input);},requestPlan(input){desired=input;requests.push(input);},getPlan:()=>plan,
    getPlanStatus:()=>({state:plan?'ready':'preparing',error:null}),retryPlan:()=>false};
  const rhi={getPrimaryPlanetSourceToken:()=>token,installPrimaryPlanetCover(value,options){
    installs++;assert.equal(options.token,token);assert.equal(value,plan);
    if(fail)return Promise.reject(false);
    return pending?.promise??Promise.resolve(true);
  }};
  const scheduler=createPrimaryPlanetViewScheduler({owner,rhi});
  const args={source:{relief:{}},radius:6371000,views:[{id:1}]};
  return {scheduler,args,requests,sources,get installs(){return installs;},get desired(){return desired;},
    ready(){plan={generation:'test'};return plan;},invalidate(){token={};plan=null;},
    defer(){let resolve;const promise=new Promise(r=>{resolve=r;});pending={promise,resolve};return pending;},fail(){fail=true;}};
}

test('source snapshots are stable across views and replaced on accepted source or GPU token change',async()=>{
  const h=harness();h.scheduler.update(h.args);h.scheduler.update({...h.args,views:[{id:2}]});
  assert.equal(h.sources[0].source,h.sources[1].source);assert.equal(h.desired.primaryGeometry,true);
  assert.equal(h.desired.cells,16);assert.equal(h.desired.maxLeaves,512);assert.equal(h.desired.pixelError,.75);
  const first=h.desired.source;h.invalidate();h.scheduler.update(h.args);assert.notEqual(h.desired.source,first);
  const second=h.desired.source;h.scheduler.update({...h.args,source:{relief:{}}});assert.notEqual(h.desired.source,second);
  await h.scheduler.dispose();
});

test('one current result installs once without awaiting the rendering loop',async()=>{
  const h=harness();h.scheduler.update(h.args);h.ready();const fence=h.defer();
  assert.equal(h.scheduler.update(h.args),true);h.scheduler.update(h.args);await tick();
  assert.equal(h.installs,1);assert.equal(h.scheduler.status().state,'installing');
  fence.resolve(true);await tick();assert.equal(h.scheduler.status().state,'installed');
  h.scheduler.update(h.args);await tick();assert.equal(h.installs,1);await h.scheduler.dispose();
});

test('a retired queued demand never starts GPU installation',async()=>{
  const h=harness();h.scheduler.update(h.args);h.ready();h.scheduler.update(h.args);
  h.invalidate();h.scheduler.update(h.args);await tick();assert.equal(h.installs,0);
  h.ready();h.scheduler.update(h.args);await tick();assert.equal(h.installs,1);await h.scheduler.dispose();
});

test('falsey install failures remain explicit and never retry automatically',async()=>{
  const h=harness();h.scheduler.update(h.args);h.ready();h.fail();h.scheduler.update(h.args);await tick();
  assert.equal(h.scheduler.status().state,'error');assert.equal(h.scheduler.status().error,false);
  h.scheduler.update(h.args);await tick();assert.equal(h.installs,1);
  assert.equal(h.scheduler.retry(),true);h.scheduler.update(h.args);await tick();assert.equal(h.installs,2);
  await h.scheduler.dispose();
});

test('disposal drains pending install and closes future requests',async()=>{
  const h=harness();h.scheduler.update(h.args);h.ready();const fence=h.defer();h.scheduler.update(h.args);await tick();
  let done=false;const closing=h.scheduler.dispose().then(()=>{done=true;});await tick();assert.equal(done,false);
  assert.throws(()=>h.scheduler.update(h.args),/closed/);assert.equal(h.scheduler.retry(),false);
  fence.resolve(true);await closing;assert.equal(h.scheduler.status().state,'closed');
});

test('actual RHI demand description exactly follows packed f32 camera/body/FOV for both eyes',()=>{
  const source=readFileSync(new URL('../rhi/webgpu.js',import.meta.url),'utf8');
  const start=source.indexOf('      describePrimaryPlanetViews('),end=source.indexOf('      getSceneLuminance()',start);
  const scope={primarySeedResource:{},mutableRigidResources(){},viewCameraBasis:v=>({forward:v.camForward})};
  const describe=vm.runInNewContext('({'+source.slice(start,end)+'}).describePrimaryPlanetViews',scope);
  const views=[-.03,.03].map(x=>({camPos:{x,y:1.23456789,z:0},bodyCenter:{x:-1e12,y:-6371000.125,z:0},camForward:{x:.123456789,y:0,z:-.992349},width:501,height:777}));
  const actual=describe({frame:{fov:78.123456789},views,width:1002,height:777});
  for(let i=0;i<2;i++){
    assert.equal(actual[i].position.x,Math.fround(views[i].camPos.x)-Math.fround(views[i].bodyCenter.x));
    assert.equal(actual[i].forward.x,Math.fround(views[i].camForward.x));
    assert.equal(actual[i].width,501);
    assert.equal(actual[i].verticalFovDegrees,360/Math.PI*Math.atan(.5*Math.tan(Math.fround(78.123456789)*Math.PI/360)));
  }
});
