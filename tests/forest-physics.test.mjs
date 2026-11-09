import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {createForestScene} from '../engine/game/forest-scene.mjs';

const keys=['x','y','z'],R=6371000;
const vector=a=>Object.fromEntries(keys.map((k,i)=>[k,a[i]]));
const dot=(a,b)=>keys.reduce((s,k)=>s+a[k]*b[k],0);
const sub=(a,b)=>vector(keys.map(k=>a[k]-b[k]));
const add=(a,b,s=1)=>vector(keys.map(k=>a[k]+s*b[k]));
const length=a=>Math.hypot(...keys.map(k=>a[k]));
const unit=a=>{const n=length(a);return vector(keys.map(k=>a[k]/n));};

function load(Jolt){
 const context=vm.createContext({window:{},console,Math});
 for(const name of ['world.js','scene.js','player.js','terrain/runtime-patch.js','world/physics-interest.js','physics/water-terrain.js','physics/jolt-body.js'])
  vm.runInContext(readFileSync(new URL('../engine/'+name,import.meta.url),'utf8'),context,{filename:name});
 return {apis:context.window,adapter:()=>context.window.EngineJoltBody.createJoltBodyAdapter(Jolt)};
}
function forest(apis,bodyCenter){
 return createForestScene({apis,bodyCenter,bodyRadius:R,normalize3:apis.EngineWorld.normalize3,sceneSeed:42,
  playerCollisionRadius:apis.EnginePlayer.COLLISION_RADIUS,playerGroundOffset:apis.EnginePlayer.GROUND_OFFSET});
}
function argsFor(apis,built,bodyCenter){
 const player=built.playerSphere,getBodyUp=p=>unit(sub(p,bodyCenter));
 const args={spheres:built.spheres,player,playerIndex:0,sceneObjects:built.sceneObjects,
  bodyCenter,bodyRadius:R,flatGravity:false,getBodyUp,playerUp:getBodyUp(player.pos),terrainPatch:built.terrainPatch,terrainExteriorPlanetGround:true,
  dt:1/120,g:9.81,floorBounceGlobal:0,objBounceGlobal:0,
  locoDelta:{deltaVx:0,deltaVy:0,deltaVz:0}};
 const interest=apis.EnginePhysicsInterest.select({focus:player.pos,bodyCenter,spheres:built.spheres,
  sceneObjects:built.sceneObjects,playerIndex:0,enterRadius:20,exitRadius:24});
 return {args,interest};
}
function surfacePoint(point,bodyCenter,radius){return add(bodyCenter,unit(sub(point,bodyCenter)),R+radius);}
function boxGap(player,box){
 const d=sub(player.pos,box.center),axes=[box.axisX,box.axisY,box.axisZ];
 const outside=axes.map((a,i)=>Math.max(0,Math.abs(dot(d,a))-box.half[keys[i]]));
 return Math.hypot(...outside)-player.radius;
}
function drive(args,direction,speed){
 args.playerUp=args.getBodyUp(args.player.pos);
 const tangent=sub(direction,vector(keys.map(k=>args.playerUp[k]*dot(direction,args.playerUp))));
 const dir=unit(tangent),delta=speed-dot(args.player.vel,dir);
 args.locoDelta=Object.fromEntries(keys.map(k=>['deltaV'+k,dir[k]*delta]));
}

