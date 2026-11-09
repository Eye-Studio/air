import {createPointSkyGeometryProgram,describePointSkyGeometry,samePointSkyGeometry} from '../engine/render/point-sky-geometry-key.mjs';

/** Shared staged producer. Geometry is reused only under an exact, validated
 * dependency identity. Scene storage epochs must change whenever bytes change.
 * No scene activation, accuracy-domain policy or implicit compilation on encode.
 */
export function createWebGPUPointSkyProducer({device,graph,selector,compile,maxGeometry=2,maxFrames=3,reuseGeometry=true}){
  if(!device||typeof compile!=='function'||!Number.isInteger(maxGeometry)||maxGeometry<1||maxGeometry>4
    ||!Number.isInteger(maxFrames)||maxFrames<1||maxFrames>8||typeof reuseGeometry!=='boolean')throw TypeError('Bounded point-sky owner required');
  const ids=['firstGather','firstRoot','volumeGather','volumeRoot','resolve'];
  if(graph?.stages?.map(s=>s.id).join()!==ids.join())throw TypeError('Ordered point-sky graph required');
  const stageSnapshots=structuredClone(graph.stages);
  const program=createPointSkyGeometryProgram({firstGather:stageSnapshots[0],firstRoot:stageSnapshots[1],
    maskStageComments:selector.maskStageComments});
  let preparing=null,runtime=null,closed=false,failure=null,nextTag=0,geometryBuilds=0,reuses=0,deviceLost=false;
  device.lost.then(()=>{deviceLost=true;});
  const geometries=new Set(),frames=new Set(),pending=new Map(),live=new Set(),waiters=new Set(),errors=[];
  const notify=()=>{for(const wake of waiters)wake();waiters.clear();};
  const assertOpen=()=>{if(closed)throw Error('Point-sky producer disposed');};
  const destroy=slot=>{for(const resource of slot.owned.toReversed())resource.destroy();};
  const prepare=()=>{
    if(closed||deviceLost)return Promise.reject(Error('Point-sky producer disposed or lost'));
    if(preparing)return preparing;
    preparing=Promise.resolve().then(async()=>{
      const layouts=new Map(),pipelines=new Map(),stages=[];
      for(const stage of stageSnapshots){
        assertOpen();const layoutKey=JSON.stringify(stage.bindGroups);
        let groups=layouts.get(layoutKey);
        if(!groups){groups=stage.bindGroups.map(desc=>device.createBindGroupLayout(desc));layouts.set(layoutKey,groups);}
        const key=stage.code+'\n'+stage.entryPoint+'\n'+layoutKey;
        let pipeline=pipelines.get(key);
        if(!pipeline){pipeline=await compile({code:stage.code,entryPoint:stage.entryPoint,label:'point-sky-'+stage.id,
          bindGroups:stage.bindGroups,layout:device.createPipelineLayout({bindGroupLayouts:groups}),assertOpen});
          assertOpen();if(!pipeline)throw Error('Point-sky compiler returned no pipeline');pipelines.set(key,pipeline);}
        stages.push({stage,pipeline,layouts:groups});
      }
      runtime=stages;
    }).catch(error=>{failure=error;throw error;});
    preparing.catch(()=>{});return preparing;
  };
  const makeBuffer=(slot,name,data,usage)=>{
    const buffer=device.createBuffer({size:typeof data==='number'?data:data.byteLength,usage});slot.owned.push(buffer);slot.resources[name]=buffer;
    if(typeof data!=='number')device.queue.writeBuffer(buffer,0,data);return buffer;
  };
  const storage=()=>GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST|GPUBufferUsage.COPY_SRC;
  const makeGeometry=(identity,input)=>{
    const slot={identity,owned:[],resources:{terrain:input.terrain.buffer,relief:input.relief.buffer},refs:0,encodedBy:null,submitted:false};
    try{
      const tag=nextTag=nextTag===0xffffffff?1:nextTag+1;slot.tag=tag;
      makeBuffer(slot,'scene',input.frame,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST);
      makeBuffer(slot,'config',input.config,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST);
      makeBuffer(slot,'firstQueries',2048*32,storage());makeBuffer(slot,'firstResults',2048*4,storage());
      makeBuffer(slot,'firstReady',2048*4,storage());
      makeBuffer(slot,'firstAdmission',new Uint32Array([2048,tag,64,32]),GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST);
      geometries.add(slot);return slot;
    }catch(error){destroy(slot);throw error;}
  };
  const makeFrame=()=>{
    const slot={owned:[],resources:{},busy:false};
    try{
      makeBuffer(slot,'scene',512,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST);
      makeBuffer(slot,'volumeQueries',2048*12*32,storage());makeBuffer(slot,'volumeResults',2048*12*4,storage());
      makeBuffer(slot,'volumeReady',2048*12*4,storage());makeBuffer(slot,'volumeAdmission',16,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST);
      makeBuffer(slot,'poison',new Uint32Array(2048*12).fill(0x7fc0a111),GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST);
      const texture=device.createTexture({label:'point-sky-phase-field',size:[64,32],format:'rgba32float',
        usage:GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_SRC|GPUTextureUsage.COPY_DST});
      slot.owned.push(texture);slot.texture=texture;slot.resources.output=texture.createView();frames.add(slot);return slot;
    }catch(error){destroy(slot);throw error;}
  };
  return Object.freeze({
    prepare,
    encode(input){
      assertOpen();if(!runtime||failure||errors.length||deviceLost)return null;
      const {encoder,frame,config,renderOrigin,resolution,terrain,relief}=input;
      if(!encoder||typeof encoder.beginComputePass!=='function'||!terrain?.buffer||!relief?.buffer)throw TypeError('Point-sky scene/encoder required');
      if(resolution?.[0]!==64||resolution?.[1]!==32)throw RangeError('Point-sky owner currently requires 64x32');
      const identity=describePointSkyGeometry({program,frame,config,renderOrigin,resolution,terrainEpoch:terrain.epoch,reliefEpoch:relief.epoch});
      let geometry=[...geometries].find(g=>samePointSkyGeometry(g.identity,identity)
        &&g.resources.terrain===terrain.buffer&&g.resources.relief===relief.buffer);
      if(geometry&&!geometry.submitted&&geometry.encodedBy&&geometry.encodedBy!==encoder)return null;
      let output=[...frames].find(f=>!f.busy);if(!output&&frames.size>=maxFrames)return null;
      if(!geometry){
        if(geometries.size>=maxGeometry){const idle=[...geometries].find(g=>g.refs===0);
          if(!idle)return null;destroy(idle);geometries.delete(idle);}
        geometry=makeGeometry(identity,input);
      }
      output??=makeFrame();output.busy=true;geometry.refs++;
      const firstNeeded=!reuseGeometry||!geometry.encodedBy&&!geometry.submitted;
      const ticket={geometry,output,encoder,firstNeeded,state:'encoding'};
      const tickets=pending.get(encoder)??[];tickets.push(ticket);pending.set(encoder,tickets);live.add(ticket);
      try{
        device.queue.writeBuffer(output.resources.scene,0,frame);
        device.queue.writeBuffer(output.resources.volumeAdmission,0,new Uint32Array([2048*12,geometry.tag,64,32]));
        const resources={...geometry.resources,...output.resources};
        if(firstNeeded){
          encoder.clearBuffer(geometry.resources.firstReady);
          encoder.copyBufferToBuffer(output.resources.poison,0,geometry.resources.firstResults,0,2048*4);
        }
        encoder.clearBuffer(output.resources.volumeReady);
        encoder.copyBufferToBuffer(output.resources.poison,0,output.resources.volumeResults,0,2048*12*4);
        encoder.copyBufferToTexture({buffer:output.resources.poison,bytesPerRow:64*16},{texture:output.texture},[64,32]);
        for(const {stage,pipeline,layouts}of runtime){
          if(!firstNeeded&&stage.id.startsWith('first'))continue;
          // Geometry kernels retain their captured reference uniform; radiance
          // kernels receive the current frame's independent Sun/atmosphere data.
          const bindings=stage.id.startsWith('first')?geometry.resources:resources;
          const groups=layouts.map((layout,g)=>device.createBindGroup({layout,entries:stage.bindGroups[g].entries.map(({binding})=>{
            const role=stage.resources[g+':'+binding],resource=bindings[role];if(!resource)throw Error('Missing point-sky resource '+role);
            return {binding,resource:role==='output'?resource:{buffer:resource}};
          })}));
          let pass;try{pass=encoder.beginComputePass({label:'point-sky-'+stage.id});pass.setPipeline(pipeline);
            groups.forEach((group,g)=>pass.setBindGroup(g,group));pass.dispatchWorkgroups(stage.id==='volumeRoot'?384:32);pass.end();pass=null;
          }finally{if(pass)try{pass.end();}catch{}}
        }
        if(firstNeeded){geometry.encodedBy=encoder;geometryBuilds++;}else reuses++;
        ticket.state='encoded';
        return Object.freeze({view:output.resources.output,texture:output.texture,geometryReused:!firstNeeded,identity});
      }catch(error){ticket.state='invalid';throw error;}
    },
    afterSubmit(encoder){
      const tickets=pending.get(encoder)??[];
      if(!tickets.length)return Promise.resolve();
      for(const t of tickets)if(t.state!=='encoded')throw Error('Invalid point-sky encoder cannot submit');
      pending.delete(encoder);
      for(const t of tickets){
        t.state='submitted';t.geometry.submitted=true;t.geometry.encodedBy=null;}
      const done=Promise.resolve().then(()=>device.queue.onSubmittedWorkDone()).catch(async error=>{errors.push(error);await device.lost;throw error;})
        .finally(()=>{for(const t of tickets){t.output.busy=false;t.geometry.refs--;live.delete(t);}notify();});
      done.catch(()=>{});return done;
    },
    discard(encoder){
      const tickets=pending.get(encoder)??[];pending.delete(encoder);
      for(const t of tickets){if(t.state==='submitted')throw Error('Submitted point-sky frame cannot discard');
        if(t.firstNeeded&&!t.geometry.submitted)t.geometry.encodedBy=null;
        t.output.busy=false;t.geometry.refs--;live.delete(t);}notify();
    },
    status(){return {ready:!!runtime&&!closed&&!deviceLost,closed,deviceLost,failure,geometryEntries:geometries.size,frameSlots:frames.size,
      geometryBuilds,reuses,pendingEncoders:pending.size,liveTickets:live.size,errors:[...errors]};},
    async dispose(){
      if(pending.size)throw Error('Submit or discard point-sky encoders before disposal');
      closed=true;if(preparing)try{await preparing;}catch{}
      while(live.size)await new Promise(resolve=>waiters.add(resolve));
      for(const g of geometries)destroy(g);for(const f of frames)destroy(f);geometries.clear();frames.clear();runtime=null;
      if(errors.length)throw new AggregateError(errors,'Point-sky retirement failed');
    },
  });
}
