import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { buildGlassFluidSequence } from './glass-fluid-sequence.mjs';
import { packSurfaceEnergyParameters, surfaceEnergyReference } from '../../engine/water/surface-energy-reference.mjs';

export function makeCohesionFixtures() {
  const base = buildGlassFluidSequence({frames:1}).cases[0];
  const options = {spacing:.008,mass:base.density.mass,sigma:.0728};
  const make = (name,points,patch={}, {dtOverride, initialVelocity=[0,0,0]}={}) => {
    const settings={...options,...patch}, count=points.length;
    const positions=new Float32Array(points.flatMap(p => [...p,1])), velocities=new Float32Array(count*4);
    const parameters=[...base.parameters];parameters[0]=parameters[1]=parameters[2]=0;
    if (dtOverride !== undefined) parameters[3]=Math.fround(dtOverride);
    for (let i=0;i<count;i++) velocities.set(initialVelocity,i*4);
    parameters[15]=parameters[23]=0;parameters[11]=0;
    const force=surfaceEnergyReference(positions,settings), dt=parameters[3];
    const expected=[...positions,...velocities];
    for (let i=0;i<count;i++) for (let k=0;k<3;k++) {
      const velocity=velocities[i*4+k]+force.acceleration[i*4+k]*dt;
      const position=Math.fround(positions[i*4+k]+velocity*dt);
      expected[i*4+k]=position;
      expected[count*4+i*4+k]=dt===0 ? velocities[i*4+k] : Math.fround((position-positions[i*4+k])/dt);
    }
    return {...structuredClone(base),name,observeOnly:false,positions:[...positions],velocities:[...velocities],
      parameters,limits:[count,8192,0,0],expected,
      surfaceEnergyWords:[...packSurfaceEnergyParameters(count,settings)]};
  };
  // Outside the vessel and above the floor: pressure remains zero for this sparse cluster.
  const pair=[[.2,.05,0],[.208,.05,0]];
  const cases=[make('cohesion-pair',pair),make('cohesion-disabled',pair,{sigma:0}),
    make('cohesion-asymmetric',[[.2,.05,0],[.207,.05,0],[.2,.060,.004]]),
    make('cohesion-moving-input',pair,{}, {initialVelocity:[.01,-.02,.03]}),
    make('cohesion-paused',pair,{}, {dtOverride:0,initialVelocity:[.01,-.02,.03]})];
  const failure=structuredClone(cases[0]);failure.name='cohesion-budget-rollback';failure.surfaceEnergyWords[1]=1;
  failure.expectFailure=true;failure.expected=[...failure.positions,...failure.velocities];cases.push(failure);
  const late=structuredClone(cases[3]);late.name='cohesion-late-density-rollback';
  late.failDensityIteration=1;late.expectFailure=true;late.expected=[...late.positions,...late.velocities];cases.push(late);
  return cases;
}

export function validateCohesionResults(fixtures,results) {
  if (fixtures.length!==results.length) throw new Error('cohesion result count');
  let maxPositionError=0,maxVelocityError=0;
  fixtures.forEach((f,i) => {
    const r=results[i],n=f.positions.length/4;
    if (r.name!==f.name || r.actual.length!==n*8 || !r.actual.every(Number.isFinite)
      || !Array.isArray(r.status) || r.status.length!==4 || !r.status.every(v => Number.isInteger(v)&&v>=0&&v<=0xffffffff)
      || !Array.isArray(r.surfaceStatus) || r.surfaceStatus.length!==4 || !r.surfaceStatus.every(v => Number.isInteger(v)&&v>=0&&v<=0xffffffff)
      || !Array.isArray(r.vesselActual) || r.vesselActual.length!==12 || !r.vesselActual.every(Number.isFinite))
      throw new Error(`${f.name}: layout`);
    if (f.expectFailure) {
      const surfaceFailed=f.failDensityIteration===undefined;
      if (!r.status[0] || Boolean(r.surfaceStatus?.[0])!==surfaceFailed || r.actual.some((v,k) => !Object.is(v,f.expected[k]))
        || r.vesselActual.some((v,k) => !Object.is(v,f.vesselState[k]))) throw new Error(`${f.name}: full rollback`);
      if (!surfaceFailed && r.surfaceStatus.some((v,k) => v!==[0,n,n*n,n][k])) throw new Error(`${f.name}: energy before late failure`);
      return;
    }
    if (r.status[0]!==0 || r.surfaceStatus?.length!==4 || r.surfaceStatus.some((v,k) => v!==[0,n,n*n,n][k]))
      throw new Error(`${f.name}: execution`);
    r.actual.forEach((v,k) => {
      const error=Math.abs(v-f.expected[k]),position=k<n*4;
      if (error>(position ? 2e-8 : 1e-7)) throw new Error(`${f.name}: ${position?'position':'velocity'} mismatch ${k}`);
      if (position) maxPositionError=Math.max(maxPositionError,error);else maxVelocityError=Math.max(maxVelocityError,error);
    });
  });
  return {cases:fixtures.length,maxPositionError,maxVelocityError};
}

if (import.meta.url===pathToFileURL(process.argv[1]??'').href) {
  if (process.argv[3]) console.log(JSON.stringify(validateCohesionResults(JSON.parse(fs.readFileSync(process.argv[2])),JSON.parse(fs.readFileSync(process.argv[3])))));
  else fs.writeFileSync(process.argv[2],JSON.stringify(makeCohesionFixtures()));
}
