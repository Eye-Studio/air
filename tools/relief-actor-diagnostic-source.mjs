import assert from 'node:assert/strict';
import vm from 'node:vm';
import {canonicalReliefFieldShader} from './canonical-relief-field-source.mjs';

/** OFF diagnostic output reuses the 240B QA stride, NOT a field-bound ABI.
 * Only first80B are written; remaining160B must retain the poison sentinel. */
export function reliefActorDiagnosticShader(canonical,selector){
  const window={};vm.runInNewContext(selector,{window});
  const {functionRange,selectStageModuleSource}=window.EngineWgslModuleSelector;
  let source=canonicalReliefFieldShader(canonical,selector,{envelopeCover:true});
  const range=functionRange(source,'qaReliefFieldMain');
  const entry=`fn qaReliefFieldMain(@builtin(global_invocation_id) gid:vec3u){
  if(gid.x>=arrayLength(&cases)){return;}let c=cases[gid.x];
  let frame=globalReliefPointFrame();
  let coordinate=airPointCoordinateBounds(frame,c.ro.xyz,c.rd.xyz,c.time.xy);
  let sample=airPointGridBounds(c.bases.z,coordinate.x,coordinate.y,frame.up.w,512u);
  let actor=u32(globalRelief[15]);
  let mask=airPointActorMaskBounds(coordinate.x,coordinate.y,u32(frame.east.w),u32(frame.north.w),globalRelief[actor+38u]);
  outputs[gid.x].bound=AirReliefFieldBounds(coordinate.x,coordinate.y,sample.height,sample.weight,mask,
    vec2f(select(0.0,1.0,airIvValid(coordinate.x)),select(0.0,1.0,airIvValid(coordinate.y))),
    vec2f(select(0.0,1.0,airIvValid(sample.height)),select(0.0,1.0,airIvValid(sample.weight))),
    vec2f(select(0.0,1.0,airIvValid(mask)),0.0),vec4u(0x41435444u,1u,0u,0u));
}`;
  source=source.slice(0,range.start)+entry+source.slice(range.end);
  return selectStageModuleSource(source,'qaReliefFieldMain');
}

export function checkActorDiagnostic(bytes,count){
  assert.equal(count,273);assert.equal(bytes.length,count*240);
  const result={rows:count,invalidCoordinateX:0,invalidCoordinateY:0,invalidHeight:0,invalidWeight:0,invalidMask:0};
  for(let i=0;i<count;i++){
    const at=i*240;assert.deepEqual([64,68,72,76].map(k=>bytes.readUInt32LE(at+k)),[0x41435444,1,0,0]);
    for(let k=80;k<240;k+=4)assert.equal(bytes.readUInt32LE(at+k),0x7fc00000,'Unused diagnostic tail must remain poisoned');
    for(const [offset,key]of [[40,'invalidCoordinateX'],[44,'invalidCoordinateY'],[48,'invalidHeight'],[52,'invalidWeight'],[56,'invalidMask']]){
      const valid=bytes.readFloatLE(at+offset);assert.ok(valid===0||valid===1);if(valid===0)result[key]++;
    }
    assert.equal(bytes.readFloatLE(at+60),0);
  }
  return result;
}
