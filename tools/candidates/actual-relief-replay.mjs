import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { extractSpecularTileRays } from './transport-workload-binary.mjs';
import { instrumentActualReliefTrace } from './actual-relief-trace.mjs';

/** Replay only the production distance field query, not full scene transport. */
export async function buildActualReliefReplay(capture, { traceIndices, diagnosticStepLimit, sourceTransform,
  directionMode = 'captured' } = {}) {
  if (!['captured', 'sun-at-captured-origins'].includes(directionMode)) throw Error('Unknown replay direction mode');
  if (directionMode !== 'captured' && (traceIndices !== undefined || diagnosticStepLimit !== undefined))
    throw Error('Counterfactual direction excludes actual-ray trace/budget instrumentation');
  const { metadata, sections } = capture;
  let { rays, pixelIds, counts } = extractSpecularTileRays({ scratch: sections.scratch,
    tile: sections.tile, manifest: metadata.manifest });
  if (!rays.length) throw Error('Captured tile contains no eligible reflected rays');
  if (diagnosticStepLimit !== undefined && (!traceIndices || !Number.isSafeInteger(diagnosticStepLimit)
    || diagnosticStepLimit < 1025 || diagnosticStepLimit > 16384)) throw Error('Selected-ray diagnostic budget');
  if (traceIndices !== undefined) {
    if (!Array.isArray(traceIndices) || !traceIndices.length || traceIndices.length > 8
      || new Set(traceIndices).size !== traceIndices.length
      || Array.from({ length: traceIndices.length }, (_, i) => i).some(i => !Object.hasOwn(traceIndices, i))
      || traceIndices.some(i => !Number.isSafeInteger(i) || i < 0 || i >= rays.length / 8)) throw Error('Trace selection budget');
    traceIndices = traceIndices.slice();
    const selectedRays = new Float32Array(traceIndices.length * 8), selectedPixels = new Uint32Array(traceIndices.length * 2);
    traceIndices.forEach((index, i) => { selectedRays.set(rays.subarray(index * 8, index * 8 + 8), i * 8);
      selectedPixels.set(pixelIds.subarray(index * 2, index * 2 + 2), i * 2); });
    rays = selectedRays; pixelIds = selectedPixels;
  }
  let source = new TextDecoder('utf-8', { fatal: true }).decode(sections.expand);
  const context = { window: {} }; vm.createContext(context);
  vm.runInContext(await readFile(new URL('../../shaders/webgpu/wgsl-module-selector.js', import.meta.url), 'utf8'), context);
  const selector = context.window.EngineWgslModuleSelector;
  if (sourceTransform !== undefined) {
    if (typeof sourceTransform !== 'function') throw Error('Replay source transform function required');
    const original = source;
    source = sourceTransform(original, selector.functionRange);
    if (typeof source !== 'string' || source.length > 2 * 1024 * 1024 || source === original) throw Error('Changed bounded replay source required');
    for (const name of ['globalReliefField', 'intersectGlobalReliefDistance']) {
      if (selector.functionRange(source, name).text !== selector.functionRange(original, name).text)
        throw Error('Candidate changed field or canonical solver: ' + name);
    }
  }
  const sample = selector.functionRange(source, 'globalReliefTraceSample');
  let instrumented = source.slice(0, sample.start) + sample.text.replace('{', '{ capturedReliefQueries++;') + source.slice(sample.end);
  if (source.includes('capturedRelief') || /@group\(3\)/.test(source)) throw Error('Replay identifier/binding collision');
  if (diagnosticStepLimit !== undefined) {
    const anchor = 'select(GLOBAL_RELIEF_MAX_STEPS, 1024, globalRelief[0] >= 3.0)';
    if (instrumented.split(anchor).length !== 2) throw Error('Diagnostic step budget anchor drift');
    instrumented = instrumented.replace(anchor, `select(GLOBAL_RELIEF_MAX_STEPS, ${diagnosticStepLimit}, globalRelief[0] >= 3.0)`);
  }
  const trace = traceIndices === undefined ? null : instrumentActualReliefTrace(instrumented, selector.functionRange);
  if (trace) instrumented = trace.source + trace.helpers;
  const entry = `
var<private> capturedReliefQueries:u32=0u;
struct CapturedReliefRay { origin:vec4f,direction:vec4f }
@group(3) @binding(0) var<storage,read> capturedReliefRays:array<CapturedReliefRay>;
@group(3) @binding(1) var<storage,read_write> capturedReliefResults:array<vec4f>;
@compute @workgroup_size(32) fn capturedReliefMain(@builtin(global_invocation_id) id:vec3u) {
 if(id.x>=arrayLength(&capturedReliefRays)){return;}
 let ray=capturedReliefRays[id.x];
 ${trace?.before || ''}
 ${directionMode === 'captured' ? '' : `// Counterfactual diagnostic: captured origins, NOT captured transport directions.
 let sun = u.sunDirIntensity.xyz;
 if (!(all(abs(sun) < vec3f(1e10)) && dot(sun,sun) > 1e-20)) {
   capturedReliefResults[id.x]=vec4f(-1.0,-1.0,0.0,-1234.0); return;
 }
 let queryDirection = normalize(sun);`}
 let distance=intersectGlobalReliefDistance(ray.origin.xyz,${directionMode === 'captured' ? 'ray.direction.xyz' : 'queryDirection'},0.01,1.0e12);
 ${trace?.after || ''}
 capturedReliefResults[id.x]=vec4f(distance,f32(capturedReliefQueries),0.0,1234.0);
}`;
  const replay = selector.selectStageModuleSource(instrumented + entry, 'capturedReliefMain');
  if (!replay.includes('@group(0) @binding(18)') || !replay.includes('var<uniform> u: FrameUniforms')) throw Error('Captured relief/uniform ABI drift');
  return { source: replay, entryPoint: 'capturedReliefMain', rays, pixelIds, counts, directionMode,
    dispatchMapping: { mode: 'compacted-active-rays', workgroupSize: [32, 1, 1],
      limitation: 'Original pixel IDs/inputs retained; not the original 8x8 Expand lane layout or full scene transport' },
    ...(diagnosticStepLimit !== undefined ? { diagnosticStepLimit } : {}),
    ...(trace ? { trace: { indices: traceIndices.slice(), rowsPerRay: trace.rowsPerRay, layout: trace.layout } } : {}),
    uniforms: sections.uniforms.slice(), relief: sections.relief.slice(),
    scope: directionMode === 'captured'
      ? 'Actual captured reflected rays and field/uniform bytes; production distance query bounds; excludes normals, nearest-object masking and other scene/transport work'
      : 'COUNTERFACTUAL Sun-direction queries at captured reflected-ray origins; authentic field/uniform bytes, not actual solar or volume transport queries, full scene time or FPS' };
}
