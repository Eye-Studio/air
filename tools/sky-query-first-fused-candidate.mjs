import { buildSkyBodyQueryGather } from '../shaders/webgpu/sky-body-query-gather.mjs';
import { assembleBodyQueryModule } from '../shaders/webgpu/body-query-stage.mjs';

// Deliberately pin the complete producer entry, not just the write anchors: new
// guards, origin arithmetic or side effects require review before this QA fusion.
const gatherEntry = `fn skyBodyQueryGatherMain(@builtin(global_invocation_id) gid: vec3u) {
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
}`;

function once(source, before, after) {
  if (source.split(before).length !== 2) throw Error(`Fused first query source contract changed: ${before}`);
  return source.replace(before, after);
}

/** QA-only producer/root fusion. No ordinary factory or renderer option. */
export function buildSkyQueryFirstFusedCandidate(baseSource, selector, originalGroups) {
  const gather = buildSkyBodyQueryGather(baseSource, selector, originalGroups);
  let entry = selector.functionRange(gather.code, gather.entryPoint).text;
  if (entry !== gatherEntry) throw Error('Fused first query gather entry contract changed');
  entry = once(entry,
    'min(bodyQueryAdmission.count, min(arrayLength(&bodyQueries), arrayLength(&bodyQueryReady)))',
    'min(bodyQueryAdmission.count, min(arrayLength(&bodyQueryResults), arrayLength(&bodyQueryReady)))');
  entry = once(entry, '  bodyQueries[slot].origin = pos;\n  bodyQueries[slot].direction = leaf.rd;',
    '  bodyQueryResults[slot] = intersectGravityBody(pos, leaf.rd);');
  entry = once(entry,
    '    bodyQueries[slot + 1u].origin = pos + up * SURFACE_RAY_BIAS;\n'
      + '    bodyQueries[slot + 1u].direction = normalize(u.sunDirIntensity.xyz);',
    '    bodyQueryResults[slot + 1u] = intersectGravityBody(pos + up * SURFACE_RAY_BIAS, normalize(u.sunDirIntensity.xyz));');

  const protocol = `
@group(3) @binding(1) var<storage, read_write> bodyQueryResults: array<f32>;
@group(3) @binding(2) var<storage, read_write> bodyQueryReady: array<u32>;
struct BodyQueryAdmission { count: u32, tag: u32, viewport: vec2u, }
@group(3) @binding(3) var<uniform> bodyQueryAdmission: BodyQueryAdmission;
`;
  const layouts = [[1, 'storage', 4], [2, 'storage', 4], [3, 'uniform', 16]].map(
    ([binding, type, minBindingSize]) => ({ binding, visibility: 4, buffer: { type, minBindingSize } }));
  // Reassemble from the original, not the already-pruned gather: the latter has
  // intentionally removed the body intersection closure.
  const stage = assembleBodyQueryModule(baseSource, selector, originalGroups,
    protocol + '@compute @workgroup_size(64, 1, 1)\n' + entry + '\n', gather.entryPoint, layouts);
  if (selector.functionRange(stage.code, stage.entryPoint).text !== entry) {
    throw Error('Fused first query assembled entry changed');
  }
  stage.code = once(stage.code, 'var<storage, read_write> specularStageRecords:',
    'var<storage, read> specularStageRecords:');
  const records = stage.bindGroups[2].entries.find(e => e.binding === 0);
  if (records?.buffer?.type !== 'storage') throw Error('Fused first query compact record storage layout required');
  records.buffer.type = 'read-only-storage';
  selector.functionRange(stage.code, 'intersectGravityBody');
  for (const [, name] of selector.maskStageComments(stage.code).matchAll(/\bfn\s+(\w+)\s*\(/g)) {
    if (name === stage.entryPoint) continue;
    if (selector.functionRange(stage.code, name).text !== selector.functionRange(baseSource, name).text) {
      throw Error(`Fused first query retained function changed: ${name}`);
    }
  }
  return { id: 'skyQueryFirstFused', ...stage, manifest: {
    activation: 'QA candidate only; no ordinary host dispatch or scene integration',
    abiVersion: 2, slotsPerRecord: 2, slotOrder: ['view-body', 'camera-sun-body'],
    resultStride: 4, readinessStride: 4, admissionBytes: 16, queryGroup: 3,
    workgroupSize: [64, 1, 1], requiresFreshGeneration: true,
    requiresFreshReadyInitialization: true, requiresPostExpandRecords: true,
    producesRoots: true, materializesRequests: false, queryMath: 'canonical unchanged',
  } };
}
