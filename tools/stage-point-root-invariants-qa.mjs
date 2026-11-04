import {readFile,writeFile,mkdir} from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {buildSecondaryDomainFixture} from './stage-fine-parent-secondary-qa.mjs';
import {loadRayTransport} from '../tests/helpers/ray-transport.mjs';
import {applyPointRootInvariants} from './point-root-invariants-source.mjs';

const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
export async function buildPointRootInvariantsFixture(input) {
  const original=await buildSecondaryDomainFixture(input);
  const l=await loadRayTransport('specular'),range=l.window.EngineWgslModuleSelector.functionRange;
  const control=original.files['canonical-timing.wgsl'];
  const candidate=applyPointRootInvariants(control,range).replace('vec4u(id.x,837891u,0u,0u)',
    'vec4u(id.x,837891u,1u,0u)');
  if(!candidate.includes('vec4u(id.x,837891u,1u,0u)'))throw Error('Candidate identity rewrite drift');
  const files={'uniforms.bin':original.files['uniforms.bin'],'rays.bin':original.files['rays.bin'],
    'relief.bin':original.files['canonical.bin']};
  for(const [name,source] of [['control',control],['candidate',candidate]]) {
    files[name+'-timing.wgsl']=source;
    const r=range(source,'globalReliefTraceSample'),open=r.start+r.text.indexOf('{')+1;
    let numeric='var<private> secondaryQueries:u32;\nvar<private> secondaryDomainPaths:u32;\n'
      +source.slice(0,open)+'\nsecondaryQueries++;'+source.slice(open);
    numeric=numeric.replace('let ray=secondaryRays[id.x];',
      'secondaryQueries=0u;secondaryDomainPaths=0u;\n let ray=secondaryRays[id.x];');
    if(name==='candidate')numeric=numeric.replace('if ((*pointRootInvariant).y == 0.0) {',
      'if ((*pointRootInvariant).y == 0.0) { secondaryDomainPaths++;');
    const arm=name==='control'?0:1;
    numeric=numeric.replace(`vec4u(id.x,837891u,${arm}u,0u)`,
      `vec4u(id.x,837891u,${arm}u,secondaryQueries | (secondaryDomainPaths << 16u))`);
    files[name+'-numeric.wgsl']=numeric;
  }
  return {files,fixture:{schema:1,count:5052,strideWords:8,marker:837891,entryPoint:'secondaryMain',
    scope:'Captured actual frame75 secondary roots; lazy per-root scalars, no whole transport/FPS',
    gate:{allGeometryWordsExact:true,everyTimedDispatchChecked:true,minBatchMs:2,maxCostRatio:.95},
    capturePins:original.fixture.capturePins,changedCanonicalWords:original.fixture.changedCanonicalWords,
    files:Object.fromEntries(Object.entries(files).map(([name,bytes])=>[name,sha(bytes)]))}};
}
export async function stagePointRootInvariants(input,destination) {
  if(![input,destination].every(p=>p&&path.isAbsolute(p))||path.basename(path.dirname(destination))!=='tests'
    ||!/^point-root-invariants-qa-[a-z0-9-]+$/.test(path.basename(destination)))throw Error('Absolute capture and NEW tests/point-root-invariants-qa-* directory required');
  const b=await buildPointRootInvariantsFixture(input);
  const html=await readFile(new URL('../tests/point-root-invariants-gpu.html',import.meta.url));
  await mkdir(destination);
  for(const[name,bytes]of Object.entries(b.files))await writeFile(path.join(destination,name),bytes,{flag:'wx'});
  await writeFile(path.join(destination,'fixture.json'),JSON.stringify(b.fixture),{flag:'wx'});
  await writeFile(path.join(destination,'index.html'),html,{flag:'wx'});
  return b.fixture;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)
  console.log(JSON.stringify(await stagePointRootInvariants(...process.argv.slice(2))));