// One installed WASM module, sequential worlds, no skipped runtime qualification.
test('actual forest Jolt: full membership, walking, trunk contact and huge-world rebase', {timeout:30000},async t=>{
 const Jolt=await(await import('jolt-physics')).default();
 const {apis,adapter:makeAdapter}=load(Jolt),metrics=[];
 await t.test('all authored trunk segments remain real static bodies before interest pruning',()=>{
  const built=forest(apis,vector([0,0,0])),adapter=makeAdapter();
  try{
   assert.equal(built.sceneObjects.length,3264);assert.ok(built.sceneObjects.every(b=>b.type==='box'&&b.static&&b.renderable===false));
   assert.equal(built.playerSphere.radius,apis.EnginePlayer.COLLISION_RADIUS);
   assert.equal(apis.EnginePlayer.GROUND_OFFSET,apis.EnginePlayer.COLLISION_RADIUS);
   assert.ok(Math.abs(length(built.playerSphere.pos)-R-apis.EnginePlayer.GROUND_OFFSET)<1e-8);
   const {args,interest}=argsFor(apis,built,vector([0,0,0]));args.dt=0;
   const result=adapter.stepBody(args),stats=adapter.getStats();
   assert.equal(adapter.ready,true);assert.equal(adapter.stub,false);assert.equal(result.backend,'jolt');
   assert.equal(stats.staticBodyIds.filter(id=>id!==null).length,3264,'all segments, with terrain owned separately');
   assert.ok(stats.terrainBodyId!==null,'actual ground mesh, not a tangent floor');
   assert.deepEqual(Array.from(interest.sphereIndices),[0]);assert.ok(interest.objectIndices.length>0&&interest.objectIndices.length<256);
   metrics.push({case:'full',trees:built.forest.trees.length,segments:3264,staticBodies:stats.staticBodyIds.filter(id=>id!==null).length,interestTrunks:interest.objectIndices.length});
  }finally{adapter.destroy();assert.equal(adapter.getStats().liveTemps,0);}
 });
 await t.test('120 clear-space walking steps retain real ground contact and advance',()=>{
  const center=vector([0,0,0]),built=forest(apis,center),adapter=makeAdapter(),p=built.playerSphere;
  p.pos=surfacePoint(p.pos,center,p.radius+.02);p.vel=vector([0,0,0]);
  const {args,interest}=argsFor(apis,built,center);args.physicsInterest=interest;
  const east=built.startFrame.east,start={...p.pos};let groundContacts=0,minGap=Infinity;
  try{
   for(let i=0;i<120;i++){
    drive(args,east,.8);const hit=adapter.stepBody(args);assert.equal(hit.backend,'jolt');
    groundContacts+=hit.contacts.filter(c=>dot(c.normal,args.playerUp)>.9).length;
    for(const index of interest.objectIndices)minGap=Math.min(minGap,boxGap(p,built.sceneObjects[index]));
   }
   const advance=dot(sub(p.pos,start),east),groundGap=length(sub(p.pos,center))-R-p.radius;
   assert.ok(advance>.5&&advance<1,`walking advance ${advance}`);assert.ok(groundContacts>0);
   assert.ok(Math.abs(groundGap)<.01,`ground gap ${groundGap}`);assert.ok(minGap>0,'clear route must not touch trunks');
   const stats=adapter.getStats();assert.equal(stats.contactPolicyError,null);assert.equal(stats.staticBodyIds.filter(id=>id!==null).length,interest.objectIndices.length);assert.ok(stats.terrainBodyId!==null);
   metrics.push({case:'walk',steps:120,advance,groundGap,groundContacts,minTrunkGap:minGap,interestTrunks:interest.objectIndices.length});
  }finally{adapter.destroy();assert.equal(adapter.getStats().liveTemps,0);}
 });
 await t.test('leaving the authored grid restores planet support and returning removes it',()=>{
  const center=vector([0,0,0]),built=forest(apis,center),adapter=makeAdapter(),p=built.playerSphere;
  const {args}=argsFor(apis,built,center);args.sceneRevision=1;args.dt=0;
  const anchor=built.forest.anchor,east=built.startFrame.east;
  try{
   adapter.stepBody(args);assert.equal(adapter.describeColliders(args).includePlanetGround,false);
   p.pos=surfacePoint(add(anchor,east,130),center,p.radius+.02);args.playerUp=args.getBodyUp(p.pos);
   assert.equal(adapter.describeColliders(args).includePlanetGround,true);adapter.stepBody(args);
   assert.equal(adapter.getStats().staticBodyIds.filter(id=>id!==null).length,built.sceneObjects.length+1);
   args.dt=1/120;let contacts=0;
   for(let i=0;i<90;i++)contacts+=adapter.stepBody(args).contacts.filter(c=>dot(c.normal,args.playerUp)>.9).length;
   assert.ok(contacts>0);assert.ok(Math.abs(length(sub(p.pos,center))-R-p.radius)<.01);
   p.pos=surfacePoint(anchor,center,p.radius+.02);args.playerUp=args.getBodyUp(p.pos);args.dt=0;adapter.stepBody(args);
   assert.equal(adapter.describeColliders(args).includePlanetGround,false);
   assert.equal(adapter.getStats().staticBodyIds.filter(id=>id!==null).length,built.sceneObjects.length);
  }finally{adapter.destroy();}
 });
 await t.test('continuous walking across the terrain edge remains grounded in both directions',()=>{
  const center=vector([0,0,0]),built=forest(apis,center),adapter=makeAdapter(),p=built.playerSphere,patch=built.terrainPatch;
  const q=patch.queryLocal(118,0);p.pos=patch.localToWorld({x:118,y:q.height+p.radius+.02,z:0});p.vel=vector([0,0,0]);
  const {args}=argsFor(apis,built,center);args.sceneRevision=1;args.physicsInterest={sphereIndices:[0],objectIndices:[]};
  let outsideGrounded=0,insideGrounded=0,maxEast=0;
  try{
   for(const sign of [1,-1])for(let i=0;i<240;i++){
    drive(args,add(vector([0,0,0]),built.startFrame.east,sign),2);
    const result=adapter.stepBody(args),local=patch.worldToLocal(p.pos);maxEast=Math.max(maxEast,local.x);
    if(result.grounded){if(local.x>120.5)outsideGrounded++;if(local.x<119.5)insideGrounded++;}
    const sample=patch.queryWorld(p.pos);
    const gap=sample?dot(sub(p.pos,sample.point),patch.frame.up)-p.radius:length(sub(p.pos,center))-R-p.radius;
    assert.ok(Math.abs(gap)<.03,`continuous edge gap ${gap}`);
   }
   assert.ok(maxEast>121&&patch.worldToLocal(p.pos).x<119);
   assert.ok(outsideGrounded>10&&insideGrounded>10,'Both actual contact domains must support grounded locomotion');
  }finally{adapter.destroy();}
 });
 for(const rebased of [false,true])for(const translated of [false,true])await t.test(`120 driven trunk-contact steps${translated?' at1e9 offset':''}${rebased?' with matched out/back rebase':''}`,()=>{
  const center=vector(translated?[1e9,-1e9,1e9]:[0,0,0]),built=forest(apis,center),adapter=makeAdapter(),p=built.playerSphere;
  const sorted=built.sceneObjects.map((box,index)=>({box,index,d:length(sub(box.center,built.forest.anchor))})).sort((a,b)=>a.d-b.d),{box,index}=sorted[0];
  const base=add(box.center,box.axisY,-box.half.y),side=box.half.x+p.radius+.4;
  p.pos=surfacePoint(add(base,box.axisX,side),center,p.radius+.02);p.vel=vector([0,0,0]);
  const {args,interest}=argsFor(apis,built,center);args.physicsInterest=interest;assert.ok(interest.objectIndices.includes(index));
  assert.ok(boxGap(p,box)>.39,'Approach must start outside, not inside the trunk');
  const descriptor=adapter.describeColliders(args).colliders.find(c=>c.name===box.name);
  assert.ok(descriptor);assert.deepEqual({...descriptor.center},{...box.center});
  if(translated)assert.ok(length(sub(box.center,center))>R-20&&length(adapter.getAnchor())===0);
  let wallContacts=0,minGap=Infinity,maxLocal=0,rebaseDistance=0;
  try{
   if(rebased){
    const start={...p.pos};args.dt=0;adapter.stepBody(args);const before=adapter.getAnchor();
    p.pos=surfacePoint(add(start,box.axisX,220),center,p.radius+.02);args.playerUp=args.getBodyUp(p.pos);adapter.stepBody(args);
    rebaseDistance=length(sub(adapter.getAnchor(),before));assert.ok(rebaseDistance>180);
    p.pos=start;args.playerUp=args.getBodyUp(p.pos);adapter.stepBody(args);args.dt=1/120;
   }
   const start={...p.pos};
   for(let i=0;i<120;i++){
    drive(args,add(vector([0,0,0]),box.axisX,-1),2);const hit=adapter.stepBody(args);
    wallContacts+=hit.contacts.filter(c=>Math.abs(dot(c.normal,box.axisX))>.9).length;
    minGap=Math.min(minGap,boxGap(p,box));maxLocal=Math.max(maxLocal,length(sub(p.pos,adapter.getAnchor())));
    assert.ok(keys.every(k=>Number.isFinite(p.pos[k])&&Number.isFinite(p.vel[k])));
   }
   const finalGap=boxGap(p,box),advance=-dot(sub(p.pos,start),box.axisX),stats=adapter.getStats();
   assert.ok(wallContacts>0,'Must observe actual Jolt side-normal contact, not just ground');
   assert.ok(minGap>=-.001,`sphere/OBB penetration exceeds 1mm solver budget: ${minGap}`);assert.ok(finalGap<.02,`final contact gap ${finalGap}`);
   assert.ok(advance>.25&&advance<.5,`stopped approach ${advance}`);assert.ok(maxLocal<adapter.rebaseLimit);
   assert.equal(stats.contactPolicyError,null);assert.equal(stats.staticBodyIds.filter(id=>id!==null).length,interest.objectIndices.length);assert.ok(stats.terrainBodyId!==null);
   metrics.push({case:translated?'translated-trunk':'trunk',rebased,steps:120,wallContacts,minGap,finalGap,advance,maxLocal,rebaseDistance,interestTrunks:interest.objectIndices.length});
  }finally{adapter.destroy();assert.equal(adapter.getStats().liveTemps,0);}
 });
 for(const rebased of [false,true]){
  const near=metrics.find(m=>m.case==='trunk'&&m.rebased===rebased),far=metrics.find(m=>m.case==='translated-trunk'&&m.rebased===rebased);
  assert.ok(Math.abs(near.advance-far.advance)<.00001,'Huge translation with identical solver history must preserve the contact stopping position');
  assert.ok(Math.abs(near.finalGap-far.finalGap)<.00001);
 }
 t.diagnostic(JSON.stringify({solver:'installed jolt-physics WASM 1.1.0',playerProxy:'EnginePlayer sphere; not skeletal or capsule collision',
  collisionRadius:apis.EnginePlayer.COLLISION_RADIUS,groundOffset:apis.EnginePlayer.GROUND_OFFSET,metrics,
  scope:'Selected forest trunk and bounded tangent-ground contacts only; no renderer, FPS or native acceptance.'}));
});
