import test from 'node:test';
import assert from 'node:assert/strict';
import {describeSkyRadianceField,createSkyRadianceFieldState} from '../engine/render/sky-radiance-field-state.mjs';

const descriptor=()=>({enabled:true,indirectEnabled:true,atmosphereEnabled:true,sunEnabled:true,
 bodyId:'earth',modelRevision:'canonical-v1',bodyCenter:[0,0,0],radius:6371000,
 anchor:[0,6371100,0],east:[1,0,0],up:[0,1,0],north:[0,0,1],sunDirection:[0,1,0],
 sunIntensity:36,atmosphereDensity:1,atmosphereThickness:1,resolution:[64,32]});
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
const tick=()=>new Promise(resolve=>setImmediate(resolve));

test('exact immutable F64 keys include every atmospheric and geometric dependency',()=>{
 const input=descriptor(),first=describeSkyRadianceField(input);
 assert.equal(first.key,describeSkyRadianceField({...input}).key);
 for(const [key,value]of Object.entries({sunEnabled:false,bodyId:'moon',modelRevision:'v2',radius:6371001,
  sunIntensity:35,atmosphereDensity:1.1,atmosphereThickness:.9,resolution:[128,32],
  bodyCenter:[1,0,0],anchor:[.001,6371100,0],sunDirection:[1,0,0],east:[0,0,1],north:[-1,0,0]})){
  const changed={...descriptor(),[key]:value};
  if(key==='east')changed.north=[-1,0,0];
  if(key==='north')changed.east=[0,0,1];
  assert.notEqual(describeSkyRadianceField(changed).key,first.key,key);
 }
 input.anchor[0]=10;input.resolution[0]=128;
 assert.equal(first.snapshot.anchor[0],0);assert.equal(first.snapshot.resolution[0],64);
 assert.ok(Object.isFrozen(first.snapshot)&&Object.isFrozen(first.snapshot.anchor));
 assert.notEqual(describeSkyRadianceField({...descriptor(),anchor:[0,6371100.001,0]}).key,first.key,
  'Do not quantize keys to planet-scale F32');
});

test('disabled features admit no field and invalid descriptors fail closed',()=>{
 for(const key of ['enabled','indirectEnabled','atmosphereEnabled'])assert.equal(describeSkyRadianceField({...descriptor(),[key]:false}),null);
 for(const bad of [null,{}, {...descriptor(),unknown:true},{...descriptor(),anchor:[0,,0]},
  {...descriptor(),radius:Infinity},{...descriptor(),sunDirection:[0,2,0]},
  {...descriptor(),east:[0,1,0]},{...descriptor(),resolution:[64,1]},
  {...descriptor(),modelRevision:''},{...descriptor(),sunIntensity:-1}])assert.throws(()=>describeSkyRadianceField(bad));
});

test('unchanged key reuses field; invalidation waits for consumer release before retirement',async()=>{
 const built=[],retired=[],owner=createSkyRadianceFieldState({build:async s=>{const resource={id:built.length,anchor:s.anchor};built.push(resource);return resource;},retire:async r=>retired.push(r)});
 const a=descriptor();owner.set(a);await owner.idle();
 const lease=owner.acquire(a);assert.equal(owner.status().phase,'ready');assert.equal(lease.resource,built[0]);
 owner.set({...a});await owner.idle();assert.equal(built.length,1);
 const b={...descriptor(),sunIntensity:37};owner.set(b);
 assert.equal(owner.acquire(a),null);assert.equal(owner.acquire(b),null);await owner.idle();
 assert.equal(retired.length,0,'Submitted consumer still pins previous field');
 lease.release();lease.release();await owner.idle();assert.deepEqual(retired,[built[0]]);
 await owner.dispose();assert.deepEqual(retired,built);assert.equal(owner.acquire(b),null);
});

test('superseded builds serialize and stale completions never publish',async()=>{
 const requests=[],retired=[];
 const owner=createSkyRadianceFieldState({build:(snapshot,signal)=>{const work=deferred();requests.push({snapshot,signal,work});return work.promise;},retire:async r=>retired.push(r)});
 const a=descriptor(),b={...descriptor(),sunIntensity:37},c={...descriptor(),sunIntensity:38};
 owner.set(a);await tick();owner.set(b);owner.set(c);await tick();
 assert.equal(requests.length,1,'No overlapping GPU preparation');assert.equal(requests[0].signal.aborted,true);
 requests[0].work.resolve('stale-a');await tick();
 assert.equal(requests.length,2);assert.equal(requests[1].snapshot.sunIntensity,38);
 assert.deepEqual(retired,['stale-a']);assert.equal(owner.acquire(a),null);assert.equal(owner.acquire(c),null);
 requests[1].work.resolve('current-c');await owner.idle();const lease=owner.acquire(c);
 assert.equal(lease.resource,'current-c');lease.release();await owner.dispose();assert.deepEqual(retired,['stale-a','current-c']);
});

