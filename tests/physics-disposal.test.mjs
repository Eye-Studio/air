import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {setImmediate as tick} from 'node:timers/promises';
const raw=readFileSync(new URL('../engine/physics/engine.js',import.meta.url),'utf8');
const source=raw.replace('import(JOLT_MODULE_URL)',"testImport('jolt')").replace("import('../../pkg/physics_wasm.js')","testImport('wasm')");
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return{promise,resolve,reject};};
function setup({load,create}={}){
 const adapters=[],warnings=[],imports=[];
 const adapter=()=>{const a={ready:true,destroyed:0,stepBody:()=>({terrainOwned:true}),destroy(){this.destroyed++;}};adapters.push(a);return a;};
 const context=vm.createContext({window:{EngineBodyPhysics:{},EngineJoltBody:{createJoltBodyAdapter:()=>create?create(adapter):adapter()}},
  console:{warn:(...a)=>warnings.push(a)},testImport:kind=>{imports.push(kind);return load?.(kind)??Promise.resolve({default:async()=>({})});}});
 vm.runInContext(source,context);
 const engine=context.window.EnginePhysics.createPhysicsEngine({maxSpheres:4,floatsPerSphere:10,useWasmBodyPhysics:true});
 return{engine,adapter,adapters,warnings,imports};
}
function world(w){
 const old=w.adapter();Object.assign(w.engine.jolt,{body:old,module:{},ready:true});
 const player={pos:{x:1e12,y:0,z:0},vel:{x:1,y:2,z:3}};
 return{old,args:{spheres:[player],sceneObjects:[],playerIndex:0,player,terrainPatch:{}}};
}
test('dispose is idempotent, releases references and permanently rejects stepping',async()=>{
 const w=setup(),{old}=world(w);
 Object.assign(w.engine.wasm,{ready:true,loaded:true,memory:{},bufferView:new Float32Array(4),step(){},stepBodyLocal(){}});
 w.engine.dispose();w.engine.dispose();assert.equal(old.destroyed,1);
 for(const [obj,key]of [[w.engine.jolt,'body'],[w.engine.jolt,'module'],[w.engine.wasm,'memory'],[w.engine.wasm,'bufferView'],[w.engine.wasm,'stepBodyLocal']])assert.equal(obj[key],null);
 assert.equal(w.engine.getStatus().active,false);assert.equal(w.engine.getActiveBackend(),'none');
 assert.throws(()=>w.engine.stepPlayer({}),/disposed/);assert.throws(()=>w.engine.setBackendMode('jolt'),/disposed/);
 assert.throws(()=>w.engine.prepareWorldGeneration({}),/disposed/);
 assert.equal(await w.engine.loadJolt(),false);assert.equal(await w.engine.bootWasm(),false);assert.equal(w.imports.length,0);
});
for(const state of ['staged','committed','rolledback'])test(`dispose retires ${state} transaction and current solver once`,()=>{
 const w=setup(),{old,args}=world(w),txn=w.engine.prepareWorldGeneration(args);
 if(state==='committed')txn.commit();if(state==='rolledback'){txn.commit();txn.rollback();}
 w.engine.dispose();txn.dispose();w.engine.dispose();assert.equal(old.destroyed,1);assert.equal(w.adapters[1].destroyed,1);
 assert.throws(()=>txn.commit(),/stale or closed/);assert.throws(()=>txn.rollback(),/closed/);
});
test('staged cleanup failure cannot prevent retiring the live solver',()=>{
 const w=setup(),{old,args}=world(w);w.engine.prepareWorldGeneration(args);
 w.adapters[1].destroy=()=>{throw Error('staged cleanup failed');};
 assert.throws(()=>w.engine.dispose(),/cleanup failed/);assert.equal(old.destroyed,1);assert.equal(w.engine.jolt.body,null);
 w.engine.dispose();assert.equal(old.destroyed,1);
});
test('close during import prevents Jolt factory invocation/publication',async()=>{
 const pending=deferred();let calls=0;const w=setup({load:()=>pending.promise}),job=w.engine.loadJolt();w.engine.dispose();
 pending.resolve({default:async()=>{calls++;return{};}});assert.equal(await job,false);assert.equal(calls,0);
 assert.equal(w.adapters.length,0);assert.equal(w.engine.jolt.loading,false);
});
test('close during Jolt factory prevents adapter publication and late errors',async()=>{
 const pending=deferred(),w=setup({load:async()=>({default:()=>pending.promise})});
 const job=w.engine.loadJolt();await tick();w.engine.dispose();pending.resolve({});assert.equal(await job,false);
 assert.equal(w.adapters.length,0);assert.equal(w.engine.jolt.module,null);assert.equal(w.warnings.length,0);
 const failed=deferred(),other=setup({load:()=>failed.promise}),late=other.engine.loadJolt();other.engine.dispose();
 failed.reject(Error('late network error'));assert.equal(await late,false);assert.equal(other.engine.jolt.error,null);assert.equal(other.warnings.length,0);
});
test('reentrant close during adapter construction destroys the unpublished adapter',async()=>{
 let w;w=setup({create:make=>{const a=make();w.engine.dispose();return a;}});
 assert.equal(await w.engine.loadJolt(),false);assert.equal(w.adapters[0].destroyed,1);
 assert.equal(w.engine.jolt.body,null);assert.equal(w.engine.jolt.ready,false);
});
test('close during WASM import/initialization never republishes memory or callbacks',async()=>{
 for(const duringImport of [true,false]){
  const pending=deferred();let init=0;
  const module={default:()=>{init++;return duringImport?Promise.resolve():pending.promise;},memory:{buffer:new ArrayBuffer(64)},
   get_physics_buffer_ptr:()=>0,physics_buffer_len:()=>4,physics_step_planet_local(){}};
  const w=setup({load:()=>duringImport?pending.promise:Promise.resolve(module)}),job=w.engine.bootWasm();
  if(!duringImport)await tick();w.engine.dispose();pending.resolve(duringImport?module:undefined);
  assert.equal(await job,false);assert.equal(w.engine.wasm.bufferView,null);assert.equal(w.engine.wasm.loaded,false);assert.equal(init,duringImport?0:1);
 }
});
test('real Jolt WASM scene closes native bodies and a replacement facade remains usable',async()=>{
 const Jolt=await(await import('jolt-physics')).default();
 const context=vm.createContext({window:{EngineBodyPhysics:{}},console,Math});
 vm.runInContext(readFileSync(new URL('../engine/physics/jolt-body.js',import.meta.url),'utf8'),context);
 vm.runInContext(raw,context);
 const create=()=>context.window.EnginePhysics.createPhysicsEngine({maxSpheres:4,floatsPerSphere:10});
 const sphere={pos:{x:0,y:3,z:0},vel:{x:0,y:0,z:0},radius:.36,mass:1,restitution:0,friction:.85};
 for(let i=0;i<2;i++){
  const engine=create(),adapter=context.window.EngineJoltBody.createJoltBodyAdapter(Jolt);
  Object.assign(engine.jolt,{body:adapter,module:Jolt,ready:true});
  adapter.stepBody({player:sphere,spheres:[sphere],playerIndex:0,playerUp:{x:0,y:1,z:0},getBodyUp:()=>({x:0,y:1,z:0}),
   bodyCenter:{x:0,y:0,z:0},bodyRadius:0,flatGravity:true,sceneObjects:[],dt:1/60,g:9.81,locoDelta:{deltaVx:0,deltaVy:0,deltaVz:0}});
  assert.equal(adapter.getStats().sphereBodyIds.length,1);
  engine.dispose();engine.dispose();assert.equal(adapter.getStats().sphereBodyIds.length,0);
  assert.equal(adapter.getStats().staticBodyIds.length,0);assert.equal(engine.jolt.body,null);
 }
});
