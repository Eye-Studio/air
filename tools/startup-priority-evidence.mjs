import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {loadRocketEvidence} from '../tests/helpers/rocket-evidence-cas.mjs';
import {readRocketSunElevationCapture} from './rocket-sun-elevation-evidence.mjs';
import {compilationPrioritySummary} from './compilation-priority-summary.mjs';
const baseline=loadRocketEvidence(new URL('../docs/evidence/terrain-first-sun-full-rhi-20261112/',import.meta.url),[]);
const old=name=>baseline.blob(baseline.archive.cases.rhi.files[name]);
const lf=bytes=>bytes.toString().replaceAll('\r\n','\n');
const sha=b=>createHash('sha256').update(b).digest('hex');
export async function verifyStartupPriority(read){
  const scene=await readRocketSunElevationCapture('',{budgeted:true,read});
  const timeline=JSON.parse(await read('probe/compilation-timeline.json'));
  const priority=compilationPrioritySummary(timeline.events);
  assert.equal(priority.allResolved,true);assert.equal(priority.mandatoryBeforeReflection,true);assert.deepEqual(priority.overlaps,[]);
  const candidate=await read('renderer-source/rhi/webgpu.js');
  const provenance=JSON.parse(await read('probe/source-provenance.json'));
  assert.equal(provenance.files.find(row=>row.relativePath==='rhi/webgpu.js')?.sha256,sha(candidate));
  let expected=lf(old('renderer-source/rhi/webgpu.js'));
  const before='    ensureReflectionPasses().catch(reportReflectionFailure);\n    const postPipelines';
  assert.equal(expected.split(before).length,2);expected=expected.replace(before,'    const postPipelines');
  const owner="    return {\n      backend: 'webgpu',";
  assert.equal(expected.split(owner).length,2);
  expected=expected.replace(owner,'    // Mandatory presentation and character setup must enter the compiler before\n    // background reflection jobs can compete for the same driver queue.\n    ensureReflectionPasses().catch(reportReflectionFailure);\n'+owner);
  assert.equal(lf(candidate),expected,'Only admitted startup scheduling source change allowed');
  let imagesCompared=0;
  for(const file of ['view-sweep.json','sun-sweep.json'])for(const state of JSON.parse(await read('probe/'+file)).states){
    const name='probe/'+state.image.name+'.rgba';assert.ok((await read(name)).equals(old(name)),'Startup image changed '+state.image.name);imagesCompared++;
  }
  assert.equal(imagesCompared,12);
  return {priority,scene,imagesCompared,allImagesExact:true,sourceOnlyPriorityChange:true,
    scope:'Real API ordering and frozen display-image equivalence; not first-visible latency, cold-cache speedup, browser FPS or platform parity'};
}
