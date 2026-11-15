import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { rocketSunElevationSweep } from '../tools/helpers/rocket-sun-elevation-sweep.mjs';
import { rocketViewSweep } from '../tools/helpers/rocket-view-sweep.mjs';

const source=readFileSync(new URL('../tools/rocket-rhi-frame-gpu.mjs',import.meta.url),'utf8');
const helperStart=source.indexOf('async function waitRocketProfileRelease(');
const helperEnd=source.indexOf('\nconst sha=',helperStart);
const {wait,frames}=vm.runInNewContext(source.slice(helperStart,helperEnd)
  +'\n({wait:waitRocketProfileRelease,frames:drawRocketProfileFrames})',{assert,Buffer});
const required=['AIR_ROCKET_PROFILE_PASSES','AIR_ROCKET_PROFILE_CAPTURE','AIR_ROCKET_UI_LIGHTING','AIR_ROCKET_CAMERA_RESIDENCY','AIR_ROCKET_NEAR_GROUND'];
const env=()=>Object.fromEntries(required.map(k=>[k,'1']));
function admission(values){
  const start=source.indexOf('  assert.ok(process.env.AIR_ROCKET_PROFILE_CAPTURE');
  const end=source.indexOf('  // PROFILE_CAPTURE_ADMISSION_END',start);
  return vm.runInNewContext(source.slice(start,end)+'\nprofileCapture',{assert,process:{env:values}});
}

test('capture admission requires all five flags and rejects every other enabled AIR mode except API timeline',()=>{
  assert.equal(admission(env()),true);assert.equal(admission({...env(),AIR_PIPELINE_TIMING:'1'}),true);
  for(const key of required.filter(key=>key!=='AIR_ROCKET_PROFILE_CAPTURE'))assert.throws(()=>admission({...env(),[key]:'0'}),/requires/);
  assert.equal(admission({...env(),AIR_ROCKET_PROFILE_CAPTURE:'0'}),false);
  for(const value of ['', 'true', '01', 1])assert.throws(()=>admission({...env(),AIR_ROCKET_PROFILE_CAPTURE:value}),/Strict/);
  const keys=new Set([...source.matchAll(/process\.env\.(AIR_[A-Z0-9_]+)/g)].map(m=>m[1]));
  for(const key of keys)if(!required.includes(key)&&key!=='AIR_PIPELINE_TIMING'&&key!=='AIR_ROCKET_PROFILE_CANONICAL_GROUND'){
    assert.throws(()=>admission({...env(),[key]:'1'}),/disallows/,key);
    assert.equal(admission({...env(),[key]:'0'}),true);
  }
  assert.throws(()=>admission({...env(),AIR_FUTURE_CANDIDATE:'1'}),/disallows/);
  assert.equal(admission({AIR_ROCKET_PROFILE_CAPTURE:'0',AIR_FUTURE_CANDIDATE:'1'}),false);
});

test('canonical ground capture is explicit, capture-dependent and omits the old budget',()=>{
  assert.equal(admission({...env(),AIR_ROCKET_PROFILE_CANONICAL_GROUND:'1'}),true);
  assert.throws(()=>admission({AIR_ROCKET_PROFILE_CAPTURE:'0',AIR_ROCKET_PROFILE_CANONICAL_GROUND:'1'}),/requires capture/);
  for(const value of ['', 'true', '01', 1])assert.throws(()=>admission({...env(),AIR_ROCKET_PROFILE_CANONICAL_GROUND:value}),/Strict/);
  assert.ok(source.includes("profileCanonicalGround?'ground':'horizon'"));
  assert.ok(source.includes("profileCanonicalGround?'sun-0-ground':'sun-0-horizon'"));
  assert.ok(source.includes('atmosphereBudget||(profileCapture&&!profileCanonicalGround)?{atmosphereQueryBudget:1e-4}:{}'));
  assert.ok(source.includes('profileAtmosphereQueryBudget:profileCanonicalGround?null:1e-4'));
});

test('release gate polls missing file and accepts only exact numeric pid and cryptographic token',async()=>{
  let clock=0,reads=0;const token='ab'.repeat(32),pid=1234;
  await wait('release.json',pid,token,{now:()=>clock,sleep:async ms=>{clock+=ms;},read:async(path,encoding)=>{
    assert.equal(path,'release.json');assert.equal(encoding,'utf8');reads++;
    if(reads<3)throw Object.assign(Error('missing'),{code:'ENOENT'});
    return JSON.stringify({pid,token});
  }});
  assert.equal(reads,3);assert.equal(clock,100);
  for(const text of [JSON.stringify({pid:999,token}),JSON.stringify({pid:String(pid),token}),
    JSON.stringify({pid,token:'wrong'}),'null','{','\ufeff'+JSON.stringify({pid,token}),' '.repeat(4097)])
    await assert.rejects(wait('release.json',pid,token,{now:()=>0,sleep:async()=>{},read:async()=>text}));
});

test('release timeout and IO failure remain bounded explicit failures',async()=>{
  let clock=0,reads=0;
  await assert.rejects(wait('release.json',1,'token',{now:()=>clock,sleep:async ms=>{clock+=ms;},
    read:async()=>{reads++;throw Object.assign(Error('missing'),{code:'ENOENT'});}}),/timeout60s/);
  assert.equal(clock,60000);assert.equal(reads,1200);
  const failure=Object.assign(Error('permission denied'),{code:'EACCES'});
  await assert.rejects(wait('release.json',1,'token',{now:()=>0,sleep:async()=>{},read:async()=>{throw failure;}}),e=>e===failure);
});

