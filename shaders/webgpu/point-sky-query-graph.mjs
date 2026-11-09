import { assembleBodyQueryModule, buildBodyQueryStage, bodyQueryProtocolLayouts,
  bodyQueryProtocolWGSL } from './body-query-stage.mjs';
import { createDiffuseSkyFieldWGSL } from './diffuse-sky-field.mjs';
import { createPhaseFactoredSkyBakeWGSL } from './phase-factored-sky-field.mjs';

const buffer = (binding, type, minBindingSize) => ({ binding, visibility: 4,
  buffer: { type, minBindingSize } });
const configLayout = buffer(13, 'uniform', 64);
const outputLayout = { binding: 12, visibility: 4,
  storageTexture: { access: 'write-only', format: 'rgba32float', viewDimension: '2d' } };
const dependencyLayouts = [0, 1, 2, 3, 4, 5].map(binding =>
  buffer(binding, binding % 3 === 2 ? 'uniform' : 'read-only-storage', binding % 3 === 2 ? 16 : 4));
const config = `
struct PointSkyConfig { origin: vec4f, east: vec4f, up: vec4f, north: vec4f, }
@group(1) @binding(13) var<uniform> pointSkyConfig: PointSkyConfig;
`;
const admission = 'struct BodyQueryAdmission { count: u32, tag: u32, viewport: vec2u, }\n';
const dependencies = (volume = false) => `
@group(2) @binding(0) var<storage, read> pointSkyFirstResults: array<f32>;
@group(2) @binding(1) var<storage, read> pointSkyFirstReady: array<u32>;
@group(2) @binding(2) var<uniform> pointSkyFirstAdmission: BodyQueryAdmission;
${volume ? `@group(2) @binding(3) var<storage, read> pointSkyVolumeResults: array<f32>;
@group(2) @binding(4) var<storage, read> pointSkyVolumeReady: array<u32>;
@group(2) @binding(5) var<uniform> pointSkyVolumeAdmission: BodyQueryAdmission;` : ''}
`;
const helpers = `
fn pointSkyDimensions(size: vec2u) -> bool {
  return size.x >= 1u && size.y >= 2u && size.x <= 65536u && size.y <= 65536u
    && size.x <= 65536u / max(size.y, 1u);
}
fn pointSkyFinite(v: vec3f) -> bool { return all(abs(v) <= vec3f(3.402823466e38)); }
fn pointSkyFrameValid() -> bool {
  return pointSkyFinite(pointSkyConfig.origin.xyz) && pointSkyFinite(pointSkyConfig.east.xyz)
    && pointSkyFinite(pointSkyConfig.up.xyz) && pointSkyFinite(pointSkyConfig.north.xyz);
}
`;

function once(source, before, after) {
  if (source.split(before).length !== 2) throw Error(`Point sky source drift: ${before}`);
  return source.replace(before, after);
}

/** Pure source builder. sceneLayout is G0 entries or {entries}, not a GPU object.
 * Host owns immutable real scene/camera data, admission tags, poison clears,
 * separate dispatches and completion. No GPU work or production activation.
 */
