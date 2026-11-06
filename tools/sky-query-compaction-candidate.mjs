import { assembleBodyQueryModule, bodyQueryProtocolLayouts, bodyQueryProtocolWGSL } from '../shaders/webgpu/body-query-stage.mjs';
import { buildSkyBodyQueryGather } from '../shaders/webgpu/sky-body-query-gather.mjs';
import { buildSkyVolumeQueryGather } from '../shaders/webgpu/sky-volume-query-gather.mjs';
import { buildSkyQueryColorStage } from '../shaders/webgpu/sky-query-color-stage.mjs';

const counterWGSL = `
struct BodyQueryCounter { count: atomic<u32>, overflow: atomic<u32>, pad0: u32, pad1: u32, }
@group(3) @binding(4) var<storage, read_write> bodyQueryCounter: BodyQueryCounter;
`;
const mapWGSL = '@group(3) @binding(5) var<storage, read_write> bodyQueryRecordMap: array<u32>;\n';
const buffer = (binding, type, minBindingSize) => ({ binding, visibility: 4, buffer: { type, minBindingSize } });
const counterLayout = buffer(4, 'storage', 16), mapLayout = buffer(5, 'storage', 4);
const dependenciesWGSL = `
@group(1) @binding(0) var<storage, read> skyFirstRoots: array<f32>;
@group(1) @binding(1) var<storage, read> skyFirstReady: array<u32>;
@group(1) @binding(2) var<uniform> skyFirstAdmission: BodyQueryAdmission;
@group(1) @binding(4) var<storage, read> skyFirstMap: array<u32>;
`;
const dependencyLayouts = [buffer(0, 'read-only-storage', 4), buffer(1, 'read-only-storage', 4),
  buffer(2, 'uniform', 16), buffer(4, 'read-only-storage', 4)];
const once = (source, before, after) => {
  if (source.split(before).length !== 2) throw Error(`Compact sky source contract changed: ${before}`);
  return source.replace(before, after);
};