test('steady loop submits only real rigid frames and stops at 300 or 45-second start window',async()=>{
  let count=0;
  const fast=await frames(async(...args)=>{assert.deepEqual(args,[true,true]);count++;},{now:()=>0});
  assert.equal(count,300);assert.equal(fast.frames,300);
  let clock=0;count=0;
    const timed=await frames(async()=>{count++;clock+=300;},{now:()=>clock});
    assert.equal(count,150);assert.equal(timed.elapsedMs,45000);
    const slow=await frames(async()=>{clock+=46000;},{now:()=>clock});
    assert.equal(slow.frames,1);assert.equal(slow.elapsedMs,46000); // Fence the final in-flight frame, never start a second.
});

test('runner selects real sweep shapes, fences eight warm draws, gates before steady draw and returns through cleanup',()=>{
  const input={mission:{forward:[0,1,0]},view:{camForward:{x:0,y:-.2,z:1},camRight:{x:1,y:0,z:0},camUp:{x:0,y:1,z:.2}}};
  const view=rocketViewSweep(input.view,{x:0,y:1,z:0}).find(c=>c.name==='horizon');
  const sun=rocketSunElevationSweep(input).find(c=>c.elevation===0);
  assert.equal(view.pitch,0);assert.ok(Math.abs(sun.sunDir.y)<1e-12);
  const start=source.indexOf('      if(profileCapture){',source.indexOf('const draw=async'));
  const end=source.indexOf('      const capture=async',start),branch=source.slice(start,end);
  assert.ok(branch.includes('rocketViewSweep(input.view,{x,y,z})'));
  assert.ok(branch.includes('rocketSunElevationSweep(input)'));
  assert.ok(branch.includes('for(let i=0;i<8;i++)await draw(true);'));
  assert.ok(branch.indexOf("profilePhase='warm'")<branch.indexOf('for(let i=0;i<8;i++)'));
  assert.ok(branch.indexOf('await rawDevice.queue.onSubmittedWorkDone()')<branch.indexOf("await save('profile-ready.json'"));
  assert.ok(branch.includes("randomBytes(32).toString('hex')"));
  assert.ok(branch.includes("releaseFile=join(out,'profile-release.json')"));
  assert.ok(branch.indexOf('await waitRocketProfileRelease(')<branch.indexOf('await drawRocketProfileFrames(draw)'));
  assert.ok(branch.indexOf("profilePhase='steady'")>branch.indexOf('await waitRocketProfileRelease('));
  assert.ok(branch.indexOf("profilePhase='steady'")<branch.indexOf('await drawRocketProfileFrames(draw)'));
  assert.ok(branch.includes("requiredSteadyPassLabel:'RocketCapture/steady/pro-atmosphere'"));
  assert.ok(branch.includes('native implicit submits are not counted or phase proof'));
  assert.ok(branch.includes("await save('report.json',report);\n        return;"));
  assert.ok(source.includes('...(atmosphereBudget||(profileCapture&&!profileCanonicalGround)?{atmosphereQueryBudget:1e-4}:{})'));
  assert.ok(source.includes('cameraResidency && (viewSweep||profileCapture||solarHistoryPair)'));
});

test('profile-only queue counter increments before native submit with exact receiver/arguments, including thrown calls',()=>{
  const start=source.indexOf("          if(profileCapture&&k==='submit')");
  const end=source.indexOf('\n',start),clause=source.slice(start,end);
  assert.ok(start>=0);
  const make=vm.runInNewContext(`(queue,enabled)=>{
    let profileSubmitCount=0;const q=queue,k='submit',profileCapture=enabled;
    function get(){${clause}\nreturn q.submit.bind(q);}
    return{submit:get(),count:()=>profileSubmitCount};
  }`);
  let observed;const commands=[{}],extra={};
  const queue={submit(...args){assert.strictEqual(this,queue);assert.deepEqual(args,[commands,extra]);assert.equal(observed.count(),1);return 42;}};
  observed=make(queue,true);assert.equal(observed.submit(commands,extra),42);assert.equal(observed.count(),1);
  const failure=Error('submit failed'),bad=make({submit(){assert.equal(bad.count(),1);throw failure;}},true);
  assert.throws(()=>bad.submit(commands),error=>error===failure);assert.equal(bad.count(),1);
  let nativeCalls=0;const disabled=make({submit(){nativeCalls++;}},false);disabled.submit(commands);
  assert.equal(nativeCalls,1);assert.equal(disabled.count(),0);
});

test('ready publication is below submit100 and records the actual queue count',()=>{
  const match=source.match(/assert\.ok\(profileSubmitCount<100,[^\n]+/);
  assert.ok(match);
  for(const count of [0,16,99])vm.runInNewContext(match[0],{assert,profileSubmitCount:count});
  for(const count of [100,101])assert.throws(()=>vm.runInNewContext(match[0],{assert,profileSubmitCount:count}),/precede submit100/);
  assert.ok(source.indexOf(match[0])<source.indexOf("await save('profile-ready.json'"));
  assert.ok(source.includes('atmosphereQueryBudget:profileCanonicalGround?null:1e-4,queueSubmitCount:profileSubmitCount'));
  assert.ok(source.includes('readyQueueSubmitCount:ready.queueSubmitCount,queueSubmitCount:profileSubmitCount'));
});
