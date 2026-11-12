import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {seedDirectLocalEmitterRecords} from './direct-local-emitter-seed.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
export const LOCAL_VISIBILITY_BOUNDARY_METHODS=Object.freeze([
  0.4999999701976776,0.5,1.5,1.5000001192092896,2,2.5,2.500000238418579,3,
]);
export const HEADLAMP_QUERY_BOUNDARY_METHODS=Object.freeze([
  ...LOCAL_VISIBILITY_BOUNDARY_METHODS,2.499999761581421,
]);

export function localEmitterExecutionCases({methodBoundaries=false,headlampBoundaries=false,absenceOnly=false}={}){
  assert.equal(typeof methodBoundaries,'boolean');
  assert.equal(typeof headlampBoundaries,'boolean');
  assert.equal(typeof absenceOnly,'boolean');
  assert.ok(!absenceOnly||!methodBoundaries&&!headlampBoundaries,'Absence cases cannot claim live-emitter boundary coverage');
  if(absenceOnly)return [0,Math.fround(.001),-1].flatMap((intensity,i)=>
    HEADLAMP_QUERY_BOUNDARY_METHODS.map(method=>['absent-'+i+'-'+method,intensity,0,1,method,1]));
  const cases=[['ambient',0,0,0,3,1],['headlamp-clear',2,0,0,3,1],['headlamp-blocked',2,0,1,3,1],
    ['line-clear',0,1,0,3,1],['line-blocked',0,1,1,3,1],['both-clear',2,1,0,3,1],
    ['both-blocked',2,1,1,3,1],['shadows-off',2,1,1,3,0],['sampled',2,1,1,1,1],['hard',2,1,1,0,1]];
  if(methodBoundaries)for(const method of LOCAL_VISIBILITY_BOUNDARY_METHODS)
    cases.push(['line-method-'+method,0,1,1,method,1]);
  if(headlampBoundaries)for(const method of HEADLAMP_QUERY_BOUNDARY_METHODS)
    for(const blocked of [0,1])cases.push(['headlamp-method-'+method+'-'+blocked,2,0,blocked,method,1]);
  return cases;
}

export function seedLocalEmitterRecords(manifest){
  if(manifest.entryPoint==='directMain')return seedDirectLocalEmitterRecords(manifest);
  const wet=manifest.primaryWater===true,stride=wet?1024:384;
  const layouts=manifest.layouts,pixel=layouts[wet?'SpecularContinuationPixel':'SpecularCompactPixel'],leaf=layouts.SpecularContinuationLeaf;
  assert.equal(manifest.bytesPerPixel,stride);assert.equal(pixel.stride,stride);
  const offset=(layout,name)=>{const m=layout.members.find(m=>m.name===name);assert.ok(m);return m.offset;};
  const parent=wet?layouts.SpecularContinuationParent:null,parentOffset=wet?offset(pixel,'parent'):0;
  const leafOffset=wet?parentOffset+offset(parent,'leaves'):offset(pixel,'leaf'),hitOffset=offset(leaf,'hit');
  const data=new Float32Array(64*stride/4),leafCapacity=wet?4:1,activeLeaves=[];
  const set=(base,layout,name,values)=>data.set(Array.isArray(values)?values:[values],(base+offset(layout,name))/4);
  for(let i=0;i<64;i++){
    const base=i*stride,kind=i%16,waterMode=wet&&![3,4,6].includes(kind),rays=i%2?1:2;
    set(base,pixel,'isSpecular',kind===7?0:1);
    set(base+offset(pixel,'base'),layouts.SpecularStageBase,'applyReflection',kind===8?0:1);
    if(wet){set(base+parentOffset,parent,'waterMode',waterMode?1:0);set(base+parentOffset,parent,'rayCount',rays);}
    activeLeaves.push(kind===7||kind===8?0:waterMode?rays*2:1);
    for(let j=0;j<leafCapacity;j++){
    const l=base+leafOffset+j*leaf.stride,h=l+hitOffset;
    set(l,leaf,'ro',[kind===14?3:0,1,4]);set(l,leaf,'rd',[0,0,-1]);
    set(h,layouts.Hit,'t',kind===2?-1:4);set(h,layouts.Hit,'normal',kind===9?[0,-1,0]:[0,1,0]);
    set(h,layouts.Hit,'color',kind===12?[.0001,5,.7]:[.3,.5,.7]);
    set(h,layouts.Hit,'emission',kind===1?2:0);set(h,layouts.Hit,'isCharacter',kind===5?1:0);
    set(h,layouts.Hit,'isGravityBody',kind===6?1:0);set(h,layouts.Hit,'isRing',kind===11?1:0);
    set(l,leaf,'useShaded',kind===3?0:1);set(l,leaf,'useApprox',kind===4?1:0);
    if(wet){
      // Match the actual WATER_SEC_* constants; the probe checks their declarations.
      set(l,leaf,'status',kind===2?2:kind===10?3:kind===15?4:kind===13?0:1);
      set(l,leaf,'waterPath',2+j*1.25);set(l,leaf,'inWater',1);
    }
    set(l,leaf,'color',[91+i+j,92+i+j,93+i+j]);set(l,leaf,'weight',.7);
    }
  }
  const colorOffsets=Array.from({length:leafCapacity},(_,j)=>leafOffset+j*leaf.stride+offset(leaf,'color'));
  return {data,colorOffset:colorOffsets[0],colorOffsets,stride,wet,leafCapacity,activeLeaves};
}

