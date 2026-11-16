/** RHI-owned mesh/atlas retirement. Detach synchronously while idle, then fence
 * submitted users before destruction. A failed fence retains resources and
 * permits an explicit retry; it is never interpreted as successful retirement. */
export function createRigidMeshRetirement({device,textures,pending,assertIdle}={}){
  const isSet=value=>{try{Set.prototype.has.call(value,null);return true;}catch{return false;}};
  const missing=[];
  if(typeof device?.queue?.onSubmittedWorkDone!=='function')missing.push('queue fence');
  if(!isSet(textures))missing.push('texture Set');
  if(!isSet(pending))missing.push('pending Set');
  if(typeof assertIdle!=='function')missing.push('idle guard');
  if(missing.length)throw TypeError('Rigid retirement owner dependencies required: '+missing.join(', '));
  const records=new WeakMap();
  return Object.freeze({
    track(handle,owner,texture){
      if(!handle||typeof handle!=='object'||records.has(handle)||typeof owner?.retire!=='function'
        ||typeof texture?.destroy!=='function'||!textures.has(texture))throw TypeError('Owned rigid mesh and atlas required');
      records.set(handle,{owner,texture,retirement:null,job:null});
    },
    release(handle){
      assertIdle();const record=records.get(handle);
      if(!record)return Promise.resolve(false);
      if(record.job)return record.job;
      record.retirement??=record.owner.retire(handle);
      const job=Promise.resolve().then(()=>device.queue.onSubmittedWorkDone()).then(()=>{
        record.retirement.release();record.texture.destroy();textures.delete(record.texture);
        records.delete(handle);return true;
      });
      record.job=job;pending.add(job);
      job.then(()=>pending.delete(job),()=>{pending.delete(job);record.job=null;});
      return job;
    },
  });
}
