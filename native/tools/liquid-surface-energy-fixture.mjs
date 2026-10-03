import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { packSurfaceEnergyParameters, surfaceEnergyReference } from '../../engine/water/surface-energy-reference.mjs';
import { createGlassLiquidScene } from '../../engine/game/glass-liquid-scene.mjs';
import { validateSurfaceTensionResults } from './liquid-surface-tension-fixture.mjs';

export function makeSurfaceEnergyFixtures() {
  const base = {spacing:.008,mass:.000512,sigma:.0728};
  const make = (name,points,patch={}) => {
    const positions = new Float32Array(points.flatMap(p => [...p,1])), settings = {...base,...patch};
    const reference = surfaceEnergyReference(positions,settings);
    const frozen = Array.from({length:Math.max(4,positions.length)},(_,i) => Math.fround(.125+i%17));
    const initialPublished = frozen.map(v => -v-3), expected = [...initialPublished];
    expected.splice(0,positions.length,...reference.acceleration);
    return {name,positions:[...positions],uniformWords:[...packSurfaceEnergyParameters(positions.length/4,settings)],
      mass:Math.fround(settings.mass),frozen,initialPublished,expected,expectFailure:false,
      forceSuppressed:Array.from({length:positions.length/4},(_,i) => reference.acceleration.slice(i*4,i*4+3).every(v => v===0))};
  };
  const pair = [[-.004,0,0],[.004,0,0]];
  const cases = [make('energy-isolated',[[0,0,0]]),make('energy-pair',pair),
    make('energy-asymmetric',[[0,0,0],[.007,0,0],[0,.010,.004]]),
    make('energy-disabled',pair,{sigma:0}),make('energy-empty',[]),
    make('energy-separated',[[0,0,0],[1,0,0]]),make('energy-coincident',[[0,0,0],[0,0,0]]),
    make('energy-compressed',Array.from({length:32},(_,i) => [(i-16)*1e-5,0,0])),
    make('energy-inner-kernel-branch',[[0,0,0],[.003,0,0]]),
    make('energy-outer-kernel-branch',[[0,0,0],[.017,0,0]]),
    make('energy-kernel-midpoint',[[0,0,0],[.012,0,0]])];
  const scene = createGlassLiquidScene();
  cases.push(make('energy-authored-483',Array.from({length:scene.count},(_,i) => [...scene.positions.slice(i*4,i*4+3)]),
    {mass:scene.density.mass}));
  const fail = (name,mutate) => {
    const f = structuredClone(cases[1]);f.name=name;mutate(f);f.expectFailure=true;f.expected=[...f.frozen];return f;
  };
  cases.push(fail('energy-budget-rollback',f => {f.uniformWords[1]=1;}),
    fail('energy-negative-sigma',f => {f.uniformWords[6]=0xbf800000;}),
    fail('energy-zero-epsilon',f => {f.uniformWords[7]=0;}),
    fail('energy-overflow-epsilon',f => {f.uniformWords[7]=0x7f7fffff;}),
    fail('energy-underflow-epsilon',f => {f.uniformWords[7]=1;}),
    fail('energy-reserved',f => {f.uniformWords[8]=1;}),
    fail('energy-short-particles',f => {f.uniformWords[0]=3;}),
    fail('energy-nonlocal',f => {f.positions[0]=10000;}),
    fail('energy-full-tail-rollback',f => {
      f.uniformWords[6]=0xbf800000;f.frozen.push(...Array(512).fill(.75));f.initialPublished.push(...Array(512).fill(-7));
    }));
  const tail = make('energy-success-tail',pair);
  tail.frozen.push(...Array(16).fill(.25));tail.initialPublished.push(...Array(16).fill(-8));tail.expected.push(...Array(16).fill(-8));
  cases.push(tail);
  return cases;
}

export function validateSurfaceEnergyResults(fixtures,results) {
  const comparison = validateSurfaceTensionResults(fixtures,results);
  let maxRelativeForceResidual=0,maxRelativeTorqueResidual=0;
  fixtures.forEach((f,index) => {
    if (f.expectFailure) return;
    const net=[0,0,0],torque=[0,0,0];let forceScale=0,torqueScale=0;
    for (let i=0;i<f.uniformWords[0];i++) {
      const [x,y,z]=f.positions.slice(i*4,i*4+3);
      const [fx,fy,fz]=results[index].actual.slice(i*4,i*4+3).map(v => v*f.mass);
      net[0]+=fx;net[1]+=fy;net[2]+=fz;
      torque[0]+=y*fz-z*fy;torque[1]+=z*fx-x*fz;torque[2]+=x*fy-y*fx;
      const size=Math.hypot(fx,fy,fz);forceScale+=size;torqueScale+=size*Math.hypot(x,y,z);
    }
    const residual=Math.hypot(...net),turn=Math.hypot(...torque);
    if (residual>1e-12+forceScale*1e-5 || turn>1e-14+torqueScale*1e-5)
      throw new Error(`${f.name}: momentum or torque drift`);
    maxRelativeForceResidual=Math.max(maxRelativeForceResidual,forceScale ? residual/forceScale : 0);
    maxRelativeTorqueResidual=Math.max(maxRelativeTorqueResidual,torqueScale ? turn/torqueScale : 0);
  });
  return {...comparison,maxRelativeForceResidual,maxRelativeTorqueResidual};
}

if (import.meta.url===pathToFileURL(process.argv[1]??'').href) {
  if (process.argv[3]) console.log(JSON.stringify(validateSurfaceEnergyResults(JSON.parse(fs.readFileSync(process.argv[2])),JSON.parse(fs.readFileSync(process.argv[3])))));
  else fs.writeFileSync(process.argv[2],JSON.stringify(makeSurfaceEnergyFixtures()));
}
