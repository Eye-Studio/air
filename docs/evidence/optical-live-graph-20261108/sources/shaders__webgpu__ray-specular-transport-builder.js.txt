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
  window.EngineSpecularTransportBuilder = Object.freeze({ functionRange, layout, declaration, generateSpecularContinuations, createTiledSpecularTransport, compactOpaqueSpecularTransport });
})();
