import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

export const ATMOSPHERE_COUNTER_NAMES = Object.freeze([
  'bodyQueries', 'reliefSamples', 'terrainLocalQueries', 'terrainTriangles',
  'densitySamples', 'sunOpticalDepthQueries', 'reliefRoots', 'terrainHeightSamples',
]);
const FUNCTIONS = ['intersectGravityBodyDistanceHit', 'globalReliefTraceSample',
  'intersectTerrainPatchLocalAt', 'terrainIntersectTriangle', 'atmosphereDensity',
  'opticalDepthToSun', 'intersectGlobalReliefDistance', 'terrainHeightSampleAt'];

/** Work counts only: instrumented execution time is not algorithm cost. */
export async function buildAtmosphereWorkloadCounters(replay) {
  if (typeof replay?.code !== 'string' || replay.entryPoint !== 'atmosphereWorkloadReplayMain'
    || replay.variant !== 'canonical' || !Number.isSafeInteger(replay.count) || replay.count < 1 || replay.code.includes('atmosphereDiagnostic'))
    throw Error('Uninstrumented canonical atmosphere replay required');
  replay = { ...replay };
  const context = { window: {} }; vm.createContext(context);
  vm.runInContext(await readFile(new URL('../../shaders/webgpu/wgsl-module-selector.js', import.meta.url), 'utf8'), context);
  const selector = context.window.EngineWgslModuleSelector;
  let code = replay.code;
  for (const [index, name] of FUNCTIONS.entries()) {
    const range = selector.functionRange(code, name), open = range.text.indexOf('{');
    if (open < 0) throw Error('Counter function body missing: ' + name);
    const text = range.text.slice(0, open + 1)
      + `\n atmosphereDiagnosticCounts[atmosphereDiagnosticPhase*8u+${index}u]+=1u;`
      + range.text.slice(open + 1);
    code = code.slice(0, range.start) + text + code.slice(range.end);
  }
  const range = selector.functionRange(code, replay.entryPoint);
  let entry = range.text;
  const replace = (before, after) => {
    if (entry.split(before).length !== 2) throw Error('Atmosphere counter entry drift');
    entry = entry.replace(before, after);
  };
  replace(' let rd=atmosphereWorkloadReplayDirections[id.x].xyz;',
    ' atmosphereDiagnosticCounts=array<u32,16>();\n atmosphereDiagnosticPhase=0u;\n let rd=atmosphereWorkloadReplayDirections[id.x].xyz;');
  replace(' let atmosphere=integrateAtmosphereSegment(rd,bodyHit,false);',
    ' atmosphereDiagnosticPhase=1u;\n let atmosphere=integrateAtmosphereSegment(rd,bodyHit,false);');
  replace('atmosphereWorkloadReplayOutput[id.x*2u]=atmosphere;', 'atmosphereWorkloadReplayOutput[id.x*6u]=atmosphere;');
  replace('atmosphereWorkloadReplayOutput[id.x*2u+1u]=vec4f(bodyHit,1.0,0.0,1234.0);',
    `for(var c=0u;c<4u;c++){
  let b=c*4u;
  atmosphereWorkloadReplayOutput[id.x*6u+2u+c]=vec4f(
   f32(atmosphereDiagnosticCounts[b]),f32(atmosphereDiagnosticCounts[b+1u]),
   f32(atmosphereDiagnosticCounts[b+2u]),f32(atmosphereDiagnosticCounts[b+3u]));
 }
 atmosphereWorkloadReplayOutput[id.x*6u+1u]=vec4f(bodyHit,1.0,0.0,1234.0);`);
  code = code.slice(0, range.start) + entry + code.slice(range.end);
  code = 'var<private> atmosphereDiagnosticCounts:array<u32,16>;\nvar<private> atmosphereDiagnosticPhase:u32;\n' + code;
  return { ...replay, code, outputBytes: replay.count * 96,
    completion: { ...replay.completion, strideWords: 24 }, counterNames: ATMOSPHERE_COUNTER_NAMES,
    scope: 'Diagnostic counts split camera/body and atmosphere-integral phases. Instrumented time is not GPU cost; compare radiance/body outputs to uninstrumented replay before interpreting counts.' };
}
