import { assembleBodyQueryModule, bodyQueryProtocolLayouts, bodyQueryProtocolWGSL } from './body-query-stage.mjs';
import { validateSkyBodyQuerySource } from './sky-body-query-gather.mjs';

export const SKY_FIRST_DEPENDENCY_WGSL = `
@group(1) @binding(0) var<storage, read> skyFirstRoots: array<f32>;
@group(1) @binding(1) var<storage, read> skyFirstReady: array<u32>;
@group(1) @binding(2) var<uniform> skyFirstAdmission: BodyQueryAdmission;
`;
export const SKY_FIRST_DEPENDENCY_LAYOUTS = Object.freeze([
  { binding: 0, visibility: 4, buffer: { type: 'read-only-storage', minBindingSize: 4 } },
  { binding: 1, visibility: 4, buffer: { type: 'read-only-storage', minBindingSize: 4 } },
  { binding: 2, visibility: 4, buffer: { type: 'uniform', minBindingSize: 16 } },
]);

export function buildSkyAtmospherePath(source, selector) {
  const original = selector.functionRange(source, 'integrateAtmosphereSegment').text;
  const marker = '  let betaR =';
  if (original.split(marker).length !== 2) throw Error('Unique atmosphere path prefix required');
  let path = original.slice(0, original.indexOf(marker));
  const replace = (from, to) => {
    if (path.split(from).length !== 2) throw Error(`Atmosphere path contract changed: ${from}`);
    path = path.replace(from, to);
  };
  replace('fn integrateAtmosphereSegment(rd: vec3f, maxDist: f32, traceBody: bool) -> vec4f {',
    'fn bodyQueryAtmospherePath(rd: vec3f, maxDist: f32) -> vec2f {\n  let traceBody = false;');
  replace('let bodyHit = intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd);', 'let bodyHit = maxDist;');
  path = path.replaceAll('return vec4f(0.0);', 'return vec2f(0.0);');
  return path + '  return vec2f(pathStart, path);\n}\n';
}

export function validateSkyVolumeSource(baseSource, selector) {
  validateSkyBodyQuerySource(baseSource, selector);
  const canonical = selector.functionRange(baseSource, 'integrateAtmosphereSegment').text;
  for (const required of ['let fi = (f32(i) + 0.5) / 12.0;',
    'let samplePos = uCamPos() + rd * (pathStart + path * fi);',
    'let stepLen = path / 12.0;', 'for (var i = 0; i < 12; i = i + 1) {']) {
    if (!canonical.includes(required)) throw Error('Atmosphere sample arithmetic changed');
  }
}

export function buildSkyVolumeQueryGather(baseSource, selector, originalGroups) {
  validateSkyVolumeSource(baseSource, selector);
  if (/\b(?:skyFirstRoots|skyFirstReady|skyFirstAdmission|bodyQueryAtmospherePath|skyVolumeQueryGatherMain)\b/.test(selector.maskStageComments(baseSource))) {
    throw Error('Sky dependency namespace collision');
  }
  const path = buildSkyAtmospherePath(baseSource, selector);
  const entry = bodyQueryProtocolWGSL({ readiness: true, producer: true }) + SKY_FIRST_DEPENDENCY_WGSL + path + `
@compute @workgroup_size(64, 1, 1)
fn skyVolumeQueryGatherMain(@builtin(global_invocation_id) gid: vec3u) {
  let recordIndex = gid.x;
  if (gid.y != 0u || gid.z != 0u || glassTile.extent.x == 0u) { return; }
  let count = min(bodyQueryAdmission.count, min(arrayLength(&bodyQueries), arrayLength(&bodyQueryReady)));
  let firstCount = min(skyFirstAdmission.count, min(arrayLength(&skyFirstRoots), arrayLength(&skyFirstReady)));
  if (recordIndex >= count / 12u || recordIndex >= firstCount / 2u || recordIndex >= arrayLength(&specularStageRecords)) { return; }
  if (bodyQueryAdmission.tag == 0u || skyFirstAdmission.tag == 0u) { return; }
  let firstSlot = recordIndex * 2u;
  if (skyFirstReady[firstSlot] != skyFirstAdmission.tag) { return; }
  let viewRoot = skyFirstRoots[firstSlot];
  // Readiness certifies the request, not root completion. Poison must not admit a path.
  if (!(abs(viewRoot) <= 3.402823466e38)) { return; }
  let local = vec3u(recordIndex % glassTile.extent.x, recordIndex / glassTile.extent.x, 0u);
  let pixel = glassTilePixel(local);
  if (u32(pixel.x) >= bodyQueryAdmission.viewport.x || u32(pixel.y) >= bodyQueryAdmission.viewport.y) { return; }
  if (specularStageRecords[recordIndex].isSpecular < 0.5 || specularStageRecords[recordIndex].base.applyReflection < 0.5) { return; }
  let leaf = specularStageRecords[recordIndex].leaf;
  if (!(leaf.hit.t < 0.0)) { return; }
  let rd = leaf.rd;
  let path = bodyQueryAtmospherePath(rd, viewRoot);
  if (path.y <= 0.0001) { return; }
  let sunDir = normalize(u.sunDirIntensity.xyz);
  for (var i = 0; i < 12; i = i + 1) {
    let fi = (f32(i) + 0.5) / 12.0;
    let samplePos = uCamPos() + rd * (path.x + path.y * fi);
    let up = normalize(samplePos - uBodyCenter());
    let slot = recordIndex * 12u + u32(i);
    bodyQueries[slot].origin = samplePos + up * SURFACE_RAY_BIAS;
    bodyQueries[slot].direction = sunDir;
    bodyQueryReady[slot] = bodyQueryAdmission.tag;
  }
}
`;
  const groups = structuredClone(originalGroups);
  groups[1] = { entries: structuredClone(SKY_FIRST_DEPENDENCY_LAYOUTS) };
  const module = assembleBodyQueryModule(baseSource, selector, groups, entry,
    'skyVolumeQueryGatherMain', bodyQueryProtocolLayouts({ readiness: true, producer: true }));
  const declaration = 'var<storage, read_write> specularStageRecords:';
  if (module.code.split(declaration).length !== 2) throw Error('Unique compact record declaration required');
  module.code = module.code.replace(declaration, 'var<storage, read> specularStageRecords:');
  const records = module.bindGroups[2].entries.find(e => e.binding === 0);
  if (records?.buffer?.type !== 'storage') throw Error('Compact record storage layout required');
  records.buffer.type = 'read-only-storage';
  return { id: 'skyVolumeQueryGather', ...module, manifest: { slotsPerRecord: 12,
    requiresCurrentFirstQueryRoot: true, workgroupSize: [64, 1, 1],
    activation: 'prototype-only; no ordinary host dispatch or scene integration' } };
}
