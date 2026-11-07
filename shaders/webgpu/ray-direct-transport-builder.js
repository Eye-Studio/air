/** Pure WGSL direct-light continuation assembly. Diagnostic only; hosts own resources. */
(function () {
// Resolve glass helpers at call time so alphabetical ray-* assembly can load this file early.
function glassHelpers() {
  const glass = window.EngineGlassTransportBuilder;
  if (!glass) throw new Error('EngineGlassTransportBuilder required');
  return glass;
}
const functionRange = (...args) => glassHelpers().functionRange(...args);
const structFields = (...args) => glassHelpers().structFields(...args);
const layout = (...args) => glassHelpers().layout(...args);
const declaration = (...args) => glassHelpers().declaration(...args);

function splitOnce(text, marker) {
  const i = text.indexOf(marker);
  if (i < 0 || text.indexOf(marker, i + marker.length) >= 0) throw new Error(`Direct continuation policy changed: ${marker}`);
  return [text.slice(0, i), text.slice(i + marker.length)];
}

const normalizePolicy = text => text.replace(/\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g, '').replace(/\s+/g, '');

const expectedShadeHit = 'fn shadeHit(ro: vec3f, rd: vec3f, hit: Hit) -> vec3f { return shadeInternal(ro, rd, hit, 1.0, 1.0); }';

const expectedDirectMain = `fn directMain(@builtin(global_invocation_id) gid: vec3u) {
  let pixel = proPixelCoord(gid);
  let dims = textureDimensions(gbufHit0);
  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }
  let baseUv = proScreenUv(pixel, dims);
  let hit = loadPrimaryHit(pixel);
  let camPos = uCamPos();
  let rd = proCameraRay(baseUv, vec2f(0.0), 0.0);
  var lit = vec3f(0.0);
  if (hit.t < 0.0) {
    lit = getPrimarySkyColor(rd);
  } else if (hit.isWater > 0.5) {
    lit = composeWaterColor(camPos, rd, hit).rgb;
  } else if (hit.isRing > 0.5) {
    lit = hit.color;
  } else {
    lit = shadeHit(camPos, rd, hit);
  }
  lit = attenuatePrimaryWater(camPos, hit, lit);
  textureStore(litColor, pixel, vec4f(lit, 1.0));
}`;

const expectedWaterLoop = `for (var rayIndex = 0u; rayIndex < rayCount; rayIndex++) {
    let transmitted = rayIndex == 1u;
    let direction = select(reflectedDirection, transmittedDirection, transmitted);
    let inWater = select(exiting, !exiting, transmitted);
    let weight = select(fresnel, 1.0 - fresnel, transmitted);`;

const expectedWaterTail = '\n  }\n  if (exiting) { color *= waterAttenuation(hit.t); }\n  return vec4f(color, hit.t);\n';

function generateDirectContinuations(source, { primaryWater = true } = {}) {
  const proPrimarySkyMiss = typeof source === 'string' && source.includes('fn getPrimarySkyColorFromProMiss(');
  if (typeof primaryWater !== 'boolean') throw new TypeError('primaryWater must be boolean');
  if (typeof source !== 'string' || !source) throw new Error('Direct WGSL source is required');
  if (/@group\(2\)/.test(source) || /DirectContinuation/.test(source)) throw new Error('Stage ABI name/binding collision');
  if (normalizePolicy(functionRange(source, 'shadeHit').text) !== normalizePolicy(expectedShadeHit)) {
    throw new Error('Direct shadeHit policy changed');
  }
  if (normalizePolicy(functionRange(source, 'directMain').text) !== normalizePolicy(expectedDirectMain)) {
    throw new Error('Direct entry policy changed');
  }

  const water = functionRange(source, 'composeWaterColor').text;
  const waterBody = water.slice(water.indexOf('{') + 1, -1);
  const [waterPrefix, waterRest] = splitOnce(waterBody, '  var color = vec3f(0.0);');
  const [waterLoop, waterTail] = splitOnce(waterRest, '    color += weight * waterSecondaryColor(pos, direction, inWater);');
  if (normalizePolicy(waterLoop) !== normalizePolicy(expectedWaterLoop)) throw new Error('Direct water weighting policy changed');
  if (waterTail.replace(/\r/g, '') !== expectedWaterTail) throw new Error('Direct water composition changed');
  glassHelpers().assertWaterSecondaryTransportPolicy(source, 'Direct');

  const entry = functionRange(source, 'directMain');
  const hitFields = structFields(source, 'Hit');
  const types = { f32: { size: 4, alignment: 4 }, vec2f: { size: 8, alignment: 8 }, vec3f: { size: 12, alignment: 16 }, vec4f: { size: 16, alignment: 16 } };
  const hitLayout = layout(hitFields, types);
  types.Hit = hitLayout;

  const leafFields = [
    { name: 'ro', type: 'vec3f' }, { name: 'rd', type: 'vec3f' }, { name: 'hit', type: 'Hit' },
    ...['inWater', 'waterPath', 'status', 'solarVisibility'].map(name => ({ name, type: 'f32' })),
    { name: 'color', type: 'vec3f' },
    { name: 'weight', type: 'f32' },
  ];
  const parentFields = [
    ...['exiting', 'fresnel', 'rayCount'].map(name => ({ name, type: 'f32' })),
    { name: 'leaves', type: 'array<DirectContinuationLeaf, 4>' },
  ];
  const baseFields = [
    ...['modeSky', 'modeRing', 'modeWater', 'modeOrdinary'].map(name => ({ name, type: 'f32' })),
    { name: 'camPos', type: 'vec3f' }, { name: 'rd', type: 'vec3f' },
    { name: 'primaryHit', type: 'Hit' }, { name: 'preparedColor', type: 'vec3f' },
  ];
  const pixelFields = [
    { name: 'base', type: 'DirectStageBase' },
    { name: 'parent', type: 'DirectContinuationParent' },
  ];
  const leafLayout = layout(leafFields, types);
  types['array<DirectContinuationLeaf, 4>'] = { size: leafLayout.stride * 4, alignment: leafLayout.alignment };
  const parentLayout = layout(parentFields, types);
  types.DirectContinuationParent = parentLayout;
  const baseLayout = layout(baseFields, types);
  types.DirectStageBase = baseLayout;
  const pixelLayout = layout(pixelFields, types);

  const helpers = `
fn directPackWaterLeaf(geo: WaterSecondaryLeaf) -> DirectContinuationLeaf {
  var leaf: DirectContinuationLeaf;
  leaf.ro = geo.ro;
  leaf.rd = geo.rd;
  leaf.hit = geo.hit;
  leaf.inWater = 0.0;
  leaf.waterPath = geo.waterPath;
  leaf.status = f32(geo.status);
  leaf.weight = geo.weight;
  return leaf;
}

fn directStagePrepare(camPos: vec3f, rd: vec3f, hit: Hit) -> DirectContinuationPixel {
  var pixel: DirectContinuationPixel;
  pixel.base.camPos = camPos;
  pixel.base.rd = rd;
  pixel.base.primaryHit = hit;
  pixel.base.modeSky = 0.0;
  pixel.base.modeRing = 0.0;
  pixel.base.modeWater = 0.0;
  pixel.base.modeOrdinary = 0.0;
  pixel.base.preparedColor = vec3f(0.0);
  pixel.parent.exiting = 0.0;
  pixel.parent.fresnel = 0.0;
  pixel.parent.rayCount = 0.0;
  if (hit.t < 0.0) {
    pixel.base.modeSky = 1.0;
    pixel.base.preparedColor = ${proPrimarySkyMiss ? 'getPrimarySkyColorFromProMiss(rd)' : 'getPrimarySkyColor(rd)'};
    return pixel;
  }
${primaryWater ? `  if (hit.isWater > 0.5) {
    pixel.base.modeWater = 1.0;
    var parent: DirectContinuationParent;
    let ro = camPos;${waterPrefix}
    parent.exiting = select(0.0, 1.0, exiting);
    parent.fresnel = fresnel;
    parent.rayCount = f32(rayCount);${waterLoop}
      let expansion = traceWaterSecondaryGeometry(pos, direction, inWater);
      parent.leaves[rayIndex * 2u + 0u] = directPackWaterLeaf(expansion.leaves[0]);
      parent.leaves[rayIndex * 2u + 1u] = directPackWaterLeaf(expansion.leaves[1]);
    }
    pixel.parent = parent;
    return pixel;
  }
` : ''}  if (hit.isRing > 0.5) {
    pixel.base.modeRing = 1.0;
    pixel.base.preparedColor = hit.color;
    return pixel;
  }
  pixel.base.modeOrdinary = 1.0;
  var leaf: DirectContinuationLeaf;
  leaf.ro = camPos;
  leaf.rd = rd;
  leaf.hit = hit;
  leaf.inWater = 0.0;
  leaf.waterPath = 0.0;
  leaf.status = f32(WATER_SEC_OPAQUE);
  leaf.weight = 1.0;
  pixel.parent.rayCount = 1.0;
  pixel.parent.leaves[0] = leaf;
  return pixel;
}

fn directLightLeaf(leaf: DirectContinuationLeaf, waterMode: bool) -> vec3f {
  if (waterMode) {
    if (leaf.status == f32(WATER_SEC_SKY)) {
      return getSkyColor(leaf.rd) * waterAttenuation(leaf.waterPath);
    }
    if (!(leaf.status == f32(WATER_SEC_OPAQUE))) { return vec3f(0.0); }
  } else {
    if (leaf.hit.t < 0.0) { return getSkyColor(leaf.rd); }
  }
  var color = shadeInternal(leaf.ro, leaf.rd, leaf.hit, 1.0, 1.0);
  if (waterMode) { color *= waterAttenuation(leaf.waterPath); }
  return color;
}

fn directStageLight(input: DirectContinuationPixel) -> DirectContinuationPixel {
  var pixel = input;
  if (pixel.base.modeSky > 0.5 || pixel.base.modeRing > 0.5) { return pixel; }
  var parent = pixel.parent;
  let waterMode = pixel.base.modeWater > 0.5;
  let leafCount = select(1u, u32(parent.rayCount) * 2u, waterMode);
  for (var leafIndex = 0u; leafIndex < leafCount; leafIndex++) {
    parent.leaves[leafIndex].color = directLightLeaf(parent.leaves[leafIndex], waterMode);
  }
  pixel.parent = parent;
  return pixel;
}

fn directWaterStatusColor(status: f32) -> vec3f {
  if (status == f32(WATER_SEC_OPAQUE)) { return vec3f(0.0, 1.0, 0.0); }
  if (status == f32(WATER_SEC_SKY)) { return vec3f(0.0, 0.5, 1.0); }
  if (status == f32(WATER_SEC_EXHAUSTED)) { return vec3f(1.0, 0.25, 0.0); }
  if (status == f32(WATER_SEC_UNSUPPORTED)) { return vec3f(1.0, 0.0, 1.0); }
  return vec3f(0.0);
}

fn directWaterLaunchWrongMedium(pos: vec3f, direction: vec3f, inWater: bool) -> f32 {
  let launch = waterSecondaryLaunch(pos, inWater);
  if (launch.w < 0.5) { return 1.0; }
  let local = waterLocal(launch.xyz);
  let residual = local.y - waterSurface[3] - waterWaveSample(local.xz).x;
  // Exact sign witness, not a correction to launch geometry or a tolerance gate.
  return select(0.0, 1.0, (inWater && residual >= 0.0) || (!inWater && residual <= 0.0));
}

fn directWaterDiagnostics(pixel: DirectContinuationPixel) -> vec3f {
  let parent = pixel.parent;
  if (waterSurface[2] == 1.0) {
    var color = vec3f(0.0);
    for (var rayIndex = 0u; rayIndex < u32(parent.rayCount); rayIndex++) {
      let weight = select(parent.fresnel, 1.0 - parent.fresnel, rayIndex == 1u);
      for (var terminal = 0u; terminal < 2u; terminal++) {
        let leaf = parent.leaves[rayIndex * 2u + terminal];
        color += weight * leaf.weight * directWaterStatusColor(leaf.status);
      }
    }
    return color;
  }
  var reflected: vec3f;
  var transmitted: vec3f;
  var fresnel: f32;
  var exiting: bool;
  let hasTransmission = waterSecondaryDielectric(pixel.base.rd, pixel.base.primaryHit.normal,
    waterSurface[6], &reflected, &transmitted, &fresnel, &exiting);
  let pos = pixel.base.camPos + pixel.base.rd * pixel.base.primaryHit.t;
  let reflectBad = directWaterLaunchWrongMedium(pos, reflected, exiting);
  var transmitBad = 0.0;
  if (hasTransmission) { transmitBad = directWaterLaunchWrongMedium(pos, transmitted, !exiting); }
  // Red = transmission starts on wrong side, blue = reflection, green = both correct.
  return vec3f(transmitBad, (1.0 - reflectBad) * (1.0 - transmitBad), reflectBad);
}

fn directStageCompose(pixel: DirectContinuationPixel) -> vec3f {
  var color = pixel.base.preparedColor;
  if (pixel.base.modeWater > 0.5) {
    if (waterSurface[2] > 0.5) { return directWaterDiagnostics(pixel); }
    color = vec3f(0.0);
    let parent = pixel.parent;
    for (var rayIndex = 0u; rayIndex < u32(parent.rayCount); rayIndex++) {
      let weight = select(parent.fresnel, 1.0 - parent.fresnel, rayIndex == 1u);
      for (var terminal = 0u; terminal < 2u; terminal++) {
        let leaf = parent.leaves[rayIndex * 2u + terminal];
        color += weight * leaf.weight * leaf.color;
      }
    }
    if (parent.exiting > 0.5) { color *= waterAttenuation(pixel.base.primaryHit.t); }
  } else if (pixel.base.modeOrdinary > 0.5) {
    color = pixel.parent.leaves[0].color;
  }
  return attenuatePrimaryWater(pixel.base.camPos, pixel.base.primaryHit, color);
}
`;

  const records = declaration('DirectContinuationLeaf', leafFields)
    + declaration('DirectContinuationParent', parentFields)
    + declaration('DirectStageBase', baseFields)
    + declaration('DirectContinuationPixel', pixelFields);

  const bounds = '  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }';
  const recordIndexLine = '  let recordIndex = u32(pixel.y) * dims.x + u32(pixel.x);';
  const guard = `${recordIndexLine}
  if (recordIndex >= arrayLength(&directStageRecords)) { return; }`;
  splitOnce(entry.text, bounds);
  splitOnce(entry.text, 'textureStore(litColor, pixel, vec4f(lit, 1.0));');

  const entryPrefix = entry.text.slice(0, entry.text.indexOf(bounds) + bounds.length) + '\n' + guard;
  const sharedLoad = `${entryPrefix}
  let baseUv = proScreenUv(pixel, dims);
  let hit = loadPrimaryHit(pixel);
  let camPos = uCamPos();
  let rd = proCameraRay(baseUv, vec2f(0.0), 0.0);
`;

  const prepareMain = `${sharedLoad}  let prepared = directStagePrepare(camPos, rd, hit);
  directStageRecords[recordIndex].base = prepared.base;
  if (prepared.base.modeWater > 0.5) {
    // Naga 24 HLSL cannot lower aggregate stores containing arrays of structs.
    directStageRecords[recordIndex].parent.exiting = prepared.parent.exiting;
    directStageRecords[recordIndex].parent.fresnel = prepared.parent.fresnel;
    directStageRecords[recordIndex].parent.rayCount = prepared.parent.rayCount;
${Array.from({ length: 4 }, (_, i) => `    directStageRecords[recordIndex].parent.leaves[${i}] = prepared.parent.leaves[${i}];`).join('\n')}
  } else if (prepared.base.modeOrdinary > 0.5) {
    // Lighting evaluates rayCount even in select's unused water operand.
    directStageRecords[recordIndex].parent.rayCount = prepared.parent.rayCount;
    directStageRecords[recordIndex].parent.leaves[0] = prepared.parent.leaves[0];
  }
}`;

  const lightMain = `${entryPrefix}
  if (directStageRecords[recordIndex].base.modeSky > 0.5 || directStageRecords[recordIndex].base.modeRing > 0.5) { return; }
  let waterMode = directStageRecords[recordIndex].base.modeWater > 0.5;
  let leafCount = select(1u, u32(directStageRecords[recordIndex].parent.rayCount) * 2u, waterMode);
  for (var leafIndex = 0u; leafIndex < leafCount; leafIndex++) {
    let leaf = directStageRecords[recordIndex].parent.leaves[leafIndex];
    directStageRecords[recordIndex].parent.leaves[leafIndex].color = directLightLeaf(leaf, waterMode);
  }
}`;

  const composeMain = `${entryPrefix}
  var lit = directStageRecords[recordIndex].base.preparedColor;
  if (directStageRecords[recordIndex].base.modeWater > 0.5) {
    lit = directStageCompose(directStageRecords[recordIndex]);
  } else {
    if (directStageRecords[recordIndex].base.modeOrdinary > 0.5) {
      lit = directStageRecords[recordIndex].parent.leaves[0].color;
    }
    lit = attenuatePrimaryWater(directStageRecords[recordIndex].base.camPos,
      directStageRecords[recordIndex].base.primaryHit, lit);
  }
  textureStore(litColor, pixel, vec4f(lit, 1.0));
}`;

  const prefix = source.slice(0, entry.start);
  const entryAttributes = '@compute @workgroup_size(8, 8)\n';
  if (!prefix.endsWith(entryAttributes)) throw new Error('Direct entry attributes changed');
  const shaderPrefix = prefix.slice(0, -entryAttributes.length);
  const suffix = source.slice(entry.end);
  const stage = (access, main) => shaderPrefix
    + records
    + `@group(2) @binding(0) var<storage, ${access}> directStageRecords: array<DirectContinuationPixel>;\n`
    + helpers + entryAttributes + main + suffix;

  const files = {
    'direct-prepare.wgsl': stage('read_write', prepareMain),
    'direct-lighting.wgsl': stage('read_write', lightMain),
    'direct-compose.wgsl': stage('read', composeMain),
  };

  // Fail closed: prepare must not assign through let-bound color or mutate fn args.
  for (const [name, wgsl] of Object.entries(files)) {
    if (/fn\s+\w+\([^)]*\bvar\s+\w+/.test(wgsl)) throw new Error(`Mutable function args in ${name}`);
    const prepareFn = functionRange(wgsl, 'directStagePrepare').text;
    if (/let\s+color\s*=/.test(prepareFn) && /color\s*=/.test(prepareFn.replace(/let\s+color\s*=[^;]+;/, ''))) {
      throw new Error('Assigning through let in prepare');
    }
  }

  const manifest = {
    diagnosticOnly: true,
    primaryWater,
    entryPoint: 'directMain',
    workgroupSize: [8, 8, 1],
    binding: { group: 2, binding: 0, prepare: 'read_write', lighting: 'read_write', compose: 'read' },
    stages: Object.keys(files),
    stageOrder: ['prepare', 'lighting', 'compose'],
    retainedResourceGroups: [0, 1],
    layouts: {
      Hit: hitLayout,
      DirectContinuationLeaf: leafLayout,
      DirectContinuationParent: parentLayout,
      DirectStageBase: baseLayout,
      DirectContinuationPixel: pixelLayout,
    },
    bytesPerPixel: pixelLayout.stride,
    memoryExamples: [[128, 128], [1920, 1080]].map(([width, height]) => ({
      width, height, bytes: width * height * pixelLayout.stride, MiB: width * height * pixelLayout.stride / 1048576,
    })),
    execution: 'prepare -> lighting -> compose; identical scene/uniform snapshot and proPixelCoord mapping. Capacity guard returns without output on undersized buffers.',
    limitations: [
      'Full-frame storage is unsuitable; production requires bounded tiles/worklists.',
      'No GPU image/equivalence or compile-time acceptance. One shadeInternal site shades ordinary and water leaves with main=player=1.',
    ],
  };
  return { files, manifest, helpersWGSL: helpers };
}

function createTiledDirectTransport(base) {
  return window.EngineShaderChunks.webgpuRay.createTiledTransport(base,
    ['direct-prepare.wgsl', 'direct-lighting.wgsl', 'direct-compose.wgsl'], 'direct');
}

function compactOpaqueDirectTransport(graph, { primarySkyDeferred = false } = {}) {
  if (typeof primarySkyDeferred !== 'boolean') throw TypeError('primarySkyDeferred must be boolean');
  const files = graph?.files;
  const proPrimarySkyMiss = files?.['direct-prepare.wgsl']?.includes('fn getPrimarySkyColorFromProMiss(');
  const names = ['direct-prepare.wgsl', 'direct-lighting.wgsl', 'direct-solar-visibility.wgsl',
    'direct-solar-lighting.wgsl', 'direct-compose.wgsl'];
  if (!files || Object.keys(files).join() !== names.join() || graph.manifest?.entryPoint !== 'directMain'
    || graph.manifest?.bytesPerPixel !== 816 || graph.manifest?.primaryWater !== false || !graph.manifest?.tileABI) {
    throw new Error('Expected tiled five-stage Direct graph for opaque compaction');
  }
  const prepare = functionRange(files[names[0]], 'directMain').text;
  const marker = '  let prepared = directStagePrepare(camPos, rd, hit);';
  const [load] = splitOnce(prepare, marker);
  const ordinary = '  if (hit.t < 0.0 || hit.isRing > 0.5) { return; }\n';
  const bodies = [
    `  var color = vec3f(0.0);
  if (hit.t < 0.0) { color = ${primarySkyDeferred ? 'vec3f(0.0)' : proPrimarySkyMiss ? 'getPrimarySkyColorFromProMiss(rd)' : 'getPrimarySkyColor(rd)'}; }
  else if (hit.isRing > 0.5) { color = hit.color; }
  directStageRecords[recordIndex] = DirectCompactPixel(color, 1.0);`,
    ordinary + '  directStageRecords[recordIndex].color = shadeLocalInternal(camPos, rd, hit, 1.0, 1.0);',
    ordinary + '  directStageRecords[recordIndex].solarVisibility = shadeSolarVisibility(camPos, rd, hit, 1.0);',
    ordinary + `  let prior = directStageRecords[recordIndex];
  directStageRecords[recordIndex].color = shadeSolarInternal(camPos, rd, hit, 1.0, 1.0, prior.color, prior.solarVisibility);`,
    `  let lit = attenuatePrimaryWater(camPos, hit, directStageRecords[recordIndex].color);
  textureStore(litColor, pixel, vec4f(lit, 1.0));`,
  ];
  const compact = declaration('DirectCompactPixel', [
    { name: 'color', type: 'vec3f' }, { name: 'solarVisibility', type: 'f32' },
  ]);
  const output = {};
  for (let i = 0; i < names.length; i++) {
    const source = files[names[i]], main = functionRange(source, 'directMain').text;
    const binding = `var<storage, ${i === 4 ? 'read' : 'read_write'}> directStageRecords: array<DirectContinuationPixel>;`;
    splitOnce(source, binding);
    splitOnce(source, main);
    output[names[i]] = compact + source.replace(binding, binding.replace('DirectContinuationPixel', 'DirectCompactPixel'))
      .replace(main, load + bodies[i] + '\n}');
  }
  const types = { vec3f: { size: 12, alignment: 16 }, f32: { size: 4, alignment: 4 } };
  const compactLayout = layout([{ name: 'color', type: 'vec3f' }, { name: 'solarVisibility', type: 'f32' }], types);
  return { ...graph, files: output, manifest: { ...graph.manifest,
    recordType: 'DirectCompactPixel', primarySkyDeferred, bytesPerPixel: compactLayout.stride,
    layouts: { ...graph.manifest.layouts, DirectCompactPixel: compactLayout },
    memoryExamples: graph.manifest.memoryExamples.map(({ width, height }) => ({ width, height,
      bytes: width * height * compactLayout.stride, MiB: width * height * compactLayout.stride / 1048576 })),
    execution: 'For each tile: prepare -> local -> solar visibility -> solar color -> compose; immutable primary Gbuffer reloaded per stage, one compact color/visibility record. No primary water topology.',
  } };
}

// Optional camera specialization AFTER ordinary stage splitting/compaction.
// Default builders stay byte-identical; sampled hits require matching ray transport.
function createApertureDirectTransport(graph) {
  const names = ['direct-prepare.wgsl', 'direct-lighting.wgsl', 'direct-solar-visibility.wgsl',
    'direct-solar-lighting.wgsl', 'direct-compose.wgsl'];
  if (!graph?.files || Object.keys(graph.files).join() !== names.join()
      || graph.manifest?.bytesPerPixel !== 16 || graph.manifest?.recordType !== 'DirectCompactPixel'
      || graph.manifest?.primaryWater !== false || graph.manifest?.primarySkyDeferred !== false
      || graph.manifest?.tileABI?.group !== 2 || graph.manifest?.tileABI?.binding !== 1) {
    throw Error('Aperture Direct requires a complete nondeferred dry compact tiled graph');
  }
  const common = window.EngineShaderChunks.webgpuRay.createRayProGBufferCommonWGSL();
  const canonicalRay = functionRange(common, 'proCameraRay').text;
  const canonicalOrigin = functionRange(common, 'proCameraPos').text;
  const getter = 'fn uCamPos() -> vec3f { return u.camPosFov.xyz; }';
  const helpers = `
@group(3) @binding(0) var<uniform> apertureSample: vec4f;
@group(3) @binding(1) var apertureDemand: texture_2d<u32>;
fn apertureDirectOpticalOn() -> f32 {
  return select(0.0, 1.0, any(apertureSample.xy != vec2f(0.0)));
}
${getter.replace('fn uCamPos(', 'fn aperturePinholeCamPos(')}
${canonicalOrigin.replace('fn proCameraPos(', 'fn apertureDirectOrigin(').replaceAll('uCamPos()', 'aperturePinholeCamPos()')}
fn apertureDirectCameraPos() -> vec3f {
  return apertureDirectOrigin(vec2f(0.0), apertureSample.xy, apertureDirectOpticalOn());
}
fn apertureDirectSelected(gid: vec3u) -> bool {
  if (gid.z != 0u || apertureSample.z != 1.0 || apertureSample.w != 0.0 ||
      !(dot(apertureSample.xy, apertureSample.xy) <= 1.0) ||
      !(uAperture() > 0.0001) || !(uFocusDist() > 0.0)) { return false; }
  let viewSize = vec2u(uResolution());
  if (any(glassTile.origin >= viewSize) || any(gid.xy >= glassTile.extent) ||
      any(gid.xy >= viewSize - glassTile.origin) ||
      any(textureDimensions(apertureDemand) != (viewSize + 7u) / 8u)) { return false; }
  let local = glassTile.origin + gid.xy;
  return (textureLoad(apertureDemand, vec2i(local / 8u), 0).r & 1u) != 0u;
}
`;
  const files = {};
  for (const name of names) {
    let code = graph.files[name];
    if (/@group\(3\)/.test(code) || /apertureDirect|aperturePinholeCamPos|apertureSample|apertureDemand/.test(code))
      throw Error('Aperture Direct ABI/name collision');
    const originalGetter = functionRange(code, 'uCamPos').text;
    const originalRay = functionRange(code, 'proCameraRay').text;
    if (normalizePolicy(originalGetter) !== normalizePolicy(getter)
        || normalizePolicy(originalRay) !== normalizePolicy(canonicalRay))
      throw Error('Canonical camera policy changed; requalify aperture transport');
    // Keep precision anchors paired with nominal frame metadata. Only camera
    // legs move to the lens point; changing uCamPos globally corrupts rebasing.
    const cameraLegs = new Set(['integrateAtmosphereSegment', 'sunVisibilityFromCamera',
      'sunVisibilityFromScene', 'getSkyColorInternal', 'getPrimarySkyColorFromProMiss']);
    const anchors = new Set(['uCamPos', 'proCameraRay', 'intersectGravityBodyShellRange',
      'heightAboveGravityBody', 'orbitalLocalPoint', 'globalReliefRadialAltitude',
      'globalReliefDirection', 'directMain']);
    const masked = window.EngineWgslModuleSelector.maskStageComments(code);
    for (const match of masked.matchAll(/\bfn\s+(\w+)\s*\(/g)) {
      const body = functionRange(code, match[1]).text;
      if (!body.includes('uCamPos()')) continue;
      if (cameraLegs.has(match[1])) code = code.replace(body, body.replaceAll('uCamPos()', 'apertureDirectCameraPos()'));
      else if (!anchors.has(match[1])) throw Error(`Unaudited camera-origin consumer: ${match[1]}`);
    }
    const entry = functionRange(code, 'directMain').text;
    const cameraCall = 'proCameraRay(baseUv, vec2f(0.0), 0.0)';
    splitOnce(entry, cameraCall);
    const open = entry.indexOf('{') + 1;
    splitOnce(entry, 'let camPos = uCamPos();');
    const selected = entry.slice(0, open) + '\n  if (!apertureDirectSelected(gid)) { return; }'
      + entry.slice(open).replace(cameraCall, 'proCameraRay(baseUv, apertureSample.xy, apertureDirectOpticalOn())')
        .replace('let camPos = uCamPos();', 'let camPos = apertureDirectCameraPos();');
    code = helpers + code.replace(entry, selected);
    const select = window.EngineWgslModuleSelector?.selectStageModuleSource;
    if (typeof select !== 'function') throw Error('Shared module selector required');
    files[name] = select(code, 'directMain');
  }
  return { ...graph, files, manifest: { ...graph.manifest,
    apertureSampleABI: { group: 3, binding: 0, bytes: 16, fields: ['lensX', 'lensY', 'enabled', 'reservedZero'] },
    apertureDemandABI: { group: 3, binding: 1, format: 'r32uint', tileSize: 8, viewLocal: true, bit: 0 },
    execution: graph.manifest.execution + ' Same immutable aperture packet/demand as optical visibility; all five stages must complete before consumption.',
    limitations: [...graph.manifest.limitations,
      'Optional dry optical Direct only: no ordinary owner, automatic demand, reflections, indirect, late-raster optical visibility or final DOF integration.',
      'Primary-sky deferral is rejected until a matching optical atmosphere owner exists.'],
  } };
}

window.EngineDirectTransportBuilder = Object.freeze({
  functionRange, layout, declaration, generateDirectContinuations, createTiledDirectTransport, compactOpaqueDirectTransport,
  createApertureDirectTransport,
});
})();
