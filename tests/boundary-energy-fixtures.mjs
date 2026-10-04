import { packBoundaryEnergyParameters } from '../engine/water/boundary-energy-parameters.mjs';
import { surfaceEnergyBoundaryReference } from '../engine/water/surface-energy-boundary-reference.mjs';

export function createBoundaryEnergyFixtures() {
  const options={spacing:.008,epsilon:.05,gammaFV:.0728,gammaFB:.031,gammaBV:.092,gammaBF:.047};
  const F=[0,0,0,0,.007,.002,.001,0,-.003,.011,.004,0];
  const B=[.002,-.006,.003,0,.012,-.004,-.002,0];
  const cases=[];
  const add=(name,f,b,patch={},mutate=null)=>{
    const settings={...options,...patch},countF=f.length/4,countB=b.length/4,total=countF+countB;
    const capacity=Math.max(1,total+2),positions=new Float32Array(capacity*4);
    positions.set(f);positions.set(b,f.length);
    const uniform=packBoundaryEnergyParameters(countF,countB,settings);
    const initial=Float32Array.from({length:capacity*4},(_,i)=>10+i/16);
    const frozen=Float32Array.from({length:capacity*4},(_,i)=>-20-i/16);
    const expected=initial.slice();
    const oracle=surfaceEnergyBoundaryReference(positions.slice(0,f.length),positions.slice(f.length,total*4),settings);
    expected.set(oracle.forceF);expected.set(oracle.forceB,f.length);
    const fixture={name,uniform,positions,initial,frozen,expected,total,countF,countB,expectFailure:!!mutate};
    if(mutate){mutate(fixture);fixture.expected=frozen.slice();}
    cases.push(fixture);
  };
  add('asymmetric-reactions',F,B);
  add('closed-pair',[0,0,0,0],[Math.fround(.008),0,0,0]);
  add('fluid-only',F,[]);add('boundary-only',[],B);add('empty',[],[]);
  add('coincident',[0,0,0,0],[0,0,0,0]);
  add('outside-support',[0,0,0,0],[.1,0,0,0]);
  add('second-cubic-branch',[0,0,0,0],[.018,0,0,0]);
  add('compressed-vapor',new Array(48).fill(0),B);
  for(const key of ['gammaFV','gammaFB','gammaBV','gammaBF'])
    add(`${key}-only`,F,B,{gammaFV:0,gammaFB:0,gammaBV:0,gammaBF:0,[key]:options[key]});
  add('zero-energy',F,B,{gammaFV:0,gammaFB:0,gammaBV:0,gammaBF:0});
  const cloud=Array.from({length:64},(_,i)=>[.006*(i%4),.006*(Math.floor(i/4)%4),.006*Math.floor(i/16),0]).flat();
  add('cloud-with-wall',cloud,Array.from({length:16},(_,i)=>[.006*(i%4),-.006,.006*Math.floor(i/4),0]).flat());
  add('reserved-rejection',F,B,{},f=>{f.uniform[15]=1;});
  add('visit-budget-rollback',F,B,{},f=>{f.uniform[2]=f.total-1;});
  add('nonfinite-particle-rollback',F,B,{},f=>{f.positions[4]=NaN;});
  add('negative-gamma-rollback',F,B,{},f=>{new Float32Array(f.uniform.buffer)[10]=-1;});
  add('derived-overflow-rollback',F,B,{},f=>{new Float32Array(f.uniform.buffer)[4]=1e-12;});
  add('epsilon-underflow-rollback',F,B,{},f=>{new Float32Array(f.uniform.buffer)[5]=1e-30;});
  add('area-volume-small-scale',[0,0,0,0],[1e-8,0,0,0],{spacing:1e-8});
  add('amplified-area-small-scale',[0,0,0,0],[5e-10,0,0,0],
    {spacing:5e-10,gammaFV:1e5,gammaFB:0,gammaBV:0,gammaBF:0});
  add('mixed-weight-ftz',new Array(64*4).fill(0),
    Array.from({length:64},()=>[3e-8,0,0,0]).flat(),
    {spacing:3e-8,gammaFV:0,gammaFB:.1,gammaBV:0,gammaBF:.1});
  add('distance-underflow-rollback',[0,0,0,0],[1e-23,0,0,0],
    {gammaFV:1e30,gammaFB:0,gammaBV:0,gammaBF:0},()=>{});
  add('force-overflow-rollback',[0,0,0,0,.008,0,0,0],[],
    {gammaFV:3e38,gammaFB:0,gammaBV:0,gammaBF:0},()=>{});
  return cases;
}

export function validateBoundaryEnergyResult(fixture, actual, status) {
  const {name,expected,total,positions,expectFailure}=fixture;
  if(!(actual instanceof Float32Array)||actual.length!==expected.length||!actual.every(Number.isFinite))
    throw Error(`${name}: invalid output`);
  if(expectFailure){
    if(status[0]!==1)throw Error(`${name}: missing failure`);
    if(name==='force-overflow-rollback'&&status[1]!==total)throw Error(`${name}: density did not finish`);
    if(!actual.every((v,i)=>Object.is(v,expected[i])))throw Error(`${name}: partial rollback`);
    return;
  }
  if(JSON.stringify([...status])!==JSON.stringify([0,total,total*total,total]))throw Error(`${name}: incomplete stages`);
  let forceScale=0;
  for(let i=0;i<total*4;i++)forceScale=Math.max(forceScale,Math.abs(expected[i]));
  for(let i=0;i<actual.length;i++){
    if(i>=total*4||i%4===3){if(actual[i]!==expected[i])throw Error(`${name}: tail/padding changed`);}
    else if(Math.abs(actual[i]-expected[i])>1e-20+forceScale*1e-5+Math.abs(expected[i])*5e-4)
      throw Error(`${name}: force mismatch at ${i}`);
  }
  const net=[0,0,0],torque=[0,0,0];let sumForce=0,sumTorque=0;
  for(let i=0;i<total;i++){
    const [x,y,z]=positions.subarray(i*4,i*4+3),[fx,fy,fz]=actual.subarray(i*4,i*4+3);
    const t=[y*fz-z*fy,z*fx-x*fz,x*fy-y*fx];
    for(let k=0;k<3;k++){net[k]+=actual[i*4+k];torque[k]+=t[k];}
    sumForce+=Math.hypot(fx,fy,fz);sumTorque+=Math.hypot(...t);
  }
  if(net.some(v=>Math.abs(v)>1e-10+sumForce*3e-5)||torque.some(v=>Math.abs(v)>1e-12+sumTorque*3e-5))
    throw Error(`${name}: reaction momentum/torque drift`);
}
