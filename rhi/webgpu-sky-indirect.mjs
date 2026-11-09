import {createWebGPUFrameSkyField} from './webgpu-frame-sky-field.mjs';
import {createAdmittedSkyInputPacker} from './webgpu-admitted-sky-input.mjs';
import {createAdmittedSkyFieldConsumerWGSL} from '../shaders/webgpu/admitted-sky-field.mjs';
import {describeSkyRadianceField} from '../engine/render/sky-radiance-field-state.mjs';
export {skyRadianceInputLayoutDescriptor} from './webgpu-sky-radiance-input.mjs';

export function skyIndirectBakeBindGroups() {
  return [{entries:[
    {binding:0,visibility:4,buffer:{type:'uniform',minBindingSize:512}},
    {binding:16,visibility:4,buffer:{type:'read-only-storage',minBindingSize:512}},
  ]},{entries:[
    {binding:12,visibility:4,storageTexture:{access:'write-only',format:'rgba32float'}},
    {binding:13,visibility:4,buffer:{type:'uniform',minBindingSize:64}},
  ]}];
}

export function matchesSkyIndirectFrame(input,uniforms,view) {
  if(!input||!(uniforms instanceof Float32Array)||uniforms.length!==128)return false;
  const s=describeSkyRadianceField(input.descriptor)?.snapshot,o=input.renderOrigin;
  if(!s||!Array.isArray(o)||o.length!==3||!o.every(Number.isFinite))return false;
  const current=view.renderOrigin??{x:0,y:0,z:0};
  if(o.some((v,i)=>v!==current[['x','y','z'][i]]))return false;
  const values=[[43,s.sunIntensity],[44,s.sunEnabled?1:0],[46,s.atmosphereEnabled?1:0],
    [47,s.atmosphereDensity],[48,s.atmosphereThickness],[64,0],[89,s.radius]];
  for(let i=0;i<3;i++)values.push([40+i,s.sunDirection[i]],[56+i,s.bodyCenter[i]-o[i]],[60+i,o[i]]);
  return values.every(([index,value])=>uniforms[index]===Math.fround(value));
}

/** Optional indirect variant. Canonical dispatch remains the caller's fallback.
 * No GPU resources or compilation until explicit prepare; no waits in encode.
 */
export function createWebGPUSkyIndirect({device,canonical,selectStageModuleSource,functionRange,
  sceneLayout,indirectLayout,compile,capabilities,qualification,maxResources=3}) {
  const packInput=createAdmittedSkyInputPacker({capabilities,qualification});
  const revision=qualification.modelRevision,bodyRadius=qualification.radius;
  let owner=null,pipeline=null,preparation=null,failure=null,closed=false;
  const pending=new Map();
  const prepare=()=>{
    if(closed)return Promise.reject(Error('Sky indirect disposed'));
    if(preparation)return preparation;
    preparation=Promise.resolve().then(async()=>{
      owner=createWebGPUFrameSkyField({device,canonical,selectStageModuleSource,functionRange,
        compile,revision,capabilities,maxResources,representation:'phase-factored',packInput});
      await owner.prepare();
      if(closed)return;
      const code=createAdmittedSkyFieldConsumerWGSL({canonical,selectStageModuleSource,functionRange,bodyRadius});
      const layout=device.createPipelineLayout({bindGroupLayouts:[sceneLayout,indirectLayout,owner.consumerLayout]});
      const result=await compile({code,layout,entryPoint:'indirectMain',label:'admitted-sky-indirect'});
      if(!result)throw Error('Sky indirect compiler returned no pipeline');
      if(!closed)pipeline=result;
    }).catch(error=>{failure=error;throw error;});
    preparation.catch(()=>{});return preparation;
  };
  return Object.freeze({
    prepare,
    encode({encoder,descriptor,renderOrigin,maxDistance,sceneGroup,indirectGroup,groupsX,groupsY}) {
      if(closed||!pipeline||failure)return false;
      if(!Number.isSafeInteger(groupsX)||groupsX<1||!Number.isSafeInteger(groupsY)||groupsY<1)
        throw TypeError('Positive indirect dispatch dimensions required');
      // Reject unsupported model identities through policy before owner.stage's
      // programmer-error revision check; no allocation and no missing light.
      if(packInput(descriptor,renderOrigin,maxDistance,true)===null)return false;
      const ticket=owner.stage({descriptor,renderOrigin,maxDistance});
      if(!ticket)return false;
      const tickets=pending.get(encoder)??[];tickets.push(ticket);pending.set(encoder,tickets);
      ticket.encode(encoder);
      let pass;
      try {
        pass=encoder.beginComputePass({label:'pro-indirect-admitted-sky'});
        pass.setPipeline(pipeline);pass.setBindGroup(0,sceneGroup);pass.setBindGroup(1,indirectGroup);
        pass.setBindGroup(2,ticket.bindGroup);pass.dispatchWorkgroups(groupsX,groupsY);pass.end();pass=null;
      } finally {if(pass)try{pass.end();}catch{}}
      return true;
    },
    afterSubmit(encoder) {
      const tickets=pending.get(encoder)??[];pending.delete(encoder);
      return Promise.all(tickets.map(ticket=>ticket.submitted()));
    },
    discard(encoder) {
      const tickets=pending.get(encoder)??[];pending.delete(encoder);
      for(const ticket of tickets)ticket.abort({discardedEncoder:encoder});
    },
    status(){return Object.freeze({ready:!!pipeline&&!closed,preparing:!!preparation&&!pipeline&&!failure&&!closed,
      failure,closed,pendingEncoders:pending.size,field:owner?.status()??null});},
    async dispose(){
      if(pending.size)throw Error('Discard or submit sky indirect encoders before disposal');
      closed=true;pipeline=null;
      if(preparation)try{await preparation;}catch{}
      await owner?.dispose();
    },
  });
}
