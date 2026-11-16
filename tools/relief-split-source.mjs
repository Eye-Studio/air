import vm from 'node:vm';
import {reliefFieldGpuLibrary} from './relief-field-gpu-probe.mjs';
import {reliefQueryStagesWgsl} from '../shaders/webgpu/relief-query-stages.mjs';
import {reliefCellBoundsWgsl} from '../shaders/webgpu/relief-cell-bounds.mjs';
import {reliefParentDiagnosticWgsl} from '../shaders/webgpu/relief-parent-diagnostic.mjs';
import {parentAsinPartitionWgsl} from '../shaders/webgpu/parent-asin-partition.mjs';
import {explicitParentLatitudeSource,explicitParentLatitudeBounds} from '../shaders/webgpu/parent-explicit-latitude.mjs';
import {reliefWorkIdentityWgsl} from '../shaders/webgpu/relief-work-identity.mjs';
import {buildTightSmoothstepBounds} from '../shaders/webgpu/tight-smoothstep-bounds.mjs';
import {buildFiniteParentCoordinateBounds} from '../shaders/webgpu/finite-parent-coordinate-bounds.mjs';
import {useCanonicalPointCoordinateBounds} from '../shaders/webgpu/canonical-point-coordinate-bounds.mjs';
export const reliefSplitEntries=Object.freeze({radial:'airReliefRadialStage',point:'airReliefPointStage',parent:'airReliefParentStage',compose:'airReliefComposeStage'});
export function reliefSplitSources(canonical,selector,{cellTightening=false,diagnostics=false,asinUnion=false,atanReserve=false,asinPartition=false,explicitLatitude=false,queueGuard=false,typedQueue=false,workIdentity=false,envelopeCover=false,refineCover=false,canonicalGraph=false,portableAngles=false,tightSmoothstep=false,finiteParentLongitude=false,exactParentRange=false}={}){
  if(typeof asinPartition!=='boolean')throw new TypeError('Asin partition option must be boolean');
  if(typeof exactParentRange!=='boolean')throw new TypeError('Exact parent range option must be boolean');
  if(exactParentRange&&(!canonicalGraph||!envelopeCover))throw new Error('Exact parent range requires isolated full-mix cover backend');
  if(typeof finiteParentLongitude!=='boolean')throw new TypeError('Finite parent longitude option must be boolean');
  if(finiteParentLongitude&&(!canonicalGraph||!portableAngles))throw new Error('Finite parent requires portable full-mix mode');
  if(typeof tightSmoothstep!=='boolean')throw new TypeError('Tight smoothstep option must be boolean');
  if(tightSmoothstep&&!canonicalGraph)throw new Error('Tight smoothstep requires explicit full-mix graph');
  if(typeof envelopeCover!=='boolean'||typeof refineCover!=='boolean')throw new TypeError('Cover/refine options must be boolean');
  if(typeof canonicalGraph!=='boolean')throw new TypeError('Canonical graph option must be boolean');
  if(typeof portableAngles!=='boolean')throw new TypeError('Portable angles option must be boolean');
  if(portableAngles&&!canonicalGraph)throw new Error('Portable angles requires canonicalGraph');
  if(canonicalGraph&&asinPartition&&(!tightSmoothstep||!finiteParentLongitude))
    throw new Error('Full-mix asin partition requires tight finite-parent bounds; all other experiments must be false');
  if(canonicalGraph&&[cellTightening,diagnostics,asinUnion,atanReserve,explicitLatitude,queueGuard,typedQueue,workIdentity,refineCover].some(value=>value!==false))
    throw new Error('Canonical split supports envelopeCover only; all other experiments must be false');
  if(refineCover&&[envelopeCover,cellTightening,diagnostics,asinUnion,atanReserve,asinPartition,explicitLatitude,queueGuard,typedQueue,workIdentity].some(value=>value!==false))
    throw new Error('Cover refinement requires exact backend and all other experiments false');
  if(asinUnion&&asinPartition)throw new Error('Cannot partition unqualified asin union');
  if(explicitLatitude&&(asinUnion||asinPartition))throw new Error('Explicit graph cannot use asin options');
  const window={};vm.runInNewContext(selector,{window});
  const range=window.EngineWgslModuleSelector.functionRange;
  const once=(text,from,to)=>{if(text.split(from).length!==2)throw new Error('Canonical split anchor drift');return text.replace(from,to);};
  let stages=reliefQueryStagesWgsl;
  if(canonicalGraph){
    stages=once(stages,'splitWork[i].state.x=select(3u,2u,all(sample.weight==vec2f(1.0))&&all(mask==vec2f(0.0)));',
      'splitWork[i].state.x=3u;');
    stages=once(stages,`  if(status==2u&&flags==3u){
    let v=splitWork[i].bound;let field=airIvSub(v.altitude,v.actorHeight);
    if(airIvValid(field)){b=AirReliefFieldBounds(field,airIvInvalid(),v.altitude,v.mask,v.actorHeight,v.actorWeight,airIvInvalid(),airIvInvalid(),vec4u(1u,0u,0u,0u));}
  }else if(status==3u&&flags==15u){`, '  if(status==3u&&flags==15u){');
  }
  if(refineCover){
    const declaration='struct AirReliefQueryWork { bound:AirReliefFieldBounds,state:vec4u, }';
    if(stages.split(declaration).length!==2)throw new Error('Unique refine work struct required');
    stages=stages.replace(declaration,declaration+`
@group(1) @binding(4) var<storage,read> splitCoverWork:array<AirReliefQueryWork>;
// Immutable, physically distinct cover snapshot across all five exact passes.
fn airReliefCoverCanSkip(i:u32)->bool {
  if(i>=arrayLength(&splitCoverWork)){return false;}
  let cover=splitCoverWork[i];let field=cover.bound.field;let policy=cover.bound.policy.x;
  let finite=all((bitcast<vec2u>(field)&vec2u(0x7fffffffu))<vec2u(0x7f800000u));
  return cover.state.x==4u&&(policy==1u||policy==2u)&&finite&&field.x<=field.y
    &&(field.x>0.0||field.y<0.0);
}
`);
    const guard='if(i>=arrayLength(&splitCases)||i>=arrayLength(&splitWork)){return;}';
    if(stages.split(guard).length!==5)throw new Error('Expected four exact refine stage guards');
    stages=stages.replaceAll(guard,guard+'if(airReliefCoverCanSkip(i)){return;}');
  }
  if(typedQueue){
    if(!queueGuard)throw new Error('Typed queue requires active-count guard');
    const from='ro:vec4f,rd:vec4f,time:vec4f,bases:vec4u';
    if(!stages.includes(from))throw new Error('Missing queue case ABI anchor');
    stages=stages.replace(from,'ro:vec3f,ray:u32,rd:vec4f,time:vec2f,depth:u32,epoch:u32,bases:vec4u');
  }
  if(queueGuard){
    const from='if(i>=arrayLength(&splitCases)||i>=arrayLength(&splitWork)){return;}';
    if(stages.split(from).length!==5)throw new Error('Expected four queue stage guards');
    stages=stages.replaceAll(from,'if(i>=arrayLength(&splitCases)||i>=arrayLength(&splitWork)||i>=splitQueueControl[0]){return;}');
    stages='@group(1) @binding(4) var<storage,read> splitQueueControl:array<u32>;\n'+stages;
  }
  if(workIdentity){
    if(!typedQueue||!queueGuard)throw new Error('Work identity requires typed guarded queue');
    const from='splitWork[i]=AirReliefQueryWork(airReliefUnknown(),vec4u(0u,1u,0u,0u));';
    if(stages.split(from).length!==2)throw new Error('Missing radial identity producer');
    stages=stages.replace(from,'splitTags[i]=airQueueIdentity(c.ro,c.ray,c.rd,c.time,c.depth,c.epoch,c.bases,c.samples0,c.samples1);\n  '+from);
    stages=reliefWorkIdentityWgsl+'\n@group(1) @binding(5) var<storage,read_write> splitTags:array<AirQueueIdentity>;\n'+stages;
  }
  let source=reliefFieldGpuLibrary(explicitLatitude?explicitParentLatitudeSource(canonical,range):canonical,selector,{envelopeCover})+'\n'+stages;
  if(tightSmoothstep)source=buildTightSmoothstepBounds(source,range);
  if(finiteParentLongitude)source=buildFiniteParentCoordinateBounds(source,window.EngineWgslModuleSelector);
  if(exactParentRange){
    const part=range(source,'airParentGridBilinear');
    const anchor='heightEnvelopeCover(base,rect).xy';
    if(part.text.split(anchor).length!==2)throw new Error('Parent cover query drift');
    source=source.slice(0,part.start)+part.text.replace(anchor,'heightEnvelopeRect(base,rect,budget).xy')+source.slice(part.end);
  }
  if(canonicalGraph){
    const canonicalCoordinates=useCanonicalPointCoordinateBounds(source,range);
    if(!portableAngles)source=canonicalCoordinates;
  }
  if(explicitLatitude)source=explicitParentLatitudeBounds(source,range);
  if(asinUnion){
    const from='airIvAdd(airIvSub(airIvPoint(inherited.y),airIvPoint(inherited.x)),airIvPoint(0.0000681))';
    if(!source.includes(from))throw new Error('Missing asin union anchor');
    // UNQUALIFIED experiment: containment of inherited outcomes alone does NOT
    // establish a symmetric inherited error allowance around every exact value.
    // Never promote without that additional proof; default retains width.
    source=source.replace(from,'airIvPoint(0.0000681)');
  }
  if(atanReserve){
    const from='airIvPoint(0.00390625)';
    if(!source.includes(from))throw new Error('Missing atan reserve anchor');
    // delta=4096*2^-23. Two endpoint/source allowances expressed against
    // computed angle need 2*delta/(1-delta)<.001; FTZ floor stays unchanged.
    source=source.replace(from,'airIvPoint(0.001)');
  }
  if(asinPartition){
    const from='fn airParentAsin(value:vec2f)->vec2f';
    if(!source.includes(from))throw new Error('Missing asin partition anchor');
    source=source.replace(from,'fn airParentAsinUnpartitioned(value:vec2f)->vec2f')+'\n'+parentAsinPartitionWgsl;
  }
  if(cellTightening){
    const replace=(from,to)=>{if(!source.includes(from))throw new Error('Missing cell source anchor');source=source.replace(from,to);};
    replace('var height=airIvMixRawRange(airIvMixRawRange(raw));','var height=airReliefCellBounds(base,ix,iy,airIvMixRawRange(airIvMixRawRange(raw)));');
    replace('let coarse=airParentGridBilinear(parentBase,rect,budget);','let coarse=airReliefCellBounds(parentBase,coordinates.x,coordinates.rawY,airParentGridBilinear(parentBase,rect,budget));');
    replace('let fine=airParentGridBilinear(fineBase,fineRect,budget);','let fine=airReliefCellBounds(fineBase,cx,cy,airParentGridBilinear(fineBase,fineRect,budget));');
    source+='\n'+reliefCellBoundsWgsl;
  }
  const entries={...reliefSplitEntries};
  if(explicitLatitude){
    entries.scalar='airReliefExplicitScalar';
    source+=`\n@compute @workgroup_size(64) fn airReliefExplicitScalar(@builtin(global_invocation_id) gid:vec3u){
      let i=gid.x;if(i>=arrayLength(&splitCases)||i>=arrayLength(&splitWork)){return;}let c=splitCases[i];
      let times=array<f32,5>(c.samples0.x,c.samples0.y,c.samples0.z,c.samples0.w,c.samples1.x);
      var values:array<f32,5>;for(var k=0u;k<5u;k++){values[k]=globalReliefField(c.ro.xyz+c.rd.xyz*times[k]);}
      var b=airReliefUnknown();b.field=vec2f(values[0],values[1]);b.parent=vec2f(values[2],values[3]);b.altitude=vec2f(values[4],0.0);
      splitWork[i]=AirReliefQueryWork(b,vec4u(0x5343414cu,0u,0u,0u));
    }`;
  }
  if(diagnostics){source+='\n'+reliefParentDiagnosticWgsl;entries.diagnostic='airReliefParentDiagnostic';}
  return Object.fromEntries(Object.entries(entries).map(([k,entry])=>[k,window.EngineWgslModuleSelector.selectStageModuleSource(source,entry)]));
}