export function buildPointSkyQueryGraph({ canonical, selector, sceneLayout } = {}) {
  sceneLayout = Array.isArray(sceneLayout) ? { entries: sceneLayout } : sceneLayout;
  if (typeof canonical !== 'string' || !canonical.trim() || !selector?.functionRange
    || !selector?.selectStageModuleSource || !selector?.maskStageComments
    || !Array.isArray(sceneLayout?.entries)) throw TypeError('Point sky source, selector and G0 sceneLayout descriptor required');
  const masked = selector.maskStageComments(canonical);
  if (/\b(?:pointSky\w*|PointSky\w*|HouseSkyFieldConfig|houseSkyField\w*|diffuseSkyField\w*|integratePhaseFreeAtmosphereSegmentAt)\b/.test(masked)
    || /@group\s*\(\s*[23]\s*\)/.test(masked)
    || /@group\s*\(\s*1\s*\)\s*@binding\s*\(\s*1[23]\s*\)/.test(masked)) {
    throw Error('Point sky namespace/binding collision');
  }
  const fn = name => selector.functionRange(canonical, name).text;
  const integral = fn('integrateAtmosphereSegmentAt');
  const signature = 'fn integrateAtmosphereSegmentAt(origin: vec3f, rd: vec3f, maxDist: f32, traceBody: bool) -> vec4f {';
  const sampleLoop = 'for (var i = 0; i < 12; i = i + 1) {';
  const fi = 'let fi = (f32(i) + 0.5) / 12.0;';
  const sample = 'let samplePos = origin + rd * (pathStart + path * fi);';
  const bodyCall = 'intersectGravityBody(origin + localUp * SURFACE_RAY_BIAS, rd)';
  for (const required of [signature, sampleLoop, fi, sample, 'let stepLen = path / 12.0;',
    'let localUp = normalize(origin - uBodyCenter());', bodyCall]) once(integral, required, required);
  const optical = fn('opticalDepthToSun');
  const opticalUp = '  let up = normalize(pos - uBodyCenter());\n';
  const opticalQuery = '  let blocked = intersectGravityBody(pos + up * SURFACE_RAY_BIAS, sunDir);\n';
  once(optical, opticalUp, opticalUp);
  once(optical, opticalQuery, opticalQuery);
  let path = integral.slice(0, integral.indexOf('  let betaR = '));
  path = once(path, signature,
    'fn pointSkyPath(origin: vec3f, rd: vec3f, maxDist: f32, traceBody: bool, firstRoot: f32) -> vec2f {');
  path = once(path, bodyCall, 'firstRoot').replaceAll('return vec4f(0.0);', 'return vec2f(0.0);')
    + '  return vec2f(pathStart, path);\n}\n';
  // Use the shared factorization, not an independently maintained physics clone.
  const bake = createPhaseFactoredSkyBakeWGSL({ canonical, functionRange: selector.functionRange,
    selectStageModuleSource: selector.selectStageModuleSource });
  let resolved = selector.functionRange(bake, 'integratePhaseFreeAtmosphereSegmentAt').text;
  resolved = once(resolved, 'fn integratePhaseFreeAtmosphereSegmentAt(origin: vec3f, rd: vec3f, maxDist: f32, traceBody: bool)',
    'fn pointSkyIntegral(origin: vec3f, rd: vec3f, maxDist: f32, traceBody: bool, node: u32)');
  resolved = once(resolved, bodyCall, 'pointSkyFirstResults[node]');
  resolved = once(resolved, 'opticalDepthToSun(samplePos, sunDir, atmosphereRadius, scaleHeight)',
    'pointSkyOpticalDepth(samplePos, sunDir, atmosphereRadius, scaleHeight, pointSkyVolumeResults[node * 12u + u32(i)])');
  let resolvedOptical = once(optical,
    'fn opticalDepthToSun(pos: vec3f, sunDir: vec3f, atmosphereRadius: f32, scaleHeight: f32)',
    'fn pointSkyOpticalDepth(pos: vec3f, sunDir: vec3f, atmosphereRadius: f32, scaleHeight: f32, blocked: f32)');
  resolvedOptical = once(once(resolvedOptical, opticalUp, ''), opticalQuery, '');
  if (/\b(?:intersectGravityBody|opticalDepthToSun)\s*\(/.test(path + resolved + resolvedOptical)
    || /\bup\b/.test(resolvedOptical)) throw Error('Point sky source drift: unresolved body query');

  const groups = [structuredClone(sceneLayout), { entries: [outputLayout, configLayout] }, { entries: dependencyLayouts }];
  const assemble = (id, extra, entry, producer = false) => ({ id,
    ...assembleBodyQueryModule(canonical, selector, groups,
      (producer ? bodyQueryProtocolWGSL({ readiness: true, producer: true }) : admission)
      + config + helpers + createDiffuseSkyFieldWGSL() + extra + entry,
      `pointSky${id[0].toUpperCase() + id.slice(1)}Main`,
      producer ? bodyQueryProtocolLayouts({ readiness: true, producer: true }) : []) });
  const firstGather = assemble('firstGather', '', `
@compute @workgroup_size(64, 1, 1)
fn pointSkyFirstGatherMain(@builtin(global_invocation_id) gid: vec3u) {
  let size = bodyQueryAdmission.viewport;
  if (gid.y != 0u || gid.z != 0u || !pointSkyDimensions(size)) { return; }
  let node = gid.x;
  let count = min(bodyQueryAdmission.count, min(arrayLength(&bodyQueries), arrayLength(&bodyQueryReady)));
  if (node >= size.x * size.y || node >= count) { return; }
  bodyQueryReady[node] = 0u;
  if (bodyQueryAdmission.tag == 0u || !pointSkyFrameValid()) { return; }
  let origin = pointSkyConfig.origin.xyz;
  let localUp = normalize(origin - uBodyCenter());
  let rd = diffuseSkyFieldDirection(vec2u(node % size.x, node / size.x), size,
    pointSkyConfig.east.xyz, pointSkyConfig.up.xyz, pointSkyConfig.north.xyz);
  let queryOrigin = origin + localUp * SURFACE_RAY_BIAS;
  if (!pointSkyFinite(rd) || !pointSkyFinite(queryOrigin)) { return; }
  bodyQueries[node].origin = queryOrigin;
  bodyQueries[node].direction = rd;
  bodyQueryReady[node] = bodyQueryAdmission.tag;
}
`, true);
  const firstChecks = `
  let firstCount = min(pointSkyFirstAdmission.count, min(arrayLength(&pointSkyFirstResults), arrayLength(&pointSkyFirstReady)));
  if (node >= firstCount || pointSkyFirstAdmission.tag == 0u
    || pointSkyFirstReady[node] != pointSkyFirstAdmission.tag) { return; }
  let firstRoot = pointSkyFirstResults[node];
  if (!(abs(firstRoot) <= 3.402823466e38)) { return; }
  let origin = pointSkyConfig.origin.xyz;
  let rd = diffuseSkyFieldDirection(vec2u(node % size.x, node / size.x), size,
    pointSkyConfig.east.xyz, pointSkyConfig.up.xyz, pointSkyConfig.north.xyz);
  if (!pointSkyFrameValid() || !pointSkyFinite(rd)) { return; }
  let pathInfo = pointSkyPath(origin, rd, -1.0, true, firstRoot);
`;
  const volumeGather = assemble('volumeGather', dependencies() + path, `
@compute @workgroup_size(64, 1, 1)
fn pointSkyVolumeGatherMain(@builtin(global_invocation_id) gid: vec3u) {
  let size = bodyQueryAdmission.viewport;
  if (gid.y != 0u || gid.z != 0u || !pointSkyDimensions(size)) { return; }
  let node = gid.x;
  let count = min(bodyQueryAdmission.count, min(arrayLength(&bodyQueries), arrayLength(&bodyQueryReady)));
  if (node >= size.x * size.y || node >= count / 12u) { return; }
  for (var j = 0u; j < 12u; j = j + 1u) { bodyQueryReady[node * 12u + j] = 0u; }
  if (bodyQueryAdmission.tag == 0u || bodyQueryAdmission.tag != pointSkyFirstAdmission.tag
    || any(size != pointSkyFirstAdmission.viewport)) { return; }
${firstChecks}
  if (!(pathInfo.y > 0.0001)) { return; }
  let pathStart = pathInfo.x;
  let path = pathInfo.y;
  let sunDir = normalize(u.sunDirIntensity.xyz);
  if (!pointSkyFinite(sunDir)) { return; }
  ${sampleLoop}
    ${fi}
    ${sample}
${opticalUp.replaceAll('pos', 'samplePos')}
    let slot = node * 12u + u32(i);
    let queryOrigin = samplePos + up * SURFACE_RAY_BIAS;
    if (!pointSkyFinite(queryOrigin)) { return; }
    bodyQueries[slot].origin = queryOrigin;
    bodyQueries[slot].direction = sunDir;
    bodyQueryReady[slot] = bodyQueryAdmission.tag;
  }
}
`, true);
  const resolve = assemble('resolve', dependencies(true) + path + resolvedOptical + '\n' + resolved
    + '\n@group(1) @binding(12) var pointSkyOutput: texture_storage_2d<rgba32float, write>;\n', `
@compute @workgroup_size(64, 1, 1)
fn pointSkyResolveMain(@builtin(global_invocation_id) gid: vec3u) {
  let size = textureDimensions(pointSkyOutput);
  if (gid.y != 0u || gid.z != 0u || !pointSkyDimensions(size)) { return; }
  let node = gid.x;
  if (node >= size.x * size.y || any(size != pointSkyFirstAdmission.viewport)
    || any(size != pointSkyVolumeAdmission.viewport)
    || pointSkyVolumeAdmission.tag != pointSkyFirstAdmission.tag) { return; }
${firstChecks}
  if (pathInfo.y > 0.0001) {
    let volumeCount = min(pointSkyVolumeAdmission.count, min(arrayLength(&pointSkyVolumeResults), arrayLength(&pointSkyVolumeReady)));
    if (node >= volumeCount / 12u) { return; }
    for (var i = 0u; i < 12u; i = i + 1u) {
      let slot = node * 12u + i;
      if (pointSkyVolumeReady[slot] != pointSkyVolumeAdmission.tag
        || !(abs(pointSkyVolumeResults[slot]) <= 3.402823466e38)) { return; }
    }
  }
  let value = pointSkyIntegral(origin, rd, -1.0, true, node).rgb;
  if (!pointSkyFinite(value)) { return; }
  textureStore(pointSkyOutput, vec2i(i32(node % size.x), i32(node / size.x)), vec4f(value, 1.0));
}
`);
  const root = buildBodyQueryStage(canonical, selector, [structuredClone(sceneLayout), { entries: [] }, { entries: [] }], { readiness: true });
  const stages = [firstGather, { ...root, id: 'firstRoot' }, volumeGather, { ...root, id: 'volumeRoot' }, resolve];
  for (const stage of stages) {
    const code = selector.maskStageComments(stage.code);
    if (stage.id.endsWith('Root')) {
      if (/\bfn\s+integrate\w*Atmosphere\w*\s*\(/.test(code)) throw Error('Point sky root retains atmosphere integral');
    } else if (/\bintersectGravityBody\s*\(/.test(code)) throw Error('Point sky non-root retains body traversal');
  }
  const stageBindings = {};
  const resources = {
    scene: { group: 0, immutable: true, layout: structuredClone(sceneLayout) },
    terrain: { group: 0, binding: 16, immutable: true, semantics: 'real canonical terrain storage' },
    relief: { group: 0, binding: 18, immutable: true, semantics: 'real canonical global relief storage' },
    config: { bytes: 64, fields: { origin: 0, east: 16, up: 32, north: 48 }, units: 'render-relative metres; orthonormal east/up/north' },
    output: { format: 'rgba32float', representation: 'phase-free RGB radiance integral; alpha 1 on completed nodes' },
  };
  for (const prefix of ['first', 'volume']) {
    resources[`${prefix}Queries`] = { stride: 32, originOffset: 0, directionOffset: 16 };
    resources[`${prefix}Results`] = { stride: 4, units: 'canonical metric root; finite negative miss', initialize: 'NaN poison before every graph execution' };
    resources[`${prefix}Ready`] = { stride: 4, initialize: 'zero before every graph execution', semantics: 'request tag, NOT completion' };
    resources[`${prefix}Admission`] = { bytes: 16, fields: { count: 0, tag: 4, viewport: 8 },
      count: `${prefix === 'first' ? 1 : 12} * width * height`, tag: 'same nonzero u32 for both admissions; never reuse stale data', viewport: 'table width,height' };
  }
  for (const stage of stages) {
    const prefix = stage.id.startsWith('first') ? 'first' : 'volume';
    const roles = { '1:12': 'output', '1:13': 'config',
      '2:0': 'firstResults', '2:1': 'firstReady', '2:2': 'firstAdmission',
      '2:3': 'volumeResults', '2:4': 'volumeReady', '2:5': 'volumeAdmission',
      '3:0': `${prefix}Queries`, '3:1': `${prefix}Results`, '3:2': `${prefix}Ready`, '3:3': `${prefix}Admission` };
    const sceneRoles = { 0: 'scene', 16: 'terrain', 18: 'relief' };
    stageBindings[stage.id] = stage.bindGroups.flatMap((group, g) => group.entries.map(e => ({
      group: g, binding: e.binding, resource: g === 0 ? sceneRoles[e.binding] : roles[`${g}:${e.binding}`],
      ...(g === 0 ? { sceneBinding: e.binding } : {}),
    })));
    if (stageBindings[stage.id].some(e => !e.resource)) throw Error('Point sky unsupported scene resource binding');
    stage.resources = Object.fromEntries(stageBindings[stage.id].map(e => [`${e.group}:${e.binding}`, e.resource]));
  }
  return { stages, manifest: { resources, stageBindings, order: stages.map(s => s.id),
    dependencies: { firstGather: [], firstRoot: ['firstGather'], volumeGather: ['firstRoot'], volumeRoot: ['volumeGather'], resolve: ['volumeRoot', 'firstRoot'] },
    slotsPerNode: { first: 1, volume: 12 }, workgroupSize: [64, 1, 1], maxNodes: 65536,
    dispatch: { firstGather: 'ceil(nodes/64)', firstRoot: 'ceil(nodes/64)', volumeGather: 'ceil(nodes/64)', volumeRoot: 'ceil(12*nodes/64)', resolve: 'ceil(nodes/64)' },
    rootPipelineReuse: ['firstRoot', 'volumeRoot'],
    hostRequirements: ['Separate ordered dispatches; no scene/camera mutation until completion.',
      'Clear ready buffers and poison results/output each execution; rejected nodes leave output unchanged.',
      'Config frame must be orthonormal; table width >= 1, height >= 2, nodes <= 65536.',
      'Preserve real canonical camera reference, terrain and relief bindings; no synthetic scene replacement.'],
    activation: 'source-only candidate; GPU correctness, visuals and producer-inclusive cost unvalidated' } };
}