test('failure retains exact fallback with no automatic retry storm',async()=>{
 let count=0;const failure=Error('compile failed');
 const owner=createSkyRadianceFieldState({build:async()=>{count++;if(count===1)throw failure;return 'ready';},retire:async()=>{}});
 const input=descriptor();owner.set(input);await owner.idle();
 assert.equal(owner.status().phase,'failed');assert.equal(owner.status().error,failure);assert.equal(owner.acquire(input),null);
 owner.set({...input});await tick();assert.equal(count,1);
 owner.retry();await owner.idle();const lease=owner.acquire(input);assert.equal(lease.resource,'ready');lease.release();await owner.dispose();
});

test('turning features off aborts pending work and retires late allocations',async()=>{
 const work=deferred(),retired=[];let calls=0,signal;
 const owner=createSkyRadianceFieldState({build:(_s,s)=>{calls++;signal=s;return work.promise;},retire:async r=>retired.push(r)});
 owner.set(descriptor());await tick();owner.set({...descriptor(),atmosphereEnabled:false});
 assert.equal(signal.aborted,true);assert.equal(owner.status().phase,'disabled');assert.equal(owner.acquire(descriptor()),null);
 work.resolve('late');await owner.idle();assert.deepEqual(retired,['late']);assert.equal(calls,1);await owner.dispose();
});

test('dispose drains build, pinned consumers and asynchronous retirement exactly once',async()=>{
 const retirement=deferred();let count=0;
 const owner=createSkyRadianceFieldState({build:async()=>({}),retire:()=>{count++;return retirement.promise;}});
 const input=descriptor();owner.set(input);await owner.idle();const lease=owner.acquire(input);
 let finished=false;const disposed=owner.dispose().then(()=>{finished=true;});
 await tick();assert.equal(finished,false);assert.equal(count,0);lease.release();await tick();
 assert.equal(count,1);assert.equal(finished,false);retirement.resolve();await disposed;await owner.dispose();
 assert.equal(count,1);assert.throws(()=>owner.set(input),/disposed/);assert.throws(()=>owner.retry(),/disposed/);
});

test('cleanup failures are observable and do not hide behind successful disposal',async()=>{
 const failure=Error('device retirement failed');
 const owner=createSkyRadianceFieldState({build:async()=>({}),retire:async()=>{throw failure;}});
 owner.set(descriptor());await owner.idle();
 await assert.rejects(owner.dispose(),error=>error instanceof AggregateError&&error.errors[0]===failure);
 assert.deepEqual(owner.status().cleanupErrors,[failure]);
});

test('changing back to an aborted key still rebuilds instead of publishing stale completion',async()=>{
 const requests=[],retired=[];
 const owner=createSkyRadianceFieldState({build:()=>{const d=deferred();requests.push(d);return d.promise;},retire:async r=>retired.push(r)});
 const a=descriptor(),b={...descriptor(),sunEnabled:false};owner.set(a);await tick();owner.set(b);owner.set(a);
 requests[0].resolve('aborted-a');await tick();assert.equal(owner.acquire(a),null);assert.equal(requests.length,2);
 requests[1].resolve('new-a');await owner.idle();const lease=owner.acquire(a);assert.equal(lease.resource,'new-a');
 lease.release();await owner.dispose();assert.deepEqual(retired,['aborted-a','new-a']);
});

test('resource cap counts pinned and retiring tables and restarts only after real retirement',async()=>{
 let builds=0;const retirement=deferred();
 const owner=createSkyRadianceFieldState({maxResources:1,build:async()=>++builds,
  retire:async r=>{if(r===1)await retirement.promise;}});
 const a=descriptor(),b={...descriptor(),sunIntensity:37};
 owner.set(a);await owner.idle();const lease=owner.acquire(a);owner.set(b);await tick();
 assert.equal(builds,1);assert.equal(owner.status().liveResources,1);assert.equal(owner.status().pendingBuilds,0);
 lease.release();await tick();assert.equal(builds,1,'Retirement still owns GPU memory until completion');
 retirement.resolve();await owner.idle();assert.equal(builds,2);const next=owner.acquire(b);
 assert.equal(next.resource,2);next.release();await owner.dispose();
 for(const maxResources of [0,9,1.5,Infinity])assert.throws(()=>createSkyRadianceFieldState({maxResources,build(){},retire(){}}));
});

test('retirement failure quarantines owner and blocks subsequent allocation or acquisition',async()=>{
 let builds=0;const failure=Error('unsafe retirement');
 const owner=createSkyRadianceFieldState({maxResources:1,build:async()=>++builds,retire:async()=>{throw failure;}});
 owner.set(descriptor());await owner.idle();owner.set({...descriptor(),sunIntensity:37});await owner.idle();
 assert.equal(builds,1);assert.equal(owner.status().phase,'failed');assert.equal(owner.status().error,failure);
 owner.retry();await owner.idle();assert.equal(builds,1);assert.equal(owner.acquire({...descriptor(),sunIntensity:37}),null);
 await assert.rejects(owner.dispose(),AggregateError);
});
