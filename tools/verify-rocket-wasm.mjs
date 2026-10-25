import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const directory=process.argv[2];
if(!directory||process.argv.length!==3)throw Error('Usage: node tools/verify-rocket-wasm.mjs <generated-bindings-dir>');
const module=await import(pathToFileURL(resolve(directory,'rocket-flight.js')).href);
await module.default({module_or_path:await readFile(resolve(directory,'rocket-flight_bg.wasm'))});
assert.equal(typeof module.RocketFlight,'function','actual generated class must exist');
const owned=new Set();
const f64=values=>new Float64Array(values);
const body=[6371000,3.986004418e14,1.225,8500,120000];
const r=body[0]+400000;
const state=[r,0,0,0,Math.sqrt(body[1]/r),0,0,1,0,10,0];
const stages=[10,100,20,1000,300,1,20,100,20,1000,300,1];
let assertions=0;
function check(condition,message){assert.ok(condition,message);assertions++;}
function create(b=body,s=state,c=stages){
  const instance=new module.RocketFlight(f64(b),f64(s),f64(c),f64([0,0,0]));owned.add(instance);return instance;
}
try {
  const parent=create();
  const initial=parent.snapshot();
  check(initial instanceof Float64Array&&initial.length===20&&initial[0]===1,'owned ABI1 snapshot');
  check(initial[19]===1,'actual circular coast classified safe');
  initial[1]=0;check(parent.snapshot()[1]===r,'snapshot mutations cannot change owner');
  const components=parent.components();components[0]=999;
  check(parent.components()[0]===10,'component snapshots cannot mutate stable identities');
  parent.set_throttle(1);const firing=parent.snapshot();
  check(firing[11]===2000&&firing[13]===1&&firing[14]===0,'vacuum thrust/flame without smoke');
  parent.advance(.5);check(parent.snapshot()[10]<firing[10],'actual fuel consumed by WASM');
  const before=parent.snapshot(),beforeStages=parent.components();
  check(typeof parent.apply_contact_correction==='function','current contact ABI exists');
  parent.apply_contact_correction(f64([0,0,0]),f64([0,0,0]));
  assert.deepEqual(parent.snapshot(),before);assertions++;
  for(const action of [()=>parent.advance(NaN),()=>parent.advance(2),()=>parent.set_throttle(-1),
    ()=>parent.set_direction(0,0,0),()=>parent.set_ignited(10.5,1),()=>parent.set_ignited(10,2),
    ()=>parent.separate(10.5,f64([0,0,0]),f64([0,0,0])),
    ()=>parent.apply_contact_correction(f64([NaN,0,0]),f64([0,0,0])),
    ()=>parent.apply_contact_correction(f64([-before[1],-before[2],-before[3]]),f64([0,0,0]))]){
    assert.throws(action);assert.deepEqual(parent.snapshot(),before);assert.deepEqual(parent.components(),beforeStages);assertions+=3;
  }
  const child=parent.separate(10,f64([3,0,0]),f64([0,0,0]));owned.add(child);
  const a=parent.snapshot(),b=child.snapshot();
  check(parent.components()[0]===20&&child.components()[0]===10,'same stable stage IDs after detachment');
  check(Math.abs(a[10]+b[10]-before[10])<1e-10,'all mass and fuel retained');
  check(Math.abs((b[4]-a[4])-3)<1e-12,'relative separation velocity');
  for(let k=4;k<7;k++)check(Math.abs(a[k]*a[10]+b[k]*b[10]-before[k]*before[10])<1e-7,'separation momentum');
  assert.throws(()=>parent.separate(10,f64([0,0,0]),f64([0,0,0])));assertions++;
  check(child.snapshot()[13]===0,'detached stage defaults to engine cutoff');
  const remaining=parent.snapshot(),fuel=child.components()[2];child.advance(1);
  assert.deepEqual(parent.snapshot(),remaining);assertions++;
  check(child.components()[2]===fuel&&child.snapshot()[1]!==b[1],'independent unpowered debris coast');
  const inAir=create(body,[body[0]+1000,0,0,0,100,0,0,1,0,10,1]);
  check(inAir.snapshot()[14]>0,'burning engine can emit smoke in atmosphere');
  inAir.set_throttle(0);check(inAir.snapshot()[13]===0&&inAir.snapshot()[14]===0,'cutoff stops both effect sources');
  const radial=create(body,[body[0]+200000,0,0,2000,0,0,1,0,0,10,0],[]);
  check(radial.snapshot()[19]===0,'atmosphere crossing without orbital velocity is not an orbit');
  const contactBefore=radial.snapshot();
  radial.apply_contact_correction(f64([0,.125,0]),f64([0,2,0]));
  const corrected=radial.snapshot();
  check(corrected[2]===contactBefore[2]+.125&&corrected[5]===contactBefore[5]+2,'contact displacement/impulse apply to final state');
  assert.throws(()=>create(body,state,[...stages.slice(0,6),...stages.slice(0,6)]));assertions++;
  console.log(JSON.stringify({status:'PASS',assertions,scope:'Actual generated WASM API in Node; not browser scene/render/contact acceptance'}));
}finally{
  for(const instance of owned)instance.free();
}
