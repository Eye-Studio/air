import { assembleBodyQueryModule, bodyQueryProtocolLayouts, bodyQueryProtocolWGSL } from './body-query-stage.mjs';

// Prototype first-query producer. Volume-Sun requests depend on these results
// and must be generated in a later pass, never from a previous frame.
export function validateSkyBodyQuerySource(baseSource, selector) {
  const requireText = (name, text) => {
    const body = selector.functionRange(baseSource, name).text;
    if (!body.includes(text)) throw Error(`Sky query source contract changed: ${name}`);
  };
  requireText('getSkyColorInternal', 'let bodyBlockRay = intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd);');
  requireText('getSkyColorInternal', 'opticalDepthToSun(uCamPos() + localUp * SURFACE_RAY_BIAS, sunDir, atmosphereRadiusForSun, scaleHeightForSun)');
  requireText('opticalDepthToSun', 'let blocked = intersectGravityBody(pos + up * SURFACE_RAY_BIAS, sunDir);');
  requireText('specularMain', 'if (specularStageRecords[recordIndex].isSpecular < 0.5 || specularStageRecords[recordIndex].base.applyReflection < 0.5) { return; }');
  requireText('specularMain', 'specularSolarLight(leaf, false)');
  requireText('specularSolarLight', 'sky = leaf.hit.t < 0.0;');
}

export function buildSkyBodyQueryGather(baseSource, selector, originalGroups) {
  validateSkyBodyQuerySource(baseSource, selector);
  const entry = bodyQueryProtocolWGSL({ readiness: true, producer: true }) + `
@compute @workgroup_size(64, 1, 1)
fn skyBodyQueryGatherMain(@builtin(global_invocation_id) gid: vec3u) {
  let recordIndex = gid.x;
  if (gid.z != 0u || gid.y != 0u || glassTile.extent.x == 0u || glassTile.extent.y == 0u) { return; }
  if (recordIndex >= arrayLength(&specularStageRecords)) { return; }
  let local = vec3u(recordIndex % glassTile.extent.x, recordIndex / glassTile.extent.x, 0u);
  let pixel = glassTilePixel(local);
  if (u32(pixel.x) >= bodyQueryAdmission.viewport.x || u32(pixel.y) >= bodyQueryAdmission.viewport.y) { return; }
  let count = min(bodyQueryAdmission.count, min(arrayLength(&bodyQueries), arrayLength(&bodyQueryReady)));
  // Division guards the multiplication and requires room for both slots.
  if (recordIndex >= count / 2u || bodyQueryAdmission.tag == 0u) { return; }
  let slot = recordIndex * 2u;
  if (specularStageRecords[recordIndex].isSpecular < 0.5 || specularStageRecords[recordIndex].base.applyReflection < 0.5) { return; }
  let leaf = specularStageRecords[recordIndex].leaf;
  if (!(leaf.hit.t < 0.0)) { return; }
  let localUp = normalize(uCamPos() - uBodyCenter());
  let pos = uCamPos() + localUp * SURFACE_RAY_BIAS;
  bodyQueries[slot].origin = pos;
  bodyQueries[slot].direction = leaf.rd;
  bodyQueryReady[slot] = bodyQueryAdmission.tag;
  if (u.atmosphereParams.z > 0.5) {
    let up = normalize(pos - uBodyCenter());
    bodyQueries[slot + 1u].origin = pos + up * SURFACE_RAY_BIAS;
    bodyQueries[slot + 1u].direction = normalize(u.sunDirIntensity.xyz);
    bodyQueryReady[slot + 1u] = bodyQueryAdmission.tag;
  }
}
`;
  const module = assembleBodyQueryModule(baseSource, selector, originalGroups, entry,
    'skyBodyQueryGatherMain', bodyQueryProtocolLayouts({ readiness: true, producer: true }));
  // Records are inputs here, not a second writable owner of the transport tile.
  const declaration = 'var<storage, read_write> specularStageRecords:';
  if (module.code.split(declaration).length !== 2) throw Error('Unique compact record declaration required');
  module.code = module.code.replace(declaration, 'var<storage, read> specularStageRecords:');
  const records = module.bindGroups[2].entries.find(e => e.binding === 0);
  if (records?.buffer?.type !== 'storage') throw Error('Compact record storage layout required');
  records.buffer.type = 'read-only-storage';
  return { id: 'skyBodyQueryGather', ...module, manifest: {
    abiVersion: 2, slotsPerRecord: 2, slotOrder: ['view-body', 'camera-sun-body'],
    queryStride: 32, readinessStride: 4, admissionBytes: 16, workgroupSize: [64, 1, 1],
    requiresFreshGeneration: true, requiresPostExpandRecords: true,
    activation: 'prototype-only; no ordinary host dispatch or scene integration',
  } };
}
