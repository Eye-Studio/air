import { assembleBodyQueryModule, bodyQueryProtocolWGSL } from './body-query-stage.mjs';
import { buildResolvedSkySource } from './sky-query-resolved.mjs';
import { buildSkyAtmospherePath, validateSkyVolumeSource, SKY_FIRST_DEPENDENCY_WGSL, SKY_FIRST_DEPENDENCY_LAYOUTS } from './sky-volume-query-gather.mjs';

export function buildSkyQueryColorStage(baseSource, selector, originalGroups, { reference = false } = {}) {
  if (typeof reference !== 'boolean') throw TypeError('Explicit sky reference mode required');
  const collision = /\b(?:skyQueryColors|skyVolumeRoots|skyQueryColorMain)\b/;
  if (collision.test(selector.maskStageComments(baseSource))) throw Error('Sky color namespace collision');
  const color = { binding: 4, visibility: 4, buffer: { type: 'storage', minBindingSize: 16 } };
  const groups = structuredClone(originalGroups);
  let source = baseSource;
  if (!reference) {
    validateSkyVolumeSource(source, selector);
    source = buildResolvedSkySource(source, selector);
    groups[1] = { entries: [...structuredClone(SKY_FIRST_DEPENDENCY_LAYOUTS),
      { binding: 3, visibility: 4, buffer: { type: 'read-only-storage', minBindingSize: 4 } }] };
  }
  const entry = bodyQueryProtocolWGSL({ readiness: true }) + (reference ? '' : SKY_FIRST_DEPENDENCY_WGSL
    + '@group(1) @binding(3) var<storage, read> skyVolumeRoots: array<f32>;\n'
    + buildSkyAtmospherePath(baseSource, selector)) + `
@group(3) @binding(4) var<storage, read_write> skyQueryColors: array<vec4f>;
@compute @workgroup_size(64, 1, 1)
fn skyQueryColorMain(@builtin(global_invocation_id) gid: vec3u) {
  let recordIndex = gid.x;
  if (gid.y != 0u || gid.z != 0u || glassTile.extent.x == 0u) { return; }
  if (recordIndex >= arrayLength(&specularStageRecords) || recordIndex >= arrayLength(&skyQueryColors)) { return; }
  let local = vec3u(recordIndex % glassTile.extent.x, recordIndex / glassTile.extent.x, 0u);
  let pixel = glassTilePixel(local);
  if (u32(pixel.x) >= bodyQueryAdmission.viewport.x || u32(pixel.y) >= bodyQueryAdmission.viewport.y) { return; }
  if (specularStageRecords[recordIndex].isSpecular < 0.5 || specularStageRecords[recordIndex].base.applyReflection < 0.5) { return; }
  let leaf = specularStageRecords[recordIndex].leaf;
  if (!(leaf.hit.t < 0.0)) { return; }
${reference ? '' : `  if (bodyQueryAdmission.tag == 0u || skyFirstAdmission.tag == 0u) { return; }
  if (recordIndex >= min(skyFirstAdmission.count, arrayLength(&skyFirstRoots)) / 2u
    || recordIndex >= min(bodyQueryAdmission.count, arrayLength(&skyVolumeRoots)) / 12u) { return; }
  let firstSlot = recordIndex * 2u;
  let viewRoot = skyFirstRoots[firstSlot];
  if (!(abs(viewRoot) <= 3.402823466e38)) { return; }
  if (u.atmosphereParams.z > 0.5 && !(abs(skyFirstRoots[firstSlot + 1u]) <= 3.402823466e38)) { return; }
  let path = bodyQueryAtmospherePath(leaf.rd, viewRoot);
  if (path.y > 0.0001) {
    for (var i = 0u; i < 12u; i = i + 1u) {
      if (!(abs(skyVolumeRoots[recordIndex * 12u + i]) <= 3.402823466e38)) { return; }
    }
  }
` }  skyQueryColors[recordIndex] = vec4f(${reference ? 'getSkyColor(leaf.rd)' : 'bodyQuerySkyColor(leaf.rd, 0.0, recordIndex)'}, 1.0);
}
`;
  const module = assembleBodyQueryModule(source, selector, groups, entry, 'skyQueryColorMain',
    [{ binding: 3, visibility: 4, buffer: { type: 'uniform', minBindingSize: 16 } }, color]);
  const declaration = 'var<storage, read_write> specularStageRecords:';
  if (module.code.split(declaration).length !== 2) throw Error('Unique compact record declaration required');
  module.code = module.code.replace(declaration, 'var<storage, read> specularStageRecords:');
  const records = module.bindGroups[2].entries.find(e => e.binding === 0);
  if (records?.buffer?.type !== 'storage') throw Error('Compact record storage layout required');
  records.buffer.type = 'read-only-storage';
  return { id: reference ? 'skyQueryColorReference' : 'skyQueryColor', ...module,
    manifest: { reference, colorStride: 16, preservesSequentialReduction: true,
      activation: 'prototype-only; no ordinary host dispatch or scene integration' } };
}
