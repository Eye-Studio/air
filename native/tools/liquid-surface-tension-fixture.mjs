import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { packSurfaceTensionParameters, surfaceTensionReference } from '../../engine/water/surface-tension-reference.mjs';
import { createGlassLiquidScene } from '../../engine/game/glass-liquid-scene.mjs';

export function makeSurfaceTensionFixtures() {
  const base = { h:.016,mass:.000512,sigma:.0728,normalThreshold:.001 };
  const make = (name, points, options = {}) => {
    const positions = new Float32Array(points.flatMap(p => [...p,1])), settings = {...base,...options};
    const count = positions.length/4, words = packSurfaceTensionParameters(count,settings);
    const frozen = Array.from({length: Math.max(4,positions.length)},(_,i) => Math.fround(.125+i%17));
    const initialPublished = frozen.map(n => -n-3), expected = [...initialPublished];
    const reference=surfaceTensionReference(positions,settings);
    expected.splice(0,positions.length,...reference.acceleration);
    const forceSuppressed=Array.from({length:count},(_,i) => settings.sigma===0
      || Math.hypot(...reference.gradient.slice(i*3,i*3+3))<=Math.fround(settings.normalThreshold));
    return { name,positions:Array.from(positions),uniformWords:Array.from(words),frozen,initialPublished,expected,forceSuppressed,expectFailure:false };
  };
  const pair = [[-.004,0,0],[.004,0,0]];
  const cases = [make('tension-isolated',[[0,0,0]]),make('tension-pair-attraction',pair),
    make('tension-asymmetric-cluster',[[0,0,0],[.007,0,0],[0,.010,0]]),
    make('tension-disabled',pair,{sigma:0}),make('tension-threshold-zero-force',pair,{normalThreshold:100000}),
    make('tension-separated',[[0,0,0],[1,0,0]]),make('tension-empty',[]),
    make('tension-symmetric-cube',Array.from({length:8},(_,i) => [0,1,2].map(k => (i & (1<<k)) ? .004 : -.004)))];
  const scene=createGlassLiquidScene();
  cases.push(make('tension-authored-glass-483',Array.from({length:scene.count},(_,i) => Array.from(scene.positions.slice(i*4,i*4+3))),
    {h:scene.density.h,mass:scene.density.mass}));
  const fail = (name,mutate) => {
    const f = structuredClone(cases[1]); f.name=name;mutate(f);f.expectFailure=true;f.expected=[...f.frozen];return f;
  };
  cases.push(fail('tension-budget-rollback',f => {f.uniformWords[1]=1;}),
    fail('tension-negative-sigma-rollback',f => {f.uniformWords[6]=0xbf800000;}),
    fail('tension-reserved-rollback',f => {f.uniformWords[2]=1;}),
    fail('tension-short-particles-rollback',f => {f.uniformWords[0]=3;}),
    fail('tension-nonlocal-rollback',f => {f.positions[0]=10000;}),
    fail('tension-full-tail-rollback',f => {
      f.uniformWords[6]=0xbf800000;
      f.frozen.push(...Array(512).fill(.75));f.initialPublished.push(...Array(512).fill(-7));
    }));
  return cases;
}

export function validateSurfaceTensionResults(fixtures,results) {
  if (results.length!==fixtures.length) throw new Error('tension result count');
  let maxAccelerationError=0;
  fixtures.forEach((f,i) => {
    const r=results[i],count=f.uniformWords[0];
    const fail=reason => {throw new Error(`${f.name}: ${reason}`);};
    if (r.name!==f.name || r.actual.length!==f.expected.length || !r.actual.every(Number.isFinite)
      || r.status.length!==4 || !r.status.every(n => Number.isInteger(n)&&n>=0&&n<=0xffffffff)) fail('layout');
    if (Boolean(r.status[0])!==f.expectFailure) fail('acceptance flag');
    if (f.expectFailure) {
      if (r.actual.some((v,k) => !Object.is(v,f.frozen[k]))) fail('partial rollback');
      return;
    }
    if (r.status[1]!==count || r.status[3]!==count || r.status[2]!==count*count
      || r.status[2]>count*f.uniformWords[1]) fail('execution counters');
    for (let k=0;k<r.actual.length;k++) {
      if (k>=count*4 && !Object.is(r.actual[k],f.initialPublished[k])) fail('inactive tail modified');
      if (k<count*4 && (k%4===3 || f.forceSuppressed[Math.floor(k/4)]) && r.actual[k]!==0) fail('nonzero suppressed component');
      const error=Math.abs(r.actual[k]-f.expected[k]);
      if (error > 1e-5+Math.abs(f.expected[k])*3e-5) fail(`acceleration ${k}: ${error}`);
      maxAccelerationError=Math.max(maxAccelerationError,error);
    }
  });
  return {cases:fixtures.length,maxAccelerationError};
}

if (import.meta.url===pathToFileURL(process.argv[1]??'').href) {
  if (process.argv[3]) console.log(JSON.stringify(validateSurfaceTensionResults(JSON.parse(fs.readFileSync(process.argv[2])),JSON.parse(fs.readFileSync(process.argv[3])))));
  else fs.writeFileSync(process.argv[2],JSON.stringify(makeSurfaceTensionFixtures()));
}
