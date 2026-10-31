import test from 'node:test';
import assert from 'node:assert/strict';
import {createPlanetMeshResidency as create} from '../engine/terrain/planet-mesh-residency.mjs';

const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
const tick=async()=>{for(let i=0;i<8;i++)await Promise.resolve();};
function demand(generation='a'){
  return {grid:{horizontalCrs:4326,verticalCrs:3855,grid:'PixelIsPoint',width:3,height:3,
    origin:[23,40],step:[.001,-.001],samples:new Float64Array(9).fill(100)},
    rectangle:{x0:0,y0:0,x1:2,y1:2},radius:6371000,generation,positionErrorMeters:.1};
}
function harness(){
  const calls=[];
  const owner=create({cook:(request,{signal})=>{const job={request,signal,...deferred()};calls.push(job);return job.promise;}});
  return {owner,calls};
}

test('one running ignoring abort, one latest replacement, no stale ready publication',async()=>{
  const {owner,calls}=harness();owner.request(demand('a'));await tick();
  owner.request(demand('b'));owner.request(demand('c'));owner.request(demand('d'));
  assert.equal(calls.length,1);assert.equal(calls[0].signal.aborted,true);assert.equal(owner.getReady(),null);
  const idle=owner.whenIdle();calls[0].resolve({name:'stale-a'});await tick();
  assert.equal(calls.length,2);assert.equal(calls[1].request.generation,'d');assert.equal(owner.getReady(),null);
  const latest={name:'d'};calls[1].resolve(latest);await idle;
  assert.equal(owner.getReady(),latest);assert.equal(owner.getStatus().pendingKey,null);
  owner.request(demand('e'));assert.equal(owner.getReady(),null);await tick();
  calls[2].resolve({name:'e'});await owner.whenIdle();await owner.dispose();
});

test('coalescing, byte-exact identity, domain/error/radius changes and return to aborted identity',async()=>{
  const {owner,calls}=harness(),a=demand();
  assert.equal(owner.request(a),true);await tick();assert.equal(owner.request(demand()),false);
  const key=owner.getStatus().requestedKey;
  assert.equal(owner.request({...demand(),positionErrorMeters:.2}),true);
  assert.equal(owner.request(a),true);assert.notEqual(owner.getStatus().requestedKey,key);
  calls[0].resolve({stale:true});await tick();assert.equal(calls.length,2);
  calls[1].resolve({current:true});await owner.whenIdle();
  for(const mutate of [d=>d.radius++,d=>d.rectangle.x0=1,d=>d.grid.origin[0]+=.01,
    d=>d.grid.samples[0]++,d=>d.grid.samples=new Float32Array(9).fill(100)]){
    const d=demand();mutate(d);assert.equal(owner.request(d),true);await tick();
    calls.at(-1).resolve({});await owner.whenIdle();
  }
  assert.ok(Object.isFrozen(owner.getStatus()));await owner.dispose();
});

test('superseded pre-start requests never invoke the port; synchronous throw is observed',async()=>{
  const {owner,calls}=harness();owner.request(demand('a'));owner.request(demand('b'));owner.request(demand('c'));
  assert.equal(owner.request(demand('c')),false);
  await tick();assert.equal(calls.length,1);assert.equal(calls[0].request.generation,'c');
  calls[0].resolve({});await owner.whenIdle();await owner.dispose();
  const failed=create({cook:()=>{throw 0;}});failed.request(demand());await failed.whenIdle();
  assert.equal(failed.getStatus().state,'error');assert.equal(failed.getStatus().error,0);await failed.dispose();
});

test('private snapshot and separate port copy; no input or identity mutation',async()=>{
  const {owner,calls}=harness(),d=demand(),before=structuredClone(d);
  owner.request(d);d.grid.samples.fill(200);d.grid.origin[0]=1;d.rectangle.x0=1;d.generation='mutated';
  await tick();const request=calls[0].request;
  assert.deepEqual(request.grid.samples,before.grid.samples);assert.deepEqual(request.grid.origin,before.grid.origin);
  assert.equal(request.generation,'a');assert.equal(request.rectangle.x0,0);
  assert.ok(Object.isFrozen(request)&&Object.isFrozen(request.grid)&&Object.isFrozen(request.rectangle));
  request.grid.samples.fill(900);
  assert.equal(owner.request(before),false,'port mutation cannot alter private identity');
  calls[0].resolve({});await owner.whenIdle();await owner.dispose();
});

test('current falsey failure latches, duplicate request cannot retry, explicit retry works',async()=>{
  for(const failure of [0,false,null,undefined,Error('cook')]){
    const {owner,calls}=harness();owner.request(demand());await tick();calls[0].reject(failure);await owner.whenIdle();
    assert.equal(owner.getStatus().state,'error');assert.equal(owner.getStatus().error,failure);
    assert.equal(owner.request(demand()),false);await tick();assert.equal(calls.length,1);
    assert.equal(owner.retry(),true);assert.equal(owner.retry(),false);await tick();
    calls[1].resolve({ok:true});await owner.whenIdle();assert.equal(owner.getStatus().state,'ready');
    assert.equal(owner.retry(),false);await owner.dispose();
  }
});

test('obsolete errors scoped away, invalid result is current failure',async()=>{
  const {owner,calls}=harness();owner.request(demand());await tick();owner.request(demand('b'));
  calls[0].reject(Error('old'));await tick();assert.equal(owner.getStatus().error,null);
  calls[1].resolve(null);await owner.whenIdle();assert.equal(owner.getStatus().state,'error');
  owner.request(demand('c'));await tick();calls[2].resolve({});await owner.whenIdle();await owner.dispose();
});

test('dispose drains ignored cancellation, clears pending and forbids late publication',async()=>{
  const {owner,calls}=harness();owner.request(demand());await tick();owner.request(demand('b'));
  let drained=false;const closed=owner.dispose();closed.then(()=>{drained=true;});
  assert.equal(owner.dispose(),closed);assert.equal(calls[0].signal.aborted,true);await tick();assert.equal(drained,false);
  assert.equal(owner.getStatus().state,'closed');assert.equal(owner.getReady(),null);
  assert.throws(()=>owner.request(demand()),/closed/);assert.throws(()=>owner.retry(),/closed/);
  calls[0].resolve({late:true});await closed;assert.equal(calls.length,1);assert.equal(owner.getReady(),null);
  const early=harness();early.owner.request(demand());await early.owner.dispose();assert.equal(early.calls.length,0);
});

test('bad inputs/accessors/SAB rejected before cook without invalidating current ready',async()=>{
  const {owner,calls}=harness();owner.request(demand());await tick();const mesh={};calls[0].resolve(mesh);await owner.whenIdle();
  const mutations=[d=>d.grid.width=1026,d=>d.grid.samples=new Float32Array(10),d=>d.grid.samples[0]=NaN,
    d=>d.grid.samples[0]=-d.radius,d=>d.grid.origin[0]=Infinity,d=>d.rectangle.x0=.5,
    d=>d.positionErrorMeters=0,d=>d.maxLeaves=32769,d=>d.maxDepth=25,d=>d.generation=''];
  if(typeof SharedArrayBuffer!=='undefined')mutations.push(d=>d.grid.samples=new Float64Array(new SharedArrayBuffer(72)));
  mutations.push(d=>Object.defineProperty(d.grid,'samples',{get(){assert.fail('getter executed');}}));
  for(const mutate of mutations){const d=demand();mutate(d);assert.throws(()=>owner.request(d));assert.equal(owner.getReady(),mesh);}
  assert.equal(calls.length,1);await owner.dispose();assert.throws(()=>create({cook:null}));
});
