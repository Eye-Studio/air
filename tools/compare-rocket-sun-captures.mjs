import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {readRocketSunElevationCapture} from './rocket-sun-elevation-evidence.mjs';

export async function compareRocketSunCaptures(referenceDirectory,candidateDirectory){
  const ref=resolve(referenceDirectory),cand=resolve(candidateDirectory);
  const [reference,candidate]=await Promise.all([readRocketSunElevationCapture(ref),readRocketSunElevationCapture(cand)]);
  const read=(root,name)=>readFile(resolve(root,'probe',name));
  assert.deepEqual(JSON.parse(await read(ref,'input-settings.json')),JSON.parse(await read(cand,'input-settings.json')),
    'Exact physical settings required');
  assert.ok((await read(ref,'global-relief.bin')).equals(await read(cand,'global-relief.bin')),'Exact same resident field');
  const states=[];
  for(const [index,a]of [...reference.baseline,...reference.states].entries()){
    const b=[...candidate.baseline,...candidate.states][index];
    assert.equal(a.name,b.name);assert.equal(a.elevation,b.elevation);
    const name=a.elevation===undefined?'view-'+a.name:'sun-'+a.elevation+'-'+a.name;
    const [before,after]=await Promise.all([read(ref,name+'.rgba'),read(cand,name+'.rgba')]);
    assert.equal(before.length,after.length);
    let changedPixels=0,maxDifference=0;
    for(let i=0;i<before.length;i+=4){
      let changed=false;
      for(let k=0;k<4;k++){const d=Math.abs(before[i+k]-after[i+k]);maxDifference=Math.max(maxDifference,d);changed||=d!==0;}
      if(changed)changedPixels++;
    }
    states.push({name,referenceMs:a.gpu.medianMs,candidateMs:b.gpu.medianMs,
      medianRatio:b.gpu.medianMs/a.gpu.medianMs,changedPixels,maxDifference});
  }
  return {states,imageAccepted:states.every(s=>s.changedPixels===0),
    medianAccepted:states.every(s=>s.medianRatio<=1.05),
    limits:'Exact final RGBA and sequential workload costs only. Not same-device ABBA stationarity, raw HDR, native or ordinary-browser acceptance.'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  assert.equal(process.argv.length,4);
  console.log(JSON.stringify(await compareRocketSunCaptures(...process.argv.slice(2)),null,2));
}
