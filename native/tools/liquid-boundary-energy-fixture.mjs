import {readFileSync,writeFileSync} from 'node:fs';
import {createBoundaryEnergyFixtures,validateBoundaryEnergyResult} from '../../tests/boundary-energy-fixtures.mjs';
const [fixturePath,resultPath]=process.argv.slice(2);
if(!fixturePath)throw Error('liquid-boundary-energy-fixture.mjs <fixture.json> [results.json]');
const fixtures=createBoundaryEnergyFixtures();
// JSON cannot encode NaN: native executes the remaining finite parameter controls.
const finite=fixtures.filter(f=>f.positions.every(Number.isFinite));
if(!resultPath){
  writeFileSync(fixturePath,JSON.stringify(finite.map(f=>({name:f.name,positions:[...f.positions],
    uniformWords:[...f.uniform],frozen:[...f.frozen],initialPublished:[...f.initial]}))));
  console.log(JSON.stringify({cases:finite.length,uniformBytes:64,scope:'shared boundary force fixtures, not runtime coupling'}));
}else{
  const recorded=JSON.parse(readFileSync(fixturePath,'utf8'));
  const current=finite.map(f=>({name:f.name,positions:[...f.positions],uniformWords:[...f.uniform],
    frozen:[...f.frozen],initialPublished:[...f.initial]}));
  if(JSON.stringify(recorded)!==JSON.stringify(current))throw Error('native fixture inputs changed');
  const results=JSON.parse(readFileSync(resultPath,'utf8'));
  if(results.length!==finite.length)throw Error('missing native cases');
  let maxForceErrorN=0;
  for(let i=0;i<finite.length;i++){
    const f=finite[i],r=results[i];if(r.name!==f.name)throw Error('native case order mismatch');
    if(!Array.isArray(r.status)||r.status.length!==4||!r.status.every(v=>Number.isInteger(v)&&v>=0&&v<=0xffffffff))
      throw Error('invalid native status words');
    validateBoundaryEnergyResult(f,new Float32Array(r.actual),new Uint32Array(r.status));
    for(let k=0;k<r.actual.length;k++)maxForceErrorN=Math.max(maxForceErrorN,Math.abs(r.actual[k]-f.expected[k]));
  }
  console.log(JSON.stringify({cases:finite.length,maxForceErrorN,scope:'actual Vulkan boundary forces/rollback; not native gameplay'}));
}