export function buildSkyQueryCompactionCandidate(source, selector, groups) {
  if (/\b(?:BodyQueryCounter|bodyQueryCounter|bodyQueryRecordMap|skyFirstMap|skyVolumeMap|bodyQueryIndirect|bodyQueryFinalizeMain)\b/.test(selector.maskStageComments(source))) throw Error('Compact sky namespace collision');
  const firstBase = buildSkyBodyQueryGather(source, selector, groups);
  const volumeBase = buildSkyVolumeQueryGather(source, selector, groups);
  const colorBase = buildSkyQueryColorStage(source, selector, groups);
  const entry = stage => selector.functionRange(stage.code, stage.entryPoint).text;
  let first = entry(firstBase);
  const sun = '  if (u.atmosphereParams.z > 0.5) {\n'
    + '    let up = normalize(pos - uBodyCenter());\n'
    + '    bodyQueries[slot + 1u].origin = pos + up * SURFACE_RAY_BIAS;\n'
    + '    bodyQueries[slot + 1u].direction = normalize(u.sunDirIntensity.xyz);\n'
    + '    bodyQueryReady[slot + 1u] = bodyQueryAdmission.tag;\n  }\n';
  first = once(first, sun, '');
  first = once(first, '  let slot = recordIndex * 2u;\n',
    `  if (recordIndex >= arrayLength(&bodyQueryRecordMap)) { return; }
  if (recordIndex == 0u && u.atmosphereParams.z > 0.5) {
    let localUp = normalize(uCamPos() - uBodyCenter());
    let pos = uCamPos() + localUp * SURFACE_RAY_BIAS;
    let up = normalize(pos - uBodyCenter());
    bodyQueries[0u].origin = pos + up * SURFACE_RAY_BIAS;
    bodyQueries[0u].direction = normalize(u.sunDirIntensity.xyz);
    bodyQueryReady[0u] = bodyQueryAdmission.tag;
  }
`);
  first = once(first, '  if (!(leaf.hit.t < 0.0)) { return; }\n',
    `  if (!(leaf.hit.t < 0.0)) { return; }
  let slot = atomicAdd(&bodyQueryCounter.count, 1u);
  if (slot == 0u || slot >= count) { atomicStore(&bodyQueryCounter.overflow, 1u); return; }
`);
  first = once(first, '  bodyQueryReady[slot] = bodyQueryAdmission.tag;\n',
    '  bodyQueryReady[slot] = bodyQueryAdmission.tag;\n  bodyQueryRecordMap[recordIndex] = slot + 1u;\n');
  const compileProducer = (body, entryPoint, originalGroups, extra = '') => {
    const module = assembleBodyQueryModule(source, selector, originalGroups,
      bodyQueryProtocolWGSL({ readiness: true, producer: true }) + counterWGSL + mapWGSL + extra
      + '@compute @workgroup_size(64, 1, 1)\n' + body + '\n', entryPoint,
      [...bodyQueryProtocolLayouts({ readiness: true, producer: true }), counterLayout, mapLayout]);
    module.code = once(module.code, 'var<storage, read_write> specularStageRecords:', 'var<storage, read> specularStageRecords:');
    module.bindGroups[2].entries.find(e => e.binding === 0).buffer.type = 'read-only-storage';
    return module;
  };
  const firstStage = compileProducer(first, firstBase.entryPoint, groups);
  let volume = entry(volumeBase);
  volume = once(volume, 'recordIndex >= firstCount / 2u || ', '');
  volume = once(volume, '  let firstSlot = recordIndex * 2u;\n',
    `  if (recordIndex >= arrayLength(&bodyQueryRecordMap) || recordIndex >= arrayLength(&skyFirstMap)) { return; }
  let firstPacked = skyFirstMap[recordIndex];
  if (firstPacked <= 1u || firstPacked - 1u >= firstCount) { return; }
  let firstSlot = firstPacked - 1u;
`);
  volume = once(volume, '  let sunDir = normalize(u.sunDirIntensity.xyz);\n',
    `  let base = atomicAdd(&bodyQueryCounter.count, 12u);
  if (base >= count || 12u > count - base) { atomicStore(&bodyQueryCounter.overflow, 1u); return; }
  let sunDir = normalize(u.sunDirIntensity.xyz);
`);
  volume = once(volume, 'let slot = recordIndex * 12u + u32(i);', 'let slot = base + u32(i);');
  volume = once(volume, '  }\n}', '  }\n  bodyQueryRecordMap[recordIndex] = base + 1u;\n}');
  const volumeGroups = structuredClone(groups); volumeGroups[1] = { entries: structuredClone(dependencyLayouts) };
  const path = selector.functionRange(volumeBase.code, 'bodyQueryAtmospherePath').text + '\n';
  const volumeStage = compileProducer(volume, volumeBase.entryPoint, volumeGroups, dependenciesWGSL + path);

  let color = colorBase.code;
  color = once(color, '  let firstSlot = recordIndex * 2u;\n',
    `  if (recordIndex >= arrayLength(&skyFirstMap)) { return; }
  let firstPacked = skyFirstMap[recordIndex];
  if (firstPacked <= 1u || firstPacked - 1u >= min(skyFirstAdmission.count, arrayLength(&skyFirstRoots))) { return; }
  let firstSlot = firstPacked - 1u;
`);
  color = once(color, 'skyFirstRoots[firstSlot + 1u]', 'skyFirstRoots[0u]');
  color = once(color, '  if (path.y > 0.0001) {\n',
    `  if (path.y > 0.0001) {
    if (recordIndex >= arrayLength(&skyVolumeMap)) { return; }
    let volumePacked = skyVolumeMap[recordIndex];
    let volumeCount = min(bodyQueryAdmission.count, arrayLength(&skyVolumeRoots));
    if (volumePacked == 0u || volumePacked - 1u >= volumeCount || 12u > volumeCount - (volumePacked - 1u)) { return; }
`);
  color = once(color, 'skyVolumeRoots[recordIndex * 12u + i]', 'skyVolumeRoots[volumePacked - 1u + i]');
  for (const name of ['bodyQueryIntegrateAtmosphereSegment', 'bodyQuerySkyColor']) {
    const body = selector.functionRange(color, name).text;
    let replacement = once(body, 'skyFirstRoots[recordIndex * 2u]', 'skyFirstRoots[skyFirstMap[recordIndex] - 1u]');
    replacement = name === 'bodyQuerySkyColor'
      ? once(replacement, 'skyFirstRoots[recordIndex * 2u + 1u]', 'skyFirstRoots[0u]')
      : once(replacement, 'skyVolumeRoots[recordIndex * 12u + u32(i)]', 'skyVolumeRoots[skyVolumeMap[recordIndex] - 1u + u32(i)]');
    color = once(color, body, replacement);
  }
  color += '\n@group(1) @binding(4) var<storage, read> skyFirstMap: array<u32>;\n'
    + '@group(1) @binding(5) var<storage, read> skyVolumeMap: array<u32>;\n';
  const colorGroups = structuredClone(colorBase.bindGroups);
  colorGroups[1].entries.push(buffer(4, 'read-only-storage', 4), buffer(5, 'read-only-storage', 4));

  const finalize = assembleBodyQueryModule(source, selector, groups,
    bodyQueryProtocolWGSL({ readiness: true }) + counterWGSL + `
@group(3) @binding(6) var<storage, read_write> bodyQueryIndirect: vec4u;
@compute @workgroup_size(1, 1, 1)
fn bodyQueryFinalizeMain() {
  var count = min(atomicLoad(&bodyQueryCounter.count), bodyQueryAdmission.count);
  if (bodyQueryAdmission.tag == 0u || atomicLoad(&bodyQueryCounter.overflow) != 0u) { count = 0u; }
  bodyQueryIndirect = vec4u(count / 64u + select(0u, 1u, count % 64u != 0u), 1u, 1u, count);
}
`, 'bodyQueryFinalizeMain', [buffer(3, 'uniform', 16), counterLayout, buffer(6, 'storage', 16)]);
  return { first: firstStage, volume: volumeStage,
    color: { ...colorBase, code: color, bindGroups: colorGroups }, finalize,
    manifest: { activation: 'QA candidate only', mapEncoding: 'query index plus one; zero invalid', firstInitialCount: 1,
      volumeInitialCount: 0, indirectStride: 16, queryMath: 'canonical unchanged', preservesSequentialReduction: true } };
}