/** Executes actual unmodified continuation kernels; not a substitute shader. */
export async function executeLocalEmitterPair({device,contracts,layouts,pipelines,manifest,save,reference:archivedReference=null,method:fixedMethod=null,baselineOnly=false,methodBoundaries=false,headlampBoundaries=false,absenceOnly=false}){
  assert.ok(baselineOnly?!archivedReference&&pipelines.length===1:archivedReference?pipelines.length===1:[2,4].includes(pipelines.length));
  assert.ok(fixedMethod===null||fixedMethod===3);
  assert.equal(typeof methodBoundaries,'boolean');
  assert.ok(!methodBoundaries||!archivedReference&&fixedMethod===null&&!baselineOnly,'Boundary cases require fresh complete pair');
  assert.equal(typeof headlampBoundaries,'boolean');
  assert.ok(!headlampBoundaries||!archivedReference&&fixedMethod===null&&!baselineOnly,'Headlamp boundaries require fresh complete pair');
  assert.equal(typeof absenceOnly,'boolean');
  assert.ok(!absenceOnly||!archivedReference&&fixedMethod===null&&!baselineOnly&&!methodBoundaries&&!headlampBoundaries,
    'Absence execution requires isolated complete pair');
  const owned=[],own=x=>(owned.push(x),x),buffer=(bytes,usage)=>own(device.createBuffer({size:bytes,usage}));
  const storage=(data)=>{
    const b=buffer(data.byteLength,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST|GPUBufferUsage.COPY_SRC);
    device.queue.writeBuffer(b,0,data);return b;
  };
  const wet=manifest.primaryWater===true;
  const direct=manifest.entryPoint==='directMain';
  assert.ok(!archivedReference||!wet,'Archived reference covers dry only');
  const report={scope:wet?'Wet1024B actual specular local-light kernel execution, not water optics/direct/full-frame/FPS acceptance'
    :'Dry384B actual specular local-light kernel execution, not wet/direct/full-frame/FPS acceptance',cases:[],passed:false};
  if(direct)report.scope='Direct16B local-light kernel execution with seeded G-buffer, not full-scene/native/FPS acceptance';
  try{
    const seed=seedLocalEmitterRecords(manifest);await save('execution-seed.f32.bin',Buffer.from(seed.data.buffer));
    if(wet||direct)await save('execution-layout.json',{stride:seed.stride,colorOffsets:seed.colorOffsets,activeLeaves:seed.activeLeaves,leafCapacity:seed.leafCapacity});
    const uniform=buffer(496,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST);
    const spheres=new Float32Array(32*16);spheres.set([0,5,0,1]);
    const line=new Float32Array([-4,10,0,.15,4,10,0,3,1,.8,.6,0]);
    const packets={boxes:new Float32Array(24),character:new Float32Array(32),terrain:new Float32Array(32),
      water:new Float32Array(32),relief:new Float32Array(256)};
    if(archivedReference){
      archivedReference.assertContracts(contracts);archivedReference.assertScene({manifest,seed,spheres,line,packets});
      report.reference=archivedReference.identity;
    }
    await save('execution-spheres.bin',Buffer.from(spheres.buffer));await save('execution-lines.bin',Buffer.from(line.buffer));
    const resources=new Map([[0,{buffer:uniform}],[1,{buffer:storage(spheres)}],
      [2,device.createSampler({minFilter:'linear',magFilter:'linear'})],
      [6,{buffer:storage(packets.boxes)}],[7,{buffer:storage(packets.character)}],
      [12,{buffer:storage(line)}],[16,{buffer:storage(packets.terrain)}],
      [17,{buffer:storage(packets.water)}],[18,{buffer:storage(packets.relief)}]]);
    const texture=descriptor=>own(device.createTexture({...descriptor,size:[8,8],
      usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.COPY_DST|GPUTextureUsage.COPY_SRC}));
    for(const entry of contracts.sceneLayout)if(entry.texture)resources.set(entry.binding,texture({format:'rgba16float'}).createView());
    const scene=device.createBindGroup({layout:layouts[0],entries:contracts.sceneLayout.map(e=>({binding:e.binding,resource:resources.get(e.binding)}))});
    const targetEntries=[];
    for(const e of contracts.layouts[contracts.passLayouts[direct?'direct':'specular']]){
      assert.ok(e.texture||e.storageTexture);
      const format=e.storageTexture?.format??(e.texture.sampleType==='unfilterable-float'?'rgba32float':'rgba16float');
      const t=texture({format}),input=seed.gbuffer?.[e.binding];
      if(input){
        assert.equal(input.format,format);device.queue.writeTexture({texture:t},input.data,{bytesPerRow:8*4*input.data.BYTES_PER_ELEMENT},[8,8]);
        await save('execution-gbuffer-'+e.binding+'.bin',Buffer.from(input.data.buffer));
      }
      targetEntries.push({binding:e.binding,resource:t.createView()});
    }
    const target=device.createBindGroup({layout:layouts[1],entries:targetEntries});
    const tile=buffer(16,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST);device.queue.writeBuffer(tile,0,new Uint32Array([0,0,8,8]));
    const scratch=storage(seed.data),scratchGroup=device.createBindGroup({layout:layouts[2],entries:[
      {binding:0,resource:{buffer:scratch}},{binding:1,resource:{buffer:tile}},
    ]});
    const read=buffer(seed.data.byteLength,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
    const cases=localEmitterExecutionCases({methodBoundaries,headlampBoundaries,absenceOnly});
    const colors={};
    for(const[name,headlamp,lineCount,sphereCount,method,shadows]of cases){
      if(archivedReference&&!archivedReference.caseNames.includes(name))continue;
      if(fixedMethod!==null&&method!==fixedMethod)continue;
      const u=new Float32Array(124);u.set([8,8,0,0]);u.set([0,1,4,60],4);
      u[13]=shadows;u[14]=method;u[18]=1;u[20]=1;u[24]=100;u[27]=sphereCount;
      u.set([0,10,0,headlamp],32);u.set([1,.8,.6,0],36);u.set([0,1,0,0],40);
      u.set([0,-100,0,1],56);u.set([0,100,lineCount,.15],88);u.set([0,-1,0,.5],92);u[96]=1;
      if(direct){u.set([0,0,-1],72);u.set([1,0,0],76);u.set([0,1,0],80);}
      await save('execution-'+name+'-uniform.bin',Buffer.from(u.buffer));device.queue.writeBuffer(uniform,0,u);
      let reference;
      for(const role of baselineOnly?['canonical']:['canonical','candidate']){
        let bytes;
        if(archivedReference&&role==='canonical')bytes=archivedReference.read(name,u);
        else{
        device.queue.writeBuffer(scratch,0,seed.data);const encoder=device.createCommandEncoder();
        for(const pipeline of archivedReference?pipelines:role==='canonical'?[pipelines[0]]:pipelines.slice(1)){
          const pass=encoder.beginComputePass();pass.setPipeline(pipeline);pass.setBindGroup(0,scene);pass.setBindGroup(1,target);
          pass.setBindGroup(2,scratchGroup,[0]);pass.dispatchWorkgroups(1,1,seed.leafCapacity);pass.end();
        }
        encoder.copyBufferToBuffer(scratch,0,read,0,seed.data.byteLength);device.queue.submit([encoder.finish()]);
        await read.mapAsync(GPUMapMode.READ);bytes=Buffer.from(read.getMappedRange().slice(0));read.unmap();
        }
        await save('execution-'+name+'-'+role+'.bin',bytes);
        const values=new Float32Array(bytes.buffer,bytes.byteOffset,bytes.length/4);assert.ok(values.every(Number.isFinite));
        if(role==='canonical'){
          reference=bytes;colors[name]=Array.from(values.slice(seed.colorOffset/4,seed.colorOffset/4+3));
          for(const i of [7,8])assert.ok(bytes.subarray(i*seed.stride,(i+1)*seed.stride).equals(Buffer.from(seed.data.buffer,i*seed.stride,seed.stride)),'Inactive record unchanged');
        }else assert.ok(bytes.equals(reference),'Exact complete scratch '+name);
      }
      report.cases.push({name,exact:!baselineOnly,canonicalSha256:sha(reference),firstColor:colors[name]});
    }
    const energy=a=>a.reduce((sum,v)=>sum+v,0);
    for(const lamp of absenceOnly?[]:['headlamp','line']){
      assert.ok(energy(colors[lamp+'-clear'])>energy(colors.ambient),'Positive '+lamp+' witness');
      assert.ok(energy(colors[lamp+'-blocked'])<energy(colors[lamp+'-clear']),'Shadowed '+lamp+' witness');
    }
    if(absenceOnly){
      assert.ok(cases.length===27);
      assert.ok(report.cases.every(c=>c.firstColor.some((v,i)=>v!==seed.data[seed.colorOffset/4+i])),
        'Absence comparison must not be a no-op over seeded colors');
    }
    if(headlampBoundaries)for(const method of HEADLAMP_QUERY_BOUNDARY_METHODS){
      const clear=colors['headlamp-method-'+method+'-0'];
      const blocked=colors['headlamp-method-'+method+'-1'];
      assert.ok(energy(clear)>energy(colors.ambient),'Positive headlamp boundary witness '+method);
      assert.ok(energy(blocked)<energy(clear),'Shadowed headlamp boundary witness '+method);
    }
    report.baselineOnly=baselineOnly;report.passed=!baselineOnly;report.completed=true;return report;
  }finally{for(const resource of owned.reverse())resource.destroy();report.resourcesDestroyed=owned.length;await save('execution-report.json',report);}
}
