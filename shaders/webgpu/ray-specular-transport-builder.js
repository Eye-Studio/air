/** Pure WGSL specular continuation assembly. Hosts provide canonical specular source and own resources. */
(function () {
const { functionRange, structFields, layout, declaration, selectStageHelperSource, removeStageWrappers } = window.EngineGlassTransportBuilder;

function splitOnce(text, marker) {
  const i = text.indexOf(marker);
  if (i < 0 || text.indexOf(marker, i + marker.length) >= 0) throw new Error(`Specular continuation policy changed: ${marker}`);
  return [text.slice(0, i), text.slice(i + marker.length)];
}

const normalizePolicy = text => text.replace(/\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g, '').replace(/\s+/g, '');

const expectedOpaqueReflection = `fn opaqueReflectionHitColor(ro: vec3f, rd: vec3f, hit: Hit, useShaded: f32, useApprox: f32) -> vec3f {
  if (hit.t < 0.0) {
    return getSkyColor(rd);
  }
  if (!(useShaded > 0.5)) { return hit.color; }
  let mainShadows = select(u.flags1.z, 0.0, hit.isGravityBody > 0.5 || useApprox > 0.5);
  return shadeInternal(ro, rd, hit, mainShadows, u.flags1.z);
}`;

const expectedReflectionHit = `fn reflectionHitColor(ro: vec3f, rd: vec3f, hit: Hit, useShaded: f32, useApprox: f32) -> vec3f {
  if (hit.isWater > 0.5) { return composeWaterColor(ro, rd, hit).rgb; }
  let color = opaqueReflectionHitColor(ro, rd, hit, useShaded, useApprox);
  return attenuatePrimaryWater(ro, hit, color);
}`;

const traceMarker = '  let h2 = traceScene(reflOrigin, reflDir);';
const reflMarker = '  let reflColor = attenuatePrimaryWater(camPos, hit,\n    reflectionHitColor(reflOrigin, reflDir, h2, u.flags1.z, 0.0));';

function generateSpecularContinuations(source, { primaryWater = true } = {}) {
  if (typeof primaryWater !== 'boolean') throw new TypeError('primaryWater must be boolean');
  if (typeof source !== 'string' || !source) throw new Error('Specular WGSL source is required');
  if (/@group\(2\)/.test(source) || /SpecularContinuation/.test(source)) throw new Error('Stage ABI name/binding collision');
  if (normalizePolicy(functionRange(source, 'opaqueReflectionHitColor').text) !== normalizePolicy(expectedOpaqueReflection)) {
    throw new Error('Specular opaque reflection policy changed');
  }
  if (normalizePolicy(functionRange(source, 'reflectionHitColor').text) !== normalizePolicy(expectedReflectionHit)) {
    throw new Error('Specular reflection hit policy changed');
  }

  const shadeHitPolicy = 'fn shadeHit(ro: vec3f, rd: vec3f, hit: Hit) -> vec3f { return shadeInternal(ro, rd, hit, 1.0, 1.0); }';
  if (normalizePolicy(functionRange(source, 'shadeHit').text) !== normalizePolicy(shadeHitPolicy)) throw new Error('Specular water lighting policy changed');
  const apply = functionRange(source, 'applySpecularReflection');
  const entry = functionRange(source, 'specularMain');
  const hitFields = structFields(source, 'Hit');
  const types = { f32: { size: 4, alignment: 4 }, vec2f: { size: 8, alignment: 8 }, vec3f: { size: 12, alignment: 16 }, vec4f: { size: 16, alignment: 16 } };
  const hitLayout = layout(hitFields, types);
  types.Hit = hitLayout;

  const baseFields = [
    { name: 'applyReflection', type: 'f32' }, { name: 'reflectionFade', type: 'f32' },
    { name: 'mixFactor', type: 'f32' }, { name: 'useShaded', type: 'f32' },
    { name: 'camPos', type: 'vec3f' }, { name: 'rd', type: 'vec3f' },
    { name: 'reflOrigin', type: 'vec3f' }, { name: 'reflDir', type: 'vec3f' },
    { name: 'primaryHit', type: 'Hit' }, { name: 'baseColor', type: 'vec3f' },
  ];
  const leafFields = [
    { name: 'ro', type: 'vec3f' }, { name: 'rd', type: 'vec3f' }, { name: 'hit', type: 'Hit' },
    ...['useShaded', 'useApprox', 'inWater', 'waterPath', 'status'].map(name => ({ name, type: 'f32' })),
    { name: 'color', type: 'vec3f' },
    { name: 'weight', type: 'f32' },
  ];
  const parentFields = [
    { name: 'reflected', type: 'Hit' },
    ...['waterMode', 'exiting', 'fresnel', 'rayCount'].map(name => ({ name, type: 'f32' })),
    { name: 'leaves', type: 'array<SpecularContinuationLeaf, 4>' },
  ];
  const pixelFields = [
    { name: 'isSpecular', type: 'f32' }, { name: 'usePassThrough', type: 'f32' },
    { name: 'atmosphereDist', type: 'f32' }, { name: 'pad', type: 'f32' },
    { name: 'base', type: 'SpecularStageBase' }, { name: 'parent', type: 'SpecularContinuationParent' },
  ];
  const baseLayout = layout(baseFields, types);
  types.SpecularStageBase = baseLayout;
  const leafLayout = layout(leafFields, types);
  types['array<SpecularContinuationLeaf, 4>'] = { size: leafLayout.stride * 4, alignment: leafLayout.alignment };
  const parentLayout = layout(parentFields, types);
  types.SpecularContinuationParent = parentLayout;
  const pixelLayout = layout(pixelFields, types);

  const applyBody = apply.text.slice(apply.text.indexOf('{') + 1, -1);
  const [prepareBody, afterTrace] = splitOnce(applyBody, traceMarker);
  const [betweenTraceAndShade, composeBody] = splitOnce(afterTrace, reflMarker);
  if (betweenTraceAndShade.replace(/\r/g, '') !== '\n') throw new Error('Specular trace/shade boundary changed');
  const expectedComposeTail = `\n  let mixFactor = reflectionMixFactor(hit, rd);\n  return mix(baseColor, reflColor, mixFactor * 0.9 * reflectionFade);\n`;
  if (composeBody.replace(/\r/g, '') !== expectedComposeTail) throw new Error('Specular apply mix policy changed');

  const prepareFn = `fn specularStagePrepare(camPos: vec3f, rd: vec3f, hit: Hit, baseColor: vec3f) -> SpecularStageBase {
  var record: SpecularStageBase;
  record.baseColor = baseColor;
  record.primaryHit = hit;
  record.camPos = camPos;
  record.rd = rd;
  record.applyReflection = 0.0;
  record.useShaded = u.flags1.z;
  record.mixFactor = reflectionMixFactor(hit, rd);${prepareBody.replace(/return baseColor;/g, 'return record;')}
  record.reflDir = reflDir;
  record.reflOrigin = reflOrigin;
  record.reflectionFade = reflectionFade;
  record.applyReflection = 1.0;
  return record;
}
`;

  const water = functionRange(source, 'composeWaterColor').text;
  const waterBody = water.slice(water.indexOf('{') + 1, -1);
  const [waterPrefix, waterRest] = splitOnce(waterBody, '  var color = vec3f(0.0);');
  const [waterLoop, waterTail] = splitOnce(waterRest, '    color += weight * waterSecondaryColor(pos, direction, inWater);');
  const { assertWaterSecondaryTransportPolicy, expectedWaterLoop } = window.EngineGlassTransportBuilder;
  if (normalizePolicy(waterLoop) !== normalizePolicy(expectedWaterLoop)) throw new Error('Specular water weighting policy changed');
  if (waterTail.replace(/\r/g, '') !== '\n  }\n  if (exiting) { color *= waterAttenuation(hit.t); }\n  return vec4f(color, hit.t);\n') throw new Error('Specular water composition changed');
  assertWaterSecondaryTransportPolicy(source, 'Specular');

  const helpers = `
fn specularPackWaterLeaf(geo: WaterSecondaryLeaf) -> SpecularContinuationLeaf {
  var leaf: SpecularContinuationLeaf;
  leaf.ro = geo.ro;
  leaf.rd = geo.rd;
  leaf.hit = geo.hit;
  leaf.useShaded = u.flags1.z;
  leaf.useApprox = 0.0;
  leaf.inWater = 0.0;
  leaf.waterPath = geo.waterPath;
  leaf.status = f32(geo.status);
  leaf.weight = geo.weight;
  return leaf;
}

fn specularStageExpand(input: SpecularContinuationPixel) -> SpecularContinuationPixel {
  var pixel = input;
  var parent: SpecularContinuationParent;
  let base = pixel.base;
  let h2 = traceScene(base.reflOrigin, base.reflDir);
  parent.reflected = h2;
  parent.rayCount = 1.0;
  if (h2.isWater > 0.5) {
    parent.waterMode = 1.0;
    let ro = base.reflOrigin;
    let rd = base.reflDir;
    let hit = h2;${waterPrefix}
    parent.exiting = select(0.0, 1.0, exiting);
    parent.fresnel = fresnel;
    parent.rayCount = f32(rayCount);${waterLoop}
      let expansion = traceWaterSecondaryGeometry(pos, direction, inWater);
      parent.leaves[rayIndex * 2u + 0u] = specularPackWaterLeaf(expansion.leaves[0]);
      parent.leaves[rayIndex * 2u + 1u] = specularPackWaterLeaf(expansion.leaves[1]);
    }
  } else {
    var leaf: SpecularContinuationLeaf;
    leaf.ro = base.reflOrigin;
    leaf.rd = base.reflDir;
    leaf.hit = h2;
    leaf.useShaded = base.useShaded;
    leaf.useApprox = 0.0;
    leaf.inWater = 0.0;
    leaf.waterPath = 0.0;
    leaf.status = f32(WATER_SEC_OPAQUE);
    leaf.weight = 1.0;
    parent.leaves[0] = leaf;
  }
  pixel.parent = parent;
  return pixel;
}

fn specularLightLeaf(leaf: SpecularContinuationLeaf, waterMode: bool) -> vec3f {
  var mainShadows = 1.0;
  var reflectionShadows = 1.0;
  if (waterMode) {
    if (leaf.status == f32(WATER_SEC_SKY)) {
      return getSkyColor(leaf.rd) * waterAttenuation(leaf.waterPath);
    }
    if (!(leaf.status == f32(WATER_SEC_OPAQUE))) { return vec3f(0.0); }
  } else {
    if (leaf.hit.t < 0.0) { return getSkyColor(leaf.rd); }
    if (!(leaf.useShaded > 0.5)) { return leaf.hit.color; }
    mainShadows = select(u.flags1.z, 0.0, leaf.hit.isGravityBody > 0.5 || leaf.useApprox > 0.5);
    reflectionShadows = u.flags1.z;
  }
  var color = shadeInternal(leaf.ro, leaf.rd, leaf.hit, mainShadows, reflectionShadows);
  if (waterMode) { color *= waterAttenuation(leaf.waterPath); }
  return color;
}

fn specularStageLight(input: SpecularContinuationPixel) -> SpecularContinuationPixel {
  var pixel = input;
  if (pixel.base.applyReflection < 0.5) { return pixel; }
  var parent = pixel.parent;
  let waterMode = parent.waterMode > 0.5;
  let leafCount = select(1u, u32(parent.rayCount) * 2u, waterMode);
  for (var leafIndex = 0u; leafIndex < leafCount; leafIndex++) {
    parent.leaves[leafIndex].color = specularLightLeaf(parent.leaves[leafIndex], waterMode);
  }
  pixel.parent = parent;
  return pixel;
}

fn specularStageReflectionColor(pixel: SpecularContinuationPixel) -> vec3f {
  let base = pixel.base;
  let parent = pixel.parent;
  var color = parent.leaves[0].color;
  if (parent.waterMode > 0.5) {
    color = vec3f(0.0);
    for (var rayIndex = 0u; rayIndex < u32(parent.rayCount); rayIndex++) {
      let weight = select(parent.fresnel, 1.0 - parent.fresnel, rayIndex == 1u);
      for (var terminal = 0u; terminal < 2u; terminal++) {
        let leaf = parent.leaves[rayIndex * 2u + terminal];
        color += weight * leaf.weight * leaf.color;
      }
    }
    if (parent.exiting > 0.5) { color *= waterAttenuation(parent.reflected.t); }
  } else {
    color = attenuatePrimaryWater(base.reflOrigin, parent.reflected, color);
  }
  return attenuatePrimaryWater(base.camPos, base.primaryHit, color);
}

fn specularStageMix(pixel: SpecularContinuationPixel) -> vec3f {
  let base = pixel.base;
  if (base.applyReflection < 0.5) { return base.baseColor; }
  let reflColor = specularStageReflectionColor(pixel);
  return mix(base.baseColor, reflColor, base.mixFactor * 0.9 * base.reflectionFade);
}
`;

  const wrapper = `fn applySpecularReflection(camPos: vec3f, rd: vec3f, uv: vec2f, hit: Hit, baseColor: vec3f) -> vec3f {
  var pixel: SpecularContinuationPixel;
  pixel.base = specularStagePrepare(camPos, rd, hit, baseColor);
  pixel.isSpecular = 1.0;
  pixel.usePassThrough = 0.0;
  pixel.atmosphereDist = hit.t;
  if (pixel.base.applyReflection > 0.5) {
    pixel = specularStageExpand(pixel);
    pixel = specularStageLight(pixel);
  }
  return specularStageMix(pixel);
}`;
  const common = source.slice(0, apply.start) + wrapper + source.slice(apply.end);
  const updatedEntry = functionRange(common, 'specularMain');

  const records = declaration('SpecularStageBase', baseFields)
    + declaration('SpecularContinuationLeaf', leafFields)
    + declaration('SpecularContinuationParent', parentFields)
    + declaration('SpecularContinuationPixel', pixelFields);

  const recordIndexLine = '  let recordIndex = u32(pixel.y) * dims.x + u32(pixel.x);';
  const guard = `${recordIndexLine}
  if (recordIndex >= arrayLength(&specularStageRecords)) { return; }`;
  const bounds = '  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }';
  splitOnce(entry.text, bounds);
  splitOnce(entry.text, '    color = applySpecularReflection(camPos, rd, baseUv, hit, lit);');
  splitOnce(entry.text, 'if (hit.t >= 0.0 && hit.isRing < 0.5 && hit.isWater < 0.5)');

  const entryPrefix = entry.text.slice(0, entry.text.indexOf('  let lit = textureLoad(litColor, pixel).rgb;'));
  const sharedPrefix = entryPrefix.replace(bounds, bounds + guard);
  const minimalPrefix = entry.text.slice(0, entry.text.indexOf(bounds) + bounds.length) + guard;
  const prepareMain = `${sharedPrefix}  let lit = textureLoad(litColor, pixel).rgb;
  var continuation: SpecularContinuationPixel;
  continuation.isSpecular = 0.0;
  continuation.usePassThrough = 0.0;
  continuation.atmosphereDist = hit.t;
  if (hit.t >= 0.0 && hit.isRing < 0.5 && hit.isWater < 0.5) {
    continuation.isSpecular = 1.0;
    continuation.base = specularStagePrepare(camPos, rd, hit, lit);
    continuation.atmosphereDist = hit.t;
  } else if (hit.t >= 0.0) {
    continuation.usePassThrough = 1.0;
    continuation.atmosphereDist = hit.t;
  }
${pixelFields.filter(field => field.name !== 'parent').map(field =>
    `  specularStageRecords[recordIndex].${field.name} = continuation.${field.name};`).join('\n')}
}`;

  const expandMain = `${minimalPrefix}  if (specularStageRecords[recordIndex].isSpecular < 0.5 || specularStageRecords[recordIndex].base.applyReflection < 0.5) { return; }
  let continuation = specularStageRecords[recordIndex];
  specularStageRecords[recordIndex] = specularStageExpand(continuation);
}`;

  // Four disjoint color owners, with eligibility checked before leaf loads.
  const lightMain = `${minimalPrefix}  if (gid.z >= 4u) { return; }
  if (specularStageRecords[recordIndex].isSpecular < 0.5 || specularStageRecords[recordIndex].base.applyReflection < 0.5) { return; }
  let waterMode = specularStageRecords[recordIndex].parent.waterMode > 0.5;
  let leafCount = select(1u, u32(specularStageRecords[recordIndex].parent.rayCount) * 2u, waterMode);
  let leafIndex = gid.z;
  if (leafIndex >= leafCount) { return; }
  let leaf = specularStageRecords[recordIndex].parent.leaves[leafIndex];
  specularStageRecords[recordIndex].parent.leaves[leafIndex].color = specularLightLeaf(leaf, waterMode);
}`;

  const composeMain = functionRange(common, 'specularMain').text
    .replace(bounds, bounds + guard)
    .replace('if (hit.t >= 0.0 && hit.isRing < 0.5 && hit.isWater < 0.5)', 'if (specularStageRecords[recordIndex].isSpecular > 0.5)')
    .replace('    color = applySpecularReflection(camPos, rd, baseUv, hit, lit);', '    color = specularStageMix(specularStageRecords[recordIndex]);')
    .replace('  } else if (hit.t >= 0.0) {', '  } else if (specularStageRecords[recordIndex].usePassThrough > 0.5) {');

  const prefix = common.slice(0, updatedEntry.start);
  const entryAttributes = '@compute @workgroup_size(8, 8)\n';
  if (!prefix.endsWith(entryAttributes)) throw new Error('Specular entry attributes changed');
  const fullPrefix = prefix.slice(0, -entryAttributes.length);
  const shaderPrefix = removeStageWrappers(fullPrefix, ['applyProEffectsReflect', 'applySpecularReflection']);
  const suffix = common.slice(updatedEntry.end);
  if (suffix.trim()) throw new Error('Specular entry suffix changed');
  const helperPool = prepareFn + helpers;
  const externalSource = shaderPrefix + records + '\nfn specularMain() {}';
  const stage = (access, main) => shaderPrefix
    + records
    + `@group(2) @binding(0) var<storage, ${access}> specularStageRecords: array<SpecularContinuationPixel>;\n`
    + selectStageHelperSource(helperPool, main, externalSource) + entryAttributes + main + suffix;

  const files = {
    'specular-prepare.wgsl': stage('read_write', prepareMain),
    'specular-expand.wgsl': stage('read_write', expandMain),
    'specular-lighting.wgsl': stage('read_write', lightMain),
    'specular-compose.wgsl': stage('read', composeMain),
  };

  const manifest = {
    diagnosticOnly: true,
    primaryWater,
    entryPoint: 'specularMain',
    workgroupSize: [8, 8, 1],
    binding: { group: 2, binding: 0, prepare: 'read_write', expand: 'read_write', lighting: 'read_write', compose: 'read' },
    stages: Object.keys(files),
    retainedResourceGroups: [0, 1],
    layouts: { Hit: hitLayout, SpecularStageBase: baseLayout, SpecularContinuationLeaf: leafLayout, SpecularContinuationParent: parentLayout, SpecularContinuationPixel: pixelLayout },
    bytesPerPixel: pixelLayout.stride,
    memoryExamples: [[128, 128], [1920, 1080]].map(([width, height]) => ({ width, height, bytes: width * height * pixelLayout.stride, MiB: width * height * pixelLayout.stride / 1048576 })),
    execution: 'prepare -> expand -> lighting -> compose; identical scene/uniform snapshot and proPixelCoord mapping. Capacity guard returns without output on undersized buffers.',
    limitations: ['Full-frame storage is unsuitable; production requires bounded tiles/worklists.', 'No GPU image/equivalence or compile-time acceptance. Uses opaqueReflectionHitColor, not glassOpaqueShade.'],
  };
  return { files, manifest, helpersWGSL: helpers };
}

  function createTiledSpecularTransport(base) {
    return window.EngineShaderChunks.webgpuRay.createTiledTransport(base,
      ['specular-prepare.wgsl', 'specular-expand.wgsl', 'specular-lighting.wgsl', 'specular-compose.wgsl'], 'specular');
  }

  function compactOpaqueSpecularTransport(graph) {
    const names = ['specular-prepare.wgsl', 'specular-expand.wgsl', 'specular-lighting.wgsl',
      'specular-solar-lighting.wgsl', 'specular-compose.wgsl'];
    if (!graph?.files || Object.keys(graph.files).join() !== names.join()
      || graph.manifest?.entryPoint !== 'specularMain' || graph.manifest.bytesPerPixel !== 1024
      || graph.manifest.primaryWater !== false || !graph.manifest.tileABI) {
      throw new Error('Expected tiled five-stage water-free Specular graph');
    }
    const fields = [
      ...['isSpecular', 'usePassThrough', 'atmosphereDist', 'pad'].map(name => ({ name, type: 'f32' })),
      { name: 'base', type: 'SpecularStageBase' }, { name: 'leaf', type: 'SpecularContinuationLeaf' },
    ];
    const compact = declaration('SpecularCompactPixel', fields);
    const compactLayout = layout(fields, { f32: { size: 4, alignment: 4 },
      SpecularStageBase: graph.manifest.layouts.SpecularStageBase,
      SpecularContinuationLeaf: graph.manifest.layouts.SpecularContinuationLeaf });
    const eligibility = '  if (specularStageRecords[recordIndex].isSpecular < 0.5 || specularStageRecords[recordIndex].base.applyReflection < 0.5) { return; }\n';
    const expand = functionRange(graph.files[names[1]], 'specularMain').text;
    const [prefix] = splitOnce(expand, eligibility);
    const opaqueLeaf = `    var leaf: SpecularContinuationLeaf;
    leaf.ro = base.reflOrigin;
    leaf.rd = base.reflDir;
    leaf.hit = h2;
    leaf.useShaded = base.useShaded;
    leaf.useApprox = 0.0;
    leaf.inWater = 0.0;
    leaf.waterPath = 0.0;
    leaf.status = f32(WATER_SEC_OPAQUE);
    leaf.weight = 1.0;`;
    const expansionPolicy = functionRange(graph.files[names[1]], 'specularStageExpand').text;
    splitOnce(expansionPolicy, opaqueLeaf);
    splitOnce(expansionPolicy, '  let h2 = traceScene(base.reflOrigin, base.reflDir);');
    splitOnce(functionRange(graph.files[names[4]], 'specularStageReflectionColor').text,
      `  } else {
    color = attenuatePrimaryWater(base.reflOrigin, parent.reflected, color);
  }
  return attenuatePrimaryWater(base.camPos, base.primaryHit, color);`);
    const mix = functionRange(graph.files[names[4]], 'specularStageMix').text
      .replace('fn specularStageMix(', 'fn specularCompactMix(')
      .replace('SpecularContinuationPixel', 'SpecularCompactPixel')
      .replace('specularStageReflectionColor(pixel)', 'specularCompactReflectionColor(pixel)');
    const helpers = `
fn specularCompactReflectionColor(pixel: SpecularCompactPixel) -> vec3f {
  let base = pixel.base;
  var color = pixel.leaf.color;
  color = attenuatePrimaryWater(base.reflOrigin, pixel.leaf.hit, color);
  return attenuatePrimaryWater(base.camPos, base.primaryHit, color);
}
${mix}
`;
    const prepare = functionRange(graph.files[names[0]], 'specularMain').text
      .replace('var continuation: SpecularContinuationPixel;', 'var continuation: SpecularCompactPixel;');
    const mains = [prepare,
      `${prefix}${eligibility}  let base = specularStageRecords[recordIndex].base;
  let h2 = traceScene(base.reflOrigin, base.reflDir);
${opaqueLeaf}
  specularStageRecords[recordIndex].leaf = leaf;
}`,
      ...['specularLightLeaf', 'specularSolarLight'].map(name => `${prefix}  if (gid.z >= 1u) { return; }
${eligibility}  let leaf = specularStageRecords[recordIndex].leaf;
  specularStageRecords[recordIndex].leaf.color = ${name}(leaf, false);
}`),
      functionRange(graph.files[names[4]], 'specularMain').text
        .replace('specularStageMix(specularStageRecords[recordIndex])', 'specularCompactMix(specularStageRecords[recordIndex])'),
    ];
    const files = {};
    for (let i = 0; i < names.length; i++) {
      const source = graph.files[names[i]], main = functionRange(source, 'specularMain').text;
      const binding = `@group(2) @binding(0) var<storage, ${i === 4 ? 'read' : 'read_write'}> specularStageRecords: array<SpecularContinuationPixel>;`;
      splitOnce(source, binding);
      files[names[i]] = source.replace(binding, compact + binding.replace('SpecularContinuationPixel', 'SpecularCompactPixel'))
        .replace(main, mains[i]) + (i === 4 ? helpers : '');
    }
    return { ...graph, files, manifest: { ...graph.manifest,
      recordType: 'SpecularCompactPixel', bytesPerPixel: compactLayout.stride,
      layouts: { ...graph.manifest.layouts, SpecularCompactPixel: compactLayout },
      memoryExamples: graph.manifest.memoryExamples.map(({ width, height }) => ({ width, height,
        bytes: width * height * compactLayout.stride, MiB: width * height * compactLayout.stride / 1048576 })),
      execution: 'Water-free Specular: same five tiled stages, one opaque leaf, unchanged local/solar shade and both primary attenuation sites.',
    } };
  }

  /** Isolated typed bank layout. No platform-specific math or host assumptions. */
  function createSplitColorSpecularTransport(graph, params) {
    const names = ['prepare', 'expand', 'lighting', 'solar-lighting', 'compose'].map(s => `specular-${s}.wgsl`);
    const m = graph?.manifest;
    if (params?.specularStorage !== 'split-color-v1' || params.worldGeometry !== false
      || params.primaryWater !== false || params.dryWaterSource !== true || params.maxSpheres !== 32
      || !m || m.bytesPerPixel !== 384 || m.recordType !== 'SpecularCompactPixel'
      || m.primaryWater !== false || m.shadowQueries || m.apertureSampleABI || m.layoutKind
      || m.entryPoint !== 'specularMain' || m.stageOrder?.join() !== 'prepare,expand,lighting,solarLighting,compose'
      || Object.keys(graph.files || {}).join() !== names.join()) throw Error('Expected canonical dry Lab compact Specular source');
    const allowed = new Set(['maxSpheres', 'worldGeometry', 'primaryWater', 'dryWaterSource', 'lineLighting', 'globalSupportStep', 'specularStorage']);
    if (Object.keys(params).some(key => !allowed.has(key))
      || (params.lineLighting !== undefined && typeof params.lineLighting !== 'boolean')
      || (params.globalSupportStep !== undefined && params.globalSupportStep !== false)) throw Error('Unsupported split-color source capability');
    // Authenticate consumers against the SAME shared canonical factory before
    // pruning, so hidden/unused aliases cannot be silently discarded.
    const canonicalParams = {...params}; delete canonicalParams.specularStorage;
    const sharedManifest = window.EngineRayPassManifest;
    const referenceRay = sharedManifest.createRuntimeRaySourceProvider(window.EngineShaderChunks.webgpuRay);
    const reference = compactOpaqueSpecularTransport(window.EngineLightingStageBuilder.splitLightingStage(
      createTiledSpecularTransport(generateSpecularContinuations(
        sharedManifest.buildRayPassWGSL(referenceRay, 'specular', canonicalParams), {primaryWater:false})), 'specular'));
    if (Object.keys(m).sort().join() !== Object.keys(reference.manifest).sort().join()
      || Object.keys(m).some(key => !['layouts','tileABI'].includes(key)
        && JSON.stringify(m[key]) !== JSON.stringify(reference.manifest[key]))) throw Error('Split-color canonical manifest contract drift');
    if (JSON.stringify(m.layouts) !== JSON.stringify(reference.manifest.layouts)) throw Error('Split-color canonical typed layout drift');
    for (const file of names) {
      const actual = graph.files[file], expected = reference.files[file];
      for (const match of actual.matchAll(/\bfn\s+(\w+)\s*\(/g)) {
        const name = match[1], body = functionRange(actual, name).text;
        if (/\.\s*(?:color|base|camPos|primaryHit|rd)\b|Specular(?:StageBase|Continuation|Compact)/.test(body)) {
          let policy;
          try { policy = functionRange(expected, name).text; } catch { throw Error(`Unknown split-color typed consumer ${name}`); }
          if (body !== policy) throw Error(`Split-color canonical helper policy drift: ${name}`);
        }
      }
    }
    const capacity = 16384;
    const tile = m.tileABI;
    if (tile?.group !== 2 || tile.binding !== 1 || tile.bytes !== 16 || tile.dynamicOffset !== true
      || tile.fields?.join() !== 'localOriginX,localOriginY,width,height'
      || !Array.isArray(tile.defaultExtent) || tile.defaultExtent.length !== 2
      || tile.defaultExtent.some(n => !Number.isSafeInteger(n) || n <= 0 || n > capacity)
      || tile.defaultExtent[0] * tile.defaultExtent[1] > capacity) throw Error('Invalid split-color tile capacity');
    if (JSON.stringify(tile) !== JSON.stringify({...reference.manifest.tileABI,defaultExtent:tile.defaultExtent})) throw Error('Split-color tile ABI drift');
    if (m.workgroupSize?.join() !== '8,8,1') throw Error('Unsupported split-color workgroup');
    const old = m.layouts;
    const fields = type => old[type]?.members.map(({name, type}) => ({name, type}));
    const baseFields = fields('SpecularStageBase');
    const leafFields = fields('SpecularContinuationLeaf');
    const baseContract = 'applyReflection:f32,reflectionFade:f32,mixFactor:f32,useShaded:f32,camPos:vec3f,rd:vec3f,reflOrigin:vec3f,reflDir:vec3f,primaryHit:Hit,baseColor:vec3f';
    const leafContract = 'ro:vec3f,rd:vec3f,hit:Hit,useShaded:f32,useApprox:f32,inWater:f32,waterPath:f32,status:f32,color:vec3f,weight:f32';
    const signature = list => list?.map(f => `${f.name}:${f.type}`).join();
    if (signature(baseFields) !== baseContract || signature(leafFields) !== leafContract
      || old.Hit?.stride !== 96 || old.SpecularStageBase?.stride !== 192 || old.SpecularContinuationLeaf?.stride !== 176) throw Error('Unexpected split-color input ABI');
    const types = { f32: {size:4,alignment:4}, vec2f:{size:8,alignment:8}, vec3f:{size:12,alignment:16}, vec4f:{size:16,alignment:16}, Hit: old.Hit };
    if (JSON.stringify(layout(baseFields, types)) !== JSON.stringify(old.SpecularStageBase)
      || JSON.stringify(layout(leafFields, types)) !== JSON.stringify(old.SpecularContinuationLeaf)) throw Error('Invalid split-color input offsets');
    const retainedBase = baseFields.filter(f => !['camPos','rd','primaryHit'].includes(f.name));
    const inputFields = leafFields.filter(f => f.name !== 'color');
    const baseLayout = layout(retainedBase, types);
    types.SpecularStageBase = baseLayout;
    const headerFields = [...['isSpecular','usePassThrough','atmosphereDist','pad'].map(name=>({name,type:'f32'})), {name:'base',type:'SpecularStageBase'}];
    const headerLayout = layout(headerFields, types);
    const inputLayout = layout(inputFields, types);
    types[`array<SpecularHeader, ${capacity}>`] = {size:headerLayout.stride*capacity,alignment:headerLayout.alignment};
    types[`array<SpecularLeafInput, ${capacity}>`] = {size:inputLayout.stride*capacity,alignment:inputLayout.alignment};
    types[`array<vec4f, ${capacity}>`] = {size:16*capacity,alignment:16};
    const scratchFields = [{name:'headers',type:`array<SpecularHeader, ${capacity}>`},
      {name:'inputs',type:`array<SpecularLeafInput, ${capacity}>`}, {name:'colors',type:`array<vec4f, ${capacity}>`}];
    const scratchLayout = layout(scratchFields, types);
    if (baseLayout.stride !== 64 || headerLayout.stride !== 80 || inputLayout.stride !== 160
      || inputLayout.members.find(f=>f.name==='weight')?.offset !== 148
      || scratchLayout.size !== 4194304 || scratchLayout.stride !== 4194304) throw Error('Invalid split-color bank layout');
    const once = (source, before, after) => { splitOnce(source,before); return source.replace(before,after); };
    const decl = (source,name) => {
      const matches = [...source.matchAll(new RegExp(`struct ${name}\\s*\\{[^}]*\\}`, 'g'))];
      if (matches.length !== 1) throw Error(`Unexpected split-color declaration ${name} count=${matches.length} present=${source.includes('struct '+name)}`);
      return matches[0][0];
    };
    const normalize = text => text.replace(/\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g,'').replace(/\s+/g,'');
    const originalReflection = `fn specularCompactReflectionColor(pixel: SpecularCompactPixel) -> vec3f {
  let base = pixel.base;
  var color = pixel.leaf.color;
  color = attenuatePrimaryWater(base.reflOrigin, pixel.leaf.hit, color);
  return attenuatePrimaryWater(base.camPos, base.primaryHit, color);
}`;
    const attenuationIdentity = `fn attenuatePrimaryWater(ro: vec3f, hit: Hit, color: vec3f) -> vec3f {
  if (hit.t > 0.0 && hit.isWater < 0.5 && waterContains(ro)) {
    return color * waterAttenuation(hit.t);
  }
  return color;
}`;
    const composeSource = graph.files[names[4]];
    const composeCode = composeSource.replace(/\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g, ' ');
    if ((composeCode.match(/\bfn\s+waterContains\s*\(/g) || []).length !== 1
      || normalize(functionRange(composeCode,'waterContains').text) !== normalize('fn waterContains(p: vec3f) -> bool { return false; }')
      || functionRange(composeSource,'attenuatePrimaryWater').text !== attenuationIdentity
      || functionRange(composeSource,'specularCompactReflectionColor').text !== originalReflection) throw Error('Split-color dry attenuation identity drift');
    const originalMix = functionRange(composeSource,'specularCompactMix').text;
    const splitMix = once(once(once(originalMix,
      'fn specularCompactMix(pixel: SpecularCompactPixel)', 'fn specularSplitMix(header: SpecularHeader, color: vec3f)'),
      'let base = pixel.base;', 'let base = header.base;'),
      'let reflColor = specularCompactReflectionColor(pixel);', 'let reflColor = color;');
    const output = {};
    for (let i=0;i<names.length;i++) {
      let source = graph.files[names[i]];
      for (const [name, type] of Object.entries(old)) {
        const expectedDeclaration = declaration(name, type.members.map(({name,type})=>({name,type})));
        if (normalize(decl(source,name)) !== normalize(expectedDeclaration)) throw Error(`Split-color typed declaration drift: ${name}`);
      }
      const baseDecl = decl(source,'SpecularStageBase');
      if (normalize(baseDecl) !== normalize(declaration('SpecularStageBase',baseFields))) throw Error('Split-color base declaration drift');
      source = once(source,baseDecl,declaration('SpecularStageBase',retainedBase).trimEnd());
      const main = functionRange(source,'specularMain').text;
      let next = once(main, 'if (recordIndex >= arrayLength(&specularStageRecords)) { return; }',
        `if (recordIndex >= ${capacity}u) { return; }`);
      const eligibility = '  if (specularStageRecords[recordIndex].isSpecular < 0.5 || specularStageRecords[recordIndex].base.applyReflection < 0.5) { return; }';
      if (i===0) {
        const prepare = functionRange(source,'specularStagePrepare').text;
        let adapted = prepare;
        for (const [field,value] of [['camPos','camPos'],['rd','rd'],['primaryHit','hit']]) adapted=once(adapted,`  record.${field} = ${value};\n`,'');
        if (/\.(?:camPos|primaryHit|rd)\b/.test(adapted)) throw Error('Unexpected split-color Prepare field consumer');
        source=once(source,prepare,adapted);
        next=once(next,'var continuation: SpecularCompactPixel;','var continuation: SpecularHeader;');
        next=next.replaceAll('specularStageRecords[recordIndex]','scratch.headers[recordIndex]');
      } else if (i===1) {
        splitOnce(next,eligibility);
        next=once(next,'var leaf: SpecularContinuationLeaf;','var leaf: SpecularLeafInput;');
        next=once(next,'  specularStageRecords[recordIndex].leaf = leaf;',
          '  scratch.inputs[recordIndex] = leaf;\n  scratch.colors[recordIndex] = vec4f(vec3f(0.0), 0.0);');
        next=next.replaceAll('specularStageRecords[recordIndex]','scratch.headers[recordIndex]');
      } else if (i===2 || i===3) {
        splitOnce(next,eligibility);
        const helper = i===2?'specularLightLeaf':'specularSolarLight';
        const original = functionRange(source,helper).text;
        let adapted=once(original,'leaf: SpecularContinuationLeaf','leaf: SpecularLeafInput');
        if(i===3) { adapted=once(adapted,'waterMode: bool)','waterMode: bool, prior: vec3f)'); adapted=once(adapted,'leaf.color','prior'); }
        else if (/leaf\.color\b/.test(adapted)) throw Error('Unexpected Local color dependency');
        source=once(source,original,adapted);
        next=once(next,'  let leaf = specularStageRecords[recordIndex].leaf;',
          '  let leaf = scratch.inputs[recordIndex];'+(i===3?'\n  let prior = scratch.colors[recordIndex].xyz;':''));
        next=once(next,`  specularStageRecords[recordIndex].leaf.color = ${helper}(leaf, false);`,
          `  scratch.colors[recordIndex] = vec4f(${helper}(leaf, false${i===3?', prior':''}), 0.0);`);
        next=next.replaceAll('specularStageRecords[recordIndex]','scratch.headers[recordIndex]');
      } else {
        source=once(source,originalReflection,'');
        source=once(source,originalMix,splitMix);
        next=once(next,'color = specularCompactMix(specularStageRecords[recordIndex]);',
          `let header = scratch.headers[recordIndex];
    color = header.base.baseColor;
    if (!(header.base.applyReflection < 0.5)) {
      color = specularSplitMix(header, scratch.colors[recordIndex].xyz);
    }`);
        next=next.replaceAll('specularStageRecords[recordIndex]','scratch.headers[recordIndex]');
      }
      source=once(source,main,next);
      const oldBinding=`@group(2) @binding(0) var<storage, ${i===4?'read':'read_write'}> specularStageRecords: array<SpecularCompactPixel>;`;
      const records=declaration('SpecularHeader',headerFields)+declaration('SpecularLeafInput',inputFields)+declaration('SpecularSplitScratch',scratchFields);
      source=once(source,oldBinding,records+`@group(2) @binding(0) var<storage, ${i===4?'read':'read_write'}> scratch: SpecularSplitScratch;`);
      source=window.EngineWgslModuleSelector.selectStageModuleSource(source,'specularMain');
      for (const name of ['SpecularContinuationParent','SpecularContinuationPixel','SpecularCompactPixel','SpecularContinuationLeaf']) {
        source=once(source,decl(source,name),'');
      }
      for (const name of ['SpecularContinuationParent','SpecularContinuationPixel','SpecularCompactPixel','SpecularContinuationLeaf']) {
        if (new RegExp(`\\b${name}\\b`).test(source)) throw Error(`Unexpected surviving split-color ${name} consumer`);
      }
      if (/specularStageRecords|arrayLength\(&scratch|\.(?:camPos|primaryHit)\b/.test(source)) throw Error('Unexpected split-color storage consumer');
      output[names[i]]=source;
    }
    const banks=scratchLayout.members.map((member,i)=>({name:member.name,elementType:['SpecularHeader','SpecularLeafInput','vec4f'][i],
      offset:member.offset,stride:[80,160,16][i],count:capacity,bytes:member.size}));
    const manifest={...m,layoutKind:'split-color-v1',specularStorage:'split-color-v1',capacity,fixedBindingBytes:scratchLayout.size,banks,
      layouts:{Hit:old.Hit,SpecularStageBase:baseLayout,SpecularHeader:headerLayout,SpecularLeafInput:inputLayout,SpecularSplitScratch:scratchLayout},
      stageOwnership:{prepare:{reads:[],writes:['headers']},expand:{reads:['headers'],writes:['inputs','colors']},
        lighting:{reads:['headers','inputs'],writes:['colors']},solarLighting:{reads:['headers','inputs','colors'],writes:['colors']},
        compose:{reads:['headers','colors'],writes:[]}},
      memoryExamples:m.memoryExamples.map(({width,height})=>({width,height,bytes:scratchLayout.size,MiB:scratchLayout.size/1048576})),
      execution:'Fixed-capacity split-color-v1: five dense tiled stages; immutable header/input banks and mutable color bank; sealed dry Lab owner required.'};
    delete manifest.bytesPerPixel; delete manifest.recordType;
    return {...graph,files:output,manifest};
  }
  window.EngineSpecularTransportBuilder = Object.freeze({ functionRange, layout, declaration, generateSpecularContinuations, createTiledSpecularTransport, compactOpaqueSpecularTransport, createSplitColorSpecularTransport });
})();
