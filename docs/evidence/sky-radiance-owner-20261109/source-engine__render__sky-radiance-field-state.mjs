const keys=['enabled','indirectEnabled','atmosphereEnabled','sunEnabled','bodyId','modelRevision',
 'bodyCenter','radius','anchor','east','up','north','sunDirection','sunIntensity',
 'atmosphereDensity','atmosphereThickness','resolution'];
const dot=(a,b)=>a.reduce((sum,v,i)=>sum+v*b[i],0);
const vector=(input,label)=>{
 if(!Array.isArray(input)||input.length!==3||!Array.from(input).every(Number.isFinite))throw TypeError(`${label}: finite vec3 required`);
 return Object.freeze([...input]);
};

/** Exact F64 dependency identity, not a spatial/temporal error tolerance. */
export function describeSkyRadianceField(input){
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!keys.includes(k)))
  throw TypeError('Unknown sky-radiance field descriptor');
 for(const key of ['enabled','indirectEnabled','atmosphereEnabled'])if(typeof input[key]!=='boolean')throw TypeError(`${key}: boolean required`);
 if(!input.enabled||!input.indirectEnabled||!input.atmosphereEnabled)return null;
 if(keys.some(key=>!Object.hasOwn(input,key)))throw TypeError('Incomplete sky-radiance field descriptor');
 if(typeof input.sunEnabled!=='boolean')throw TypeError('sunEnabled: boolean required');
 for(const key of ['bodyId','modelRevision'])if(typeof input[key]!=='string'||!input[key])throw TypeError(`${key}: identity required`);
 const snapshot={};
 for(const key of keys){
  if(['bodyCenter','anchor','east','up','north','sunDirection'].includes(key))snapshot[key]=vector(input[key],key);
  else if(key==='resolution'){
   const size=input[key];
   if(!Array.isArray(size)||size.length!==2||!Array.from(size).every(Number.isSafeInteger)
    ||size[0]<1||size[1]<2||size[0]>4096||size[1]>4096)throw RangeError('Invalid sky field resolution');
   snapshot[key]=Object.freeze([...size]);
  }else snapshot[key]=input[key];
 }
 for(const key of ['radius','sunIntensity','atmosphereDensity','atmosphereThickness'])
  if(!Number.isFinite(snapshot[key])||snapshot[key]<0)throw RangeError(`${key}: finite nonnegative value required`);
 if(!(snapshot.radius>0&&snapshot.atmosphereThickness>0))throw RangeError('Positive body radius and atmosphere thickness required');
 for(const name of ['east','up','north','sunDirection'])if(Math.abs(dot(snapshot[name],snapshot[name])-1)>1e-8)throw RangeError(`${name}: unit direction required`);
 for(const [a,b]of [['east','up'],['east','north'],['up','north']])
  if(Math.abs(dot(snapshot[a],snapshot[b]))>1e-8)throw RangeError('Orthonormal sky field frame required');
 return Object.freeze({key:JSON.stringify(snapshot),snapshot:Object.freeze(snapshot)});
}

/** Backend-neutral owner. build must resolve only after its field is usable.
 * retire must safely handle submitted GPU use; a lease must be released only
 * after the caller's completion fence. No device, scene or cache-domain policy.
 * Superseded builds are aborted but serialized until they actually settle.
 */
export function createSkyRadianceFieldState({build,retire,maxResources=3}){
 if(typeof build!=='function'||typeof retire!=='function')throw TypeError('Build and retirement adapters required');
 if(!Number.isSafeInteger(maxResources)||maxResources<1||maxResources>8)throw RangeError('Sky field resource cap must be1..8');
 let desired=null,pending=null,current=null,closed=false,failedKey=null,failure=null;
 const owned=new Set(),retirements=new Set(),waiters=new Set(),cleanupErrors=[];
 const notify=()=>{for(const wake of waiters)wake();waiters.clear();};
 const release=entry=>{
  if(--entry.references!==0)return;
  const retirement=Promise.resolve().then(()=>retire(entry.resource));
  retirements.add(retirement);
  retirement.catch(error=>cleanupErrors.push(error)).finally(()=>{
   owned.delete(entry);retirements.delete(retirement);pump();notify();
  });
 };
 const clearCurrent=()=>{if(current){const previous=current;current=null;release(previous);}};
 const pump=()=>{
  if(closed||pending||!desired||current?.key===desired.key||failedKey===desired.key
   ||cleanupErrors.length||owned.size>=maxResources)return;
  const request={...desired,controller:new AbortController()};pending=request;
  request.promise=Promise.resolve().then(()=>build(request.snapshot,request.controller.signal)).then(resource=>{
   if(resource===null||resource===undefined)throw Error('Sky field build returned no resource');
   const entry={key:request.key,resource,references:1};owned.add(entry);
   if(closed||desired?.key!==request.key||request.controller.signal.aborted)release(entry);
   else{current=entry;failure=null;failedKey=null;}
  }).catch(error=>{
   if(!closed&&desired?.key===request.key&&!request.controller.signal.aborted){failure=error;failedKey=request.key;}
  }).finally(()=>{pending=null;pump();notify();});
 };
 const set=input=>{
  if(closed)throw Error('Sky field state disposed');
  const next=describeSkyRadianceField(input);
  if(next?.key===desired?.key)return;
  desired=next;failedKey=null;failure=null;clearCurrent();
  pending?.controller.abort();pump();notify();
 };
 const waitUntil=async predicate=>{
  while(!predicate())await new Promise(resolve=>waiters.add(resolve));
 };
 return Object.freeze({
  set,
  acquire(input){
   if(closed||cleanupErrors.length)return null;
   const requested=describeSkyRadianceField(input);
   if(!current||requested?.key!==current.key||desired?.key!==current.key)return null;
   const entry=current;entry.references++;let released=false;
   return Object.freeze({resource:entry.resource,key:entry.key,release(){if(!released){released=true;release(entry);notify();}}});
  },
  retry(){
   if(closed)throw Error('Sky field state disposed');
   failedKey=null;failure=null;pump();
  },
  status(){return {phase:closed?'disposed':cleanupErrors.length?'failed':!desired?'disabled':current?'ready':failedKey?'failed':'pending',
   key:desired?.key??null,buildingKey:pending?.key??null,error:failure??cleanupErrors[0]??null,
   liveResources:owned.size,pendingBuilds:pending?1:0,cleanupErrors:[...cleanupErrors]};},
  idle(){return waitUntil(()=>!pending&&retirements.size===0);},
  async dispose(){
   if(!closed){closed=true;desired=null;pending?.controller.abort();clearCurrent();notify();}
   await waitUntil(()=>!pending&&owned.size===0&&retirements.size===0);
   if(cleanupErrors.length)throw new AggregateError(cleanupErrors,'Sky field retirement failed');
  },
 });
}
