import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { extractSpecularTileRays } from './transport-workload-binary.mjs';

/** Replay only the production distance field query, not full scene transport. */
export async function buildActualReliefReplay(capture) {
  const { metadata, sections } = capture;
  const { rays, pixelIds, counts } = extractSpecularTileRays({ scratch: sections.scratch,
    tile: sections.tile, manifest: metadata.manifest });
  if (!rays.length) throw Error('Captured tile contains no eligible reflected rays');
  const source = new TextDecoder('utf-8', { fatal: true }).decode(sections.expand);
  const context = { window: {} }; vm.createContext(context);
  vm.runInContext(await readFile(new URL('../../shaders/webgpu/wgsl-module-selector.js', import.meta.url), 'utf8'), context);
  const selector = context.window.EngineWgslModuleSelector;
  const sample = selector.functionRange(source, 'globalReliefTraceSample');
  const instrumented = source.slice(0, sample.start) + sample.text.replace('{', '{ capturedReliefQueries++;') + source.slice(sample.end);
  if (source.includes('capturedRelief') || /@group\(3\)/.test(source)) throw Error('Replay identifier/binding collision');
  const entry = `
var<private> capturedReliefQueries:u32=0u;
struct CapturedReliefRay { origin:vec4f,direction:vec4f }
@group(3) @binding(0) var<storage,read> capturedReliefRays:array<CapturedReliefRay>;
@group(3) @binding(1) var<storage,read_write> capturedReliefResults:array<vec4f>;
@compute @workgroup_size(32) fn capturedReliefMain(@builtin(global_invocation_id) id:vec3u) {
 if(id.x>=arrayLength(&capturedReliefRays)){return;}
 let ray=capturedReliefRays[id.x];
 let distance=intersectGlobalReliefDistance(ray.origin.xyz,ray.direction.xyz,0.01,1.0e12);
 capturedReliefResults[id.x]=vec4f(distance,f32(capturedReliefQueries),0.0,1234.0);
}`;
  const replay = selector.selectStageModuleSource(instrumented + entry, 'capturedReliefMain');
  if (!replay.includes('@group(0) @binding(18)') || !replay.includes('var<uniform> u: FrameUniforms')) throw Error('Captured relief/uniform ABI drift');
  return { source: replay, entryPoint: 'capturedReliefMain', rays, pixelIds, counts,
    uniforms: sections.uniforms.slice(), relief: sections.relief.slice(),
    scope: 'Actual captured reflected rays and field/uniform bytes; production distance query bounds; excludes normals, nearest-object masking and other scene/transport work' };
}
