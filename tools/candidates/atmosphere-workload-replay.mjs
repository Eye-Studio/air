import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { summarizeSolarLeafWorkload } from './solar-leaf-workload.mjs';
import { snapshotAtmosphereWorkload } from './atmosphere-workload.mjs';
import { applySolarSkyBodyDirectionalSource } from './solar-sky-body-directional.mjs';
import { applySolarSkyBodyContextSource, SKY_CAMERA_CONTEXT } from './solar-sky-body-context.mjs';

const PINS = { specularSolarLight: 0x06276d98, getSkyColorInternal: 0x8fd33308,
  atmosphereDensity: 0x15a95e0e, opticalDepthToSun: 0x12980a8b, integrateAtmosphereSegment: 0xc937d669 };
function own(object, key) {
  const descriptor = object && Object.getOwnPropertyDescriptor(object, key);
  if (!descriptor || !Object.hasOwn(descriptor, 'value')) throw TypeError('Own atmosphere replay property required: ' + key);
  return descriptor.value;
}

/** Complete resources for the canonical atmosphere integral at actual SKY leaf
 * directions. It is not the rest of Solar (surface shading, stars/glare/clouds),
 * a primary full-frame capture, or a frame/FPS measurement.
 */
export async function buildAtmosphereWorkloadReplay(packet, variant = 'canonical') {
  if (!['canonical', 'sky-directional', 'sky-context'].includes(variant)) throw Error('Unsupported atmosphere replay variant');
  if (own(packet, 'capturePoint') !== 'after-specularLighting'
    || own(packet, 'resourceScope') !== 'atmosphere-body') {
    throw Error('Captured atmosphere-body resources and generation required');
  }
  const { metadata: ownedMetadata, sections } = snapshotAtmosphereWorkload({ metadata: own(packet, 'metadata'), sections: own(packet, 'sections') });
  const summary = summarizeSolarLeafWorkload({ ...sections, manifest: ownedMetadata.manifest });
  const indices = summary.categories.flatMap((value, index) => value === 'sky' ? [index] : []);
  if (!indices.length) throw Error('No actual Solar sky callers');
  const member = (type, name) => ownedMetadata.manifest.layouts[type].members.find(m => m.name === name).offset;
  const directionOffset = member('SpecularCompactPixel', 'leaf') + member('SpecularContinuationLeaf', 'rd');
  const directions = new Uint8Array(indices.length * 16), pixels = new Uint32Array(indices.length * 2);
  indices.forEach((index, i) => {
    directions.set(sections.scratch.subarray(index * 384 + directionOffset, index * 384 + directionOffset + 12), i * 16);
    pixels.set(summary.pixelIds.subarray(index * 2, index * 2 + 2), i * 2);
  });
  const context = { window: {} }; vm.createContext(context);
  vm.runInContext(await readFile(new URL('../../shaders/webgpu/wgsl-module-selector.js', import.meta.url), 'utf8'), context);
  const selector = context.window.EngineWgslModuleSelector;
  const source = new TextDecoder('utf-8', { fatal: true }).decode(sections.solar);
  if (/atmosphereWorkloadReplay|@group\(3\)/.test(source)) throw Error('Atmosphere replay binding/name collision');
  for (const [name, expected] of Object.entries(PINS)) {
    const range = selector.functionRange(source, name);
    let hash = 2166136261;
    for (const ch of range.text) hash = Math.imul(hash ^ ch.charCodeAt(0), 16777619) >>> 0;
    if (hash !== expected) throw Error('Atmosphere caller/integrator policy drift: ' + name);
  }
  const frames = [...selector.maskStageComments(source).matchAll(/\bstruct\s+FrameUniforms\s*\{([^{}]*)\}/g)];
  if (frames.length !== 1) throw Error('Atmosphere replay uniform layout');
  const fields = frames[0][1].split(',').map(s => s.trim()).filter(Boolean)
    .map(s => /^([A-Za-z_]\w*)\s*:\s*vec4f$/.exec(s));
  const flagField = fields.findIndex(field => field?.[1] === 'atmosphereParams');
  if (fields.some(field => !field) || flagField < 0 || sections.uniforms.length < fields.length * 16) throw Error('Atmosphere replay uniform layout');
  const flag = new DataView(sections.uniforms.buffer, sections.uniforms.byteOffset, sections.uniforms.byteLength)
    .getFloat32(flagField * 16 + 8, true);
  if (!Number.isFinite(flag) || flag < 0.5) throw Error('Atmosphere integral was not reached by the disabled Solar sky caller');
  if (variant !== 'canonical' && ownedMetadata.manifest.primaryWater !== false) throw Error('Dry sky directional replay required');
  const replaySource = variant === 'sky-directional' ? applySolarSkyBodyDirectionalSource(source, selector.functionRange)
    : variant === 'sky-context' ? applySolarSkyBodyContextSource(source, selector.functionRange) : source;
  const entry = `
@group(3) @binding(0) var<storage,read> atmosphereWorkloadReplayDirections:array<vec4f>;
@group(3) @binding(1) var<storage,read_write> atmosphereWorkloadReplayOutput:array<vec4f>;
@compute @workgroup_size(32)
fn atmosphereWorkloadReplayMain(@builtin(global_invocation_id) id:vec3u){
 if(id.x>=arrayLength(&atmosphereWorkloadReplayDirections)){return;}
 let rd=atmosphereWorkloadReplayDirections[id.x].xyz;
 // Match getSkyColorInternal: camera origin and outward bias, NOT leaf.ro.
 let up=normalize(uCamPos()-uBodyCenter());
${variant === 'sky-context' ? ` let savedContext=${SKY_CAMERA_CONTEXT};\n ${SKY_CAMERA_CONTEXT}=true;\n` : ''} let bodyHit=${variant === 'sky-directional' ? 'solarSkyBody_intersectGravityBody' : 'intersectGravityBody'}(uCamPos()+up*SURFACE_RAY_BIAS,rd);
${variant === 'sky-context' ? ` ${SKY_CAMERA_CONTEXT}=savedContext;\n` : ''} let atmosphere=integrateAtmosphereSegment(rd,bodyHit,false);
 atmosphereWorkloadReplayOutput[id.x*2u]=atmosphere;
 atmosphereWorkloadReplayOutput[id.x*2u+1u]=vec4f(bodyHit,1.0,${variant === 'sky-context' ? `select(0.0,1.0,${SKY_CAMERA_CONTEXT})` : '0.0'},1234.0);
}`;
  const code = selector.selectStageModuleSource(replaySource + entry, 'atmosphereWorkloadReplayMain');
  if (!code.includes('@binding(16)') || !code.includes('@binding(18)') || !code.includes('fn intersectTerrainPatch(')) {
    throw Error('Complete body/terrain source closure required');
  }
  return { code, variant, entryPoint: 'atmosphereWorkloadReplayMain', count: indices.length, directions, pixels,
    uniforms: sections.uniforms, relief: sections.relief, terrain: sections.terrain,
    dispatch: [Math.ceil(indices.length / 32), 1, 1], outputBytes: indices.length * 32,
    completion: { strideWords: 8, offsetWords: 7, value: 1150959616 },
    terrainVersion: ownedMetadata.terrainVersion,
    scope: `${variant === 'canonical' ? 'Canonical' : 'Tools-only empirical sky-camera directional clipping with canonical'} complete atmosphere integral at captured Solar SKY directions with supplied terrain. Excludes remaining Solar, primary full-frame execution, GPU cost and FPS.` };
}
