/** Pure WGSL continuation assembly. Hosts provide canonical glass source and own resources. */
(function () {
  const selector = window.EngineWgslModuleSelector;
  if (!selector) throw new Error('EngineWgslModuleSelector required');
  const { functionRange, maskStageComments, stageHelperRanges, removeStageWrappers,
    selectStageHelperSource, selectStageModuleSource } = selector;

function structFields(source, name) {
  const match = source.match(new RegExp(`struct ${name}\\s*\\{([\\s\\S]*?)\\}`));
  if (!match) throw new Error(`Missing ${name}`);
  const body = match[1].replace(/\/\/[^\r\n]*/g, '');
  const fields = [...body.matchAll(/(\w+)\s*:\s*(f32|vec[234]f)\s*,/g)].map(m => ({ name: m[1], type: m[2] }));
  if (body.replace(/\w+\s*:\s*(?:f32|vec[234]f)\s*,/g, '').trim()) throw new Error(`Unsupported ${name} ABI`);
  return fields;
}

const round = (n, a) => Math.ceil(n / a) * a;
function layout(fields, types) {
  let offset = 0;
  let alignment = 1;
  const members = fields.map(({ name, type }) => {
    const t = types[type];
    if (!t) throw new Error(`Unsupported type ${type}`);
    alignment = Math.max(alignment, t.alignment);
    offset = round(offset, t.alignment);
    const member = { name, type, offset, size: t.size, alignment: t.alignment };
    offset += t.size;
    return member;
  });
  return { members, alignment, size: round(offset, alignment), stride: round(offset, alignment) };
}

const policyFields = ['pathDist', 'fullShade', 'useShaded', 'reflectPolicy', 'applyAtm', 'weight', 'scale'];
const legFields = [{ name: 'ro', type: 'vec3f' }, { name: 'rd', type: 'vec3f' }, { name: 'hit', type: 'Hit' }, ...policyFields.map(name => ({ name, type: 'f32' }))];
const pixelFields = [{ name: 'isGlass', type: 'f32' }, { name: 'legCount', type: 'f32' }, { name: 'behindDist', type: 'f32' }, { name: 'applyGlow', type: 'f32' }, { name: 'glint', type: 'vec3f' }, { name: 'glow', type: 'vec3f' }, { name: 'legs', type: 'array<GlassStageLeg, 3>' }];
const declaration = (name, fields) => `struct ${name} {\n${fields.map(f => `  ${f.name}: ${f.type},`).join('\n')}\n}\n`;

function splitOnce(text, marker) {
  const i = text.indexOf(marker);
  if (i < 0 || text.indexOf(marker, i + marker.length) >= 0) throw new Error(`Production compose changed: ${marker}`);
  return [text.slice(0, i), text.slice(i + marker.length)];
}

function generateGlassStages(source) {
  if (typeof source !== 'string' || !source) throw new Error('Glass WGSL source is required');
  if (/@group\(2\)/.test(source) || /GlassStage/.test(source)) throw new Error('Stage ABI name/binding collision');
  const compose = functionRange(source, 'composeGlassColor');
  const entry = functionRange(source, 'glassMain');
  const hitFields = structFields(source, 'Hit');
  const types = { f32: { size: 4, alignment: 4 }, vec2f: { size: 8, alignment: 8 }, vec3f: { size: 12, alignment: 16 }, vec4f: { size: 16, alignment: 16 } };
  const hitLayout = layout(hitFields, types);
  types.Hit = hitLayout;
  const legLayout = layout(legFields, types);
  types['array<GlassStageLeg, 3>'] = { size: legLayout.stride * 3, alignment: legLayout.alignment };
  const pixelLayout = layout(pixelFields, types);

  const body = compose.text.slice(compose.text.indexOf('{') + 1, -1);
  const [prefix, rest] = splitOnce(body, '  var color = vec3f(0.0);');
  const shadeLine = '    color = color + glassShadeLeg(legRo, legRd, legHit, pathDist, fullShade, useShaded, reflectPolicy, applyAtm) * weight * scale;';
  const [loop, tail] = splitOnce(rest, shadeLine);
  const expectedTail = `\n  }\n  color = color + glassSpecularGlint(rd, hit.normal, hit.roughness);\n  if (uUseLabMaterials() < 0.5) {\n    color = color + orbitalTubeHoopGlow(ro + rd * hit.t, ro, hit.normal);\n  }\n  return vec4f(color, prep.behindDist);\n`;
  if (tail.replace(/\r/g, '') !== expectedTail) throw new Error('Production additive order changed');
  const assignments = [['ro', 'legRo'], ['rd', 'legRd'], ['hit', 'legHit'], ...policyFields.map(n => [n, n])];
  const prepare = `fn glassStagePrepare(ro: vec3f, rd: vec3f, hit: Hit) -> GlassStagePixel {${prefix}
  var record: GlassStagePixel;
  record.isGlass = 1.0;
  record.legCount = f32(legCount);
  record.behindDist = prep.behindDist;${loop}
    var leg: GlassStageLeg;
${assignments.map(([a, b]) => `    leg.${a} = ${b};`).join('\n')}
    record.legs[u32(legIndex)] = leg;
  }
  record.glint = glassSpecularGlint(rd, hit.normal, hit.roughness);
  record.glow = vec3f(0.0);
  if (uUseLabMaterials() < 0.5) {
    record.applyGlow = 1.0;
    record.glow = orbitalTubeHoopGlow(ro + rd * hit.t, ro, hit.normal);
  }
  return record;
}
`;
  const shade = `fn glassStageShade(record: GlassStagePixel) -> vec4f {
  var color = vec3f(0.0);
  for (var legIndex = 0; legIndex < i32(record.legCount); legIndex = legIndex + 1) {
    let leg = record.legs[u32(legIndex)];
    color = color + glassShadeLeg(leg.ro, leg.rd, leg.hit, leg.pathDist, leg.fullShade, leg.useShaded, leg.reflectPolicy, leg.applyAtm) * leg.weight * leg.scale;
  }
  color = color + record.glint;
  if (record.applyGlow > 0.5) {
    color = color + record.glow;
  }
  return vec4f(color, record.behindDist);
}
`;
  // Nested callers retain the full algorithm, including reflected water and miss re-resolution.
  const wrapper = `fn composeGlassColor(ro: vec3f, rd: vec3f, hit: Hit) -> vec4f {
  return glassStageShade(glassStagePrepare(ro, rd, hit));
}`;
  const common = source.slice(0, compose.start) + wrapper + source.slice(compose.end);
  const updatedEntry = functionRange(common, 'glassMain');
  const guard = `
  let recordIndex = u32(pixel.y) * dims.x + u32(pixel.x);
  if (recordIndex >= arrayLength(&glassStageRecords)) { return; }`;
  const bounds = '  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }';
  splitOnce(entry.text, bounds);
  splitOnce(entry.text, '    let glass = composeGlassColor(camPos, rd, hit);');
  splitOnce(entry.text, 'if (hit.t >= 0.0 && hit.isRing > 0.5)');
  const preparationEntry = `fn glassMain(@builtin(global_invocation_id) gid: vec3u) {
  let pixel = proPixelCoord(gid);
  let dims = textureDimensions(gbufHit0);
${bounds}${guard}
  var record: GlassStagePixel;
  let hit = loadPrimaryHit(pixel);
  if (hit.t >= 0.0 && hit.isRing > 0.5) {
    let baseUv = proScreenUv(pixel, dims);
    let camPos = uCamPos();
    let rd = proCameraRay(baseUv, vec2f(0.0), 0.0);
    record = glassStagePrepare(camPos, rd, hit);
  }
  glassStageRecords[recordIndex] = record;
}`;
  const shadingEntry = entry.text.replace(bounds, bounds + guard)
    .replace('if (hit.t >= 0.0 && hit.isRing > 0.5)', 'if (glassStageRecords[recordIndex].isGlass > 0.5)')
    .replace('composeGlassColor(camPos, rd, hit)', 'glassStageShade(glassStageRecords[recordIndex])');
  const records = declaration('GlassStageLeg', legFields) + declaration('GlassStagePixel', pixelFields);
  const stage = (access, main) => records + `@group(2) @binding(0) var<storage, ${access}> glassStageRecords: array<GlassStagePixel>;\n` + prepare + shade + common.slice(0, updatedEntry.start) + main + common.slice(updatedEntry.end);
  const manifest = {
    diagnosticOnly: true,
    entryPoint: 'glassMain', workgroupSize: [8, 8, 1], binding: { group: 2, binding: 0, preparation: 'read_write', shading: 'read' },
    stages: ['glass-prepare.wgsl', 'glass-shade.wgsl'],
    retainedResourceGroups: [0, 1], layouts: { Hit: hitLayout, GlassStageLeg: legLayout, GlassStagePixel: pixelLayout },
    bytesPerPixel: pixelLayout.stride,
    memoryExamples: [ [1920, 1080], [3840, 2160] ].map(([width, height]) => ({ width, height, bytes: width * height * pixelLayout.stride, MiB: width * height * pixelLayout.stride / 1048576 })),
    execution: 'Preparation then shading, same frame uniforms/resources and proPixelCoord mapping; storage write/read ordering required. Capacity guard returns without output on undersized buffers.',
    limitations: ['Full-frame allocation includes non-glass pixels and may exceed device storage binding limits; tiling needed later, not a production resource choice.', 'No driver cache or native compile/GPU validation. Miss re-resolve and nested reflected water unchanged; compilation may still fail.'],
  };
  return { preparationWGSL: stage('read_write', preparationEntry), shadingWGSL: stage('read', shadingEntry), manifest };
}

function splitContinuationOnce(text, marker) {
  const index = text.indexOf(marker);
  if (index < 0 || text.indexOf(marker, index + marker.length) >= 0) throw new Error(`Continuation policy changed: ${marker}`);
  return [text.slice(0, index), text.slice(index + marker.length)];
}

const normalizePolicy = text => text.replace(/\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g, '').replace(/\s+/g, '');
const expectedGlassLeg = `fn glassShadeLeg(ro: vec3f, rd: vec3f, hit: Hit, pathDist: f32,
  fullShade: f32, useShaded: f32, reflectPolicy: f32, applyAtm: f32) -> vec3f {
  var resolved = hit;
  var dist = pathDist;
  if (reflectPolicy < 0.5 && fullShade > 0.5 && hit.t <= 0.0) {
    resolved = resolveSceneHit(ro, rd, 1.0);
    if (resolved.t < 0.0) { return getSkyColor(rd); }
    dist = resolved.t;
  }
  var col: vec3f;
  if (resolved.t < 0.0) { col = getSkyColor(rd); }
  else if (reflectPolicy > 0.5 && resolved.isWater > 0.5) { col = composeWaterColor(ro, rd, resolved).rgb; }
  else {
    col = glassOpaqueShade(ro, rd, resolved, fullShade, useShaded);
    if (reflectPolicy > 0.5 && resolved.isGravityBody < 0.5) { col = attenuatePrimaryWater(ro, resolved, col); }
  }
  if (applyAtm > 0.5) {
    if (!(reflectPolicy > 0.5 && resolved.t >= 0.0 && resolved.isGravityBody > 0.5)) { col = addPathAtmosphere(col, rd, dist); }
  }
  return col;
}`;

const expectedWaterSecondary = `fn waterSecondaryColor(interfacePos: vec3f, rd: vec3f, inWater: bool) -> vec3f {
  let expansion = traceWaterSecondaryGeometry(interfacePos, rd, inWater);
  var color = vec3f(0.0);
  for (var leafIndex = 0u; leafIndex < 2u; leafIndex++) {
    let leaf = expansion.leaves[leafIndex];
    var leafColor = vec3f(0.0);
    if (leaf.status == WATER_SEC_OPAQUE) {
      leafColor = shadeHit(leaf.ro, leaf.rd, leaf.hit);
    } else if (leaf.status == WATER_SEC_SKY) {
      leafColor = getSkyColor(leaf.rd);
    }
    leafColor *= waterAttenuation(leaf.waterPath);
    color += leaf.weight * leafColor;
  }
  return color;
}`;

const expectedWaterLoop = `for (var rayIndex = 0u; rayIndex < rayCount; rayIndex++) {
    let transmitted = rayIndex == 1u;
    let direction = select(reflectedDirection, transmittedDirection, transmitted);
    let inWater = select(exiting, !exiting, transmitted);
    let weight = select(fresnel, 1.0 - fresnel, transmitted);`;

function assertWaterSecondaryTransportPolicy(source, label) {
  const factory = window.EngineWaterSecondaryGeometry?.createWaterSecondaryGeometryWGSL;
  if (typeof factory !== 'function' || !normalizePolicy(source).includes(normalizePolicy(factory()))) {
    throw new Error(`${label} water secondary geometry policy changed or unavailable`);
  }
  if ((source.match(/\bfn traceWaterSecondaryGeometry\s*\(/g) || []).length !== 1) {
    throw new Error(`${label} water secondary geometry missing or duplicated`);
  }
  if ((source.match(/\bfn waterSecondaryDielectric\s*\(/g) || []).length !== 1) {
    throw new Error(`${label} water secondary dielectric missing or duplicated`);
  }
  if (normalizePolicy(functionRange(source, 'waterSecondaryColor').text) !== normalizePolicy(expectedWaterSecondary)) {
    throw new Error(`${label} water secondary policy changed`);
  }
  const secondary = functionRange(source, 'waterSecondaryColor').text;
  if (/composeWaterColor/.test(secondary)) throw new Error(`${label} water secondary recurses composeWaterColor`);
  if (/if\s*\(\s*inWater\s*\)\s*\{\s*color\s*\*=\s*waterAttenuation/.test(secondary)) {
    throw new Error(`${label} water secondary full-leg Beer policy changed`);
  }
}

function generateGlassContinuations(source, { primaryWater = true } = {}) {
  if (typeof primaryWater !== 'boolean') throw new TypeError('primaryWater must be boolean');
  if (typeof source !== 'string' || !source) throw new Error('Glass WGSL source is required');
  if (normalizePolicy(functionRange(source, 'glassShadeLeg').text) !== normalizePolicy(expectedGlassLeg)) throw new Error('Glass leg continuation policy changed');
  const base = generateGlassStages(source);
  const leafFields = [
    { name: 'ro', type: 'vec3f' }, { name: 'rd', type: 'vec3f' }, { name: 'hit', type: 'Hit' },
    ...['fullShade', 'useShaded', 'inWater', 'waterPath', 'status'].map(name => ({ name, type: 'f32' })),
    { name: 'color', type: 'vec3f' },
    { name: 'weight', type: 'f32' },
  ];
  const parentFields = [
    { name: 'resolved', type: 'Hit' },
    ...['pathDist', 'skipAtm', 'waterMode', 'exiting', 'fresnel', 'rayCount'].map(name => ({ name, type: 'f32' })),
    { name: 'leaves', type: 'array<GlassContinuationLeaf, 4>' },
  ];
  const pixelFields = [{ name: 'base', type: 'GlassStagePixel' }, { name: 'parents', type: 'array<GlassContinuationParent, 3>' }];
  const types = { f32: { size: 4, alignment: 4 }, vec3f: { size: 12, alignment: 16 }, Hit: base.manifest.layouts.Hit, GlassStagePixel: base.manifest.layouts.GlassStagePixel };
  const leafLayout = layout(leafFields, types);
  types['array<GlassContinuationLeaf, 4>'] = { size: leafLayout.stride * 4, alignment: leafLayout.alignment };
  const parentLayout = layout(parentFields, types);
  types['array<GlassContinuationParent, 3>'] = { size: parentLayout.stride * 3, alignment: parentLayout.alignment };
  const pixelLayout = layout(pixelFields, types);
  const records = declaration('GlassContinuationLeaf', leafFields) + declaration('GlassContinuationParent', parentFields) + declaration('GlassContinuationPixel', pixelFields);

  const water = functionRange(source, 'composeWaterColor').text;
  const waterBody = water.slice(water.indexOf('{') + 1, -1);
  const [waterPrefix, waterRest] = splitContinuationOnce(waterBody, '  var color = vec3f(0.0);');
  const [waterLoop, waterTail] = splitContinuationOnce(waterRest, '    color += weight * waterSecondaryColor(pos, direction, inWater);');
  if (normalizePolicy(waterLoop) !== normalizePolicy(expectedWaterLoop)) throw new Error('Glass water weighting policy changed');
  if (waterTail.replace(/\r/g, '') !== '\n  }\n  if (exiting) { color *= waterAttenuation(hit.t); }\n  return vec4f(color, hit.t);\n') throw new Error('Water composition changed');
  assertWaterSecondaryTransportPolicy(source, 'Glass');

  let helpers = `
fn continuationPackWaterLeaf(geo: WaterSecondaryLeaf, fullShade: f32, useShaded: f32) -> GlassContinuationLeaf {
  var leaf: GlassContinuationLeaf;
  leaf.ro = geo.ro;
  leaf.rd = geo.rd;
  leaf.hit = geo.hit;
  leaf.fullShade = fullShade;
  leaf.useShaded = useShaded;
  leaf.inWater = 0.0;
  leaf.waterPath = geo.waterPath;
  leaf.status = f32(geo.status);
  leaf.weight = geo.weight;
  return leaf;
}

fn continuationExpand(leg: GlassStageLeg) -> GlassContinuationParent {
  var parent: GlassContinuationParent;
  var resolved = leg.hit;
  var dist = leg.pathDist;
  if (leg.reflectPolicy < 0.5 && leg.fullShade > 0.5 && leg.hit.t <= 0.0) {
    resolved = resolveSceneHit(leg.ro, leg.rd, 1.0);
    if (resolved.t < 0.0) { parent.skipAtm = 1.0; }
    dist = resolved.t;
  }
  parent.resolved = resolved;
  parent.pathDist = dist;
  parent.rayCount = 1.0;
  if (!(resolved.t < 0.0) && leg.reflectPolicy > 0.5 && resolved.isWater > 0.5) {
    parent.waterMode = 1.0;
    let ro = leg.ro;
    let rd = leg.rd;
    let hit = resolved;${waterPrefix}
    parent.exiting = select(0.0, 1.0, exiting);
    parent.fresnel = fresnel;
    parent.rayCount = f32(rayCount);${waterLoop}
      let expansion = traceWaterSecondaryGeometry(pos, direction, inWater);
      parent.leaves[rayIndex * 2u + 0u] = continuationPackWaterLeaf(expansion.leaves[0], 1.0, 1.0);
      parent.leaves[rayIndex * 2u + 1u] = continuationPackWaterLeaf(expansion.leaves[1], 1.0, 1.0);
    }
  } else {
    var leaf: GlassContinuationLeaf;
    leaf.ro = leg.ro;
    leaf.rd = leg.rd;
    leaf.hit = resolved;
    leaf.fullShade = leg.fullShade;
    leaf.useShaded = leg.useShaded;
    leaf.inWater = 0.0;
    leaf.waterPath = 0.0;
    leaf.status = f32(WATER_SEC_OPAQUE);
    leaf.weight = 1.0;
    parent.leaves[0] = leaf;
  }
  return parent;
}

fn continuationLight(leaf: GlassContinuationLeaf, waterMode: bool) -> vec3f {
  if (waterMode) {
    if (leaf.status == f32(WATER_SEC_SKY)) {
      return getSkyColor(leaf.rd) * waterAttenuation(leaf.waterPath);
    }
    if (!(leaf.status == f32(WATER_SEC_OPAQUE))) { return vec3f(0.0); }
  }
  var color = glassOpaqueShade(leaf.ro, leaf.rd, leaf.hit, leaf.fullShade, leaf.useShaded);
  if (waterMode) { color *= waterAttenuation(leaf.waterPath); }
  return color;
}

fn continuationComposeLeg(leg: GlassStageLeg, parent: GlassContinuationParent) -> vec3f {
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
    if (parent.exiting > 0.5) { color *= waterAttenuation(parent.resolved.t); }
  } else if (!(parent.resolved.t < 0.0) && leg.reflectPolicy > 0.5 && parent.resolved.isGravityBody < 0.5) {
    color = attenuatePrimaryWater(leg.ro, parent.resolved, color);
  }
  if (parent.skipAtm < 0.5 && leg.applyAtm > 0.5) {
    if (!(leg.reflectPolicy > 0.5 && parent.resolved.t >= 0.0 && parent.resolved.isGravityBody > 0.5)) {
      color = addPathAtmosphere(color, leg.rd, parent.pathDist);
    }
  }
  return color;
}

fn continuationCompose(record: GlassContinuationPixel) -> vec4f {
  var color = vec3f(0.0);
  for (var legIndex = 0u; legIndex < u32(record.base.legCount); legIndex++) {
    let leg = record.base.legs[legIndex];
    color = color + continuationComposeLeg(leg, record.parents[legIndex]) * leg.weight * leg.scale;
  }
  color = color + record.base.glint;
  if (record.base.applyGlow > 0.5) { color = color + record.base.glow; }
  return vec4f(color, record.base.behindDist);
}
`;
  // Keep composition algebra authored once; storage consumers avoid copying the
  // entire continuation tree into a dynamically indexed function-local value.
  const storedLeg = functionRange(helpers, 'continuationComposeLeg').text
    .replace('fn continuationComposeLeg(leg: GlassStageLeg, parent: GlassContinuationParent)',
      'fn continuationComposeStoredLeg(recordIndex: u32, legIndex: u32)')
    .replace(/\bparent\./g, 'glassStageRecords[recordIndex].parents[legIndex].')
    .replace(/\bleg\./g, 'glassStageRecords[recordIndex].base.legs[legIndex].');
  const storedCompose = functionRange(helpers, 'continuationCompose').text
    .replace('fn continuationCompose(record: GlassContinuationPixel)', 'fn continuationComposeStored(recordIndex: u32)')
    .replace('    let leg = record.base.legs[legIndex];\n', '')
    .replace('continuationComposeLeg(leg, record.parents[legIndex]) * leg.weight * leg.scale',
      'continuationComposeStoredLeg(recordIndex, legIndex) * record.base.legs[legIndex].weight * record.base.legs[legIndex].scale')
    .replace(/\brecord\./g, 'glassStageRecords[recordIndex].');
  helpers += '\n' + storedLeg + '\n' + storedCompose;
  const originalMain = functionRange(base.preparationWGSL, 'glassMain');
  const [entryPrefix] = splitContinuationOnce(originalMain.text, '  var record: GlassStagePixel;');
  // Inactive consumers inspect only isGlass. Active prepare still owns the
  // complete base, and expand overwrites each consumed parent before use.
  const activePrepare = '    record = glassStagePrepare(camPos, rd, hit);';
  const inactiveStore = '  }\n  glassStageRecords[recordIndex] = record;';
  splitContinuationOnce(originalMain.text, activePrepare);
  splitContinuationOnce(originalMain.text, inactiveStore);
  const prepareMain = originalMain.text
    .replace('  var record: GlassStagePixel;\n', '')
    .replace(activePrepare, '    let record = glassStagePrepare(camPos, rd, hit);\n    glassStageRecords[recordIndex].base = record;')
    .replace(inactiveStore, '  } else {\n    glassStageRecords[recordIndex].base.isGlass = 0.0;\n  }');
  const expandMain = `${entryPrefix}
  if (glassStageRecords[recordIndex].base.isGlass < 0.5) { return; }
  let base = glassStageRecords[recordIndex].base;
  for (var legIndex = 0u; legIndex < u32(base.legCount); legIndex++) {
    glassStageRecords[recordIndex].parents[legIndex] = continuationExpand(base.legs[legIndex]);
  }
}`;
  // Twelve disjoint color owners; do not share aggregate parent writes here.
  const lightMain = `${entryPrefix}
  if (gid.z >= 12u) { return; }
  if (glassStageRecords[recordIndex].base.isGlass < 0.5) { return; }
  let base = glassStageRecords[recordIndex].base;
  let legIndex = gid.z / 4u;
  let leafIndex = gid.z % 4u;
  if (legIndex >= u32(base.legCount)) { return; }
  let waterMode = glassStageRecords[recordIndex].parents[legIndex].waterMode > 0.5;
  let count = select(1u, u32(glassStageRecords[recordIndex].parents[legIndex].rayCount) * 2u, waterMode);
  if (leafIndex >= count) { return; }
  let leaf = glassStageRecords[recordIndex].parents[legIndex].leaves[leafIndex];
  glassStageRecords[recordIndex].parents[legIndex].leaves[leafIndex].color = continuationLight(leaf, waterMode);
}`;
  const composeMain = functionRange(base.shadingWGSL, 'glassMain').text
    .replace('glassStageRecords[recordIndex].isGlass', 'glassStageRecords[recordIndex].base.isGlass')
    .replace('glassStageShade(glassStageRecords[recordIndex])', 'continuationComposeStored(recordIndex)');
  const prefix = base.preparationWGSL.slice(0, originalMain.start);
  const suffix = base.preparationWGSL.slice(originalMain.end);
  const stage = (access, main) => prefix
    .replace('@group(2) @binding(0) var<storage, read_write> glassStageRecords: array<GlassStagePixel>;', `${records}@group(2) @binding(0) var<storage, ${access}> glassStageRecords: array<GlassContinuationPixel>;`)
    + main + suffix + helpers;
  const files = {
    'glass-prepare.wgsl': stage('read_write', prepareMain),
    'glass-expand.wgsl': stage('read_write', expandMain),
    'glass-lighting.wgsl': stage('read_write', lightMain),
    'glass-compose.wgsl': stage('read', composeMain),
  };
  const manifest = {
    ...base.manifest, primaryWater, stages: Object.keys(files),
    binding: { group: 2, binding: 0, prepare: 'read_write', expand: 'read_write', lighting: 'read_write', compose: 'read' },
    layouts: { ...base.manifest.layouts, GlassContinuationLeaf: leafLayout, GlassContinuationParent: parentLayout, GlassContinuationPixel: pixelLayout },
    bytesPerPixel: pixelLayout.stride,
    memoryExamples: [[128, 128], [1920, 1080]].map(([width, height]) => ({ width, height, bytes: width * height * pixelLayout.stride, MiB: width * height * pixelLayout.stride / 1048576 })),
    execution: 'prepare -> expand -> lighting -> compose; identical scene/uniform snapshot, explicit storage dependencies. Compiler diagnostic, no production dispatch.',
    limitations: ['Full-frame storage is unsuitable; production requires bounded tiles or worklists.', 'No GPU image/equivalence or gameplay frame-time acceptance. Lighting retains all existing shadow and atmosphere algorithms.'],
  };
  return { files, manifest, helpersWGSL: helpers };
}

const GLASS_EXPAND_TRANSMISSION_MISS_REPEAT = `  if (leg.reflectPolicy < 0.5 && leg.fullShade > 0.5 && leg.hit.t <= 0.0) {
    resolved = resolveSceneHit(leg.ro, leg.rd, 1.0);
    if (resolved.t < 0.0) { skipAtm = 1.0; }
    dist = resolved.t;
  }`;

const GLASS_EXPAND_TRANSMISSION_MISS_REUSE = `  if (leg.reflectPolicy < 0.5 && leg.fullShade > 0.5 && leg.hit.t <= 0.0) {
    if (leg.hit.t == -1.0) {
      skipAtm = 1.0;
      dist = leg.hit.t;
    } else {
      resolved = resolveSceneHit(leg.ro, leg.rd, 1.0);
      if (resolved.t < 0.0) { skipAtm = 1.0; }
      dist = resolved.t;
    }
  }`;

function applyGlassExpandTransmissionMissReuse(resolveSetup) {
  if (!resolveSetup.includes(GLASS_EXPAND_TRANSMISSION_MISS_REPEAT)) {
    throw new Error('Glass transmission miss reuse expansion policy missing');
  }
  return resolveSetup.replace(
    GLASS_EXPAND_TRANSMISSION_MISS_REPEAT,
    `${GLASS_EXPAND_TRANSMISSION_MISS_REUSE}\n// preparedTransmissionMissReuseApplied\n`,
  );
}

function compactOpaqueGlassTransport(graph, { reconstructLeaf = false, transmissionMissReuse = false } = {}) {
  const names = ['glass-prepare.wgsl', 'glass-expand.wgsl', 'glass-lighting.wgsl',
    'glass-solar-lighting.wgsl', 'glass-compose.wgsl'];
  if (!graph?.files || Object.keys(graph.files).join() !== names.join()
    || graph.manifest?.entryPoint !== 'glassMain' || graph.manifest.bytesPerPixel !== 3024
    || graph.manifest.primaryWater !== false || !graph.manifest.tileABI) {
    throw new Error('Expected tiled five-stage water-free Glass graph');
  }
  const parentFields = [
    { name: 'pathDist', type: 'f32' },
    { name: 'skipAtm', type: 'f32' },
    ...(reconstructLeaf ? [{ name: 'hit', type: 'Hit' }, { name: 'color', type: 'vec3f' }]
      : [{ name: 'leaf', type: 'GlassContinuationLeaf' }]),
  ];
  const pixelFields = [
    { name: 'base', type: 'GlassStagePixel' },
    { name: 'parents', type: 'array<GlassCompactParent, 3>' },
  ];
  const types = {
    f32: { size: 4, alignment: 4 },
    vec3f: { size: 12, alignment: 16 },
    Hit: graph.manifest.layouts.Hit,
    GlassContinuationLeaf: graph.manifest.layouts.GlassContinuationLeaf,
    GlassStagePixel: graph.manifest.layouts.GlassStagePixel,
  };
  const parentLayout = layout(parentFields, types);
  types.GlassCompactParent = parentLayout;
  types['array<GlassCompactParent, 3>'] = { size: parentLayout.stride * 3, alignment: parentLayout.alignment };
  const compactLayout = layout(pixelFields, types);
  const compact = declaration('GlassCompactParent', parentFields) + declaration('GlassCompactPixel', pixelFields);

  const expansionPolicy = functionRange(graph.files[names[1]], 'continuationExpand').text;
  const opaqueLeaf = `    var leaf: GlassContinuationLeaf;
    leaf.ro = leg.ro;
    leaf.rd = leg.rd;
    leaf.hit = resolved;
    leaf.fullShade = leg.fullShade;
    leaf.useShaded = leg.useShaded;
    leaf.inWater = 0.0;
    leaf.waterPath = 0.0;
    leaf.status = f32(WATER_SEC_OPAQUE);
    leaf.weight = 1.0;
    parent.leaves[0] = leaf;`;
  splitContinuationOnce(expansionPolicy, opaqueLeaf);
  splitContinuationOnce(expansionPolicy,
    '  if (!(resolved.t < 0.0) && leg.reflectPolicy > 0.5 && resolved.isWater > 0.5) {');
  splitContinuationOnce(expansionPolicy,
    '  if (leg.reflectPolicy < 0.5 && leg.fullShade > 0.5 && leg.hit.t <= 0.0) {');
  splitContinuationOnce(expansionPolicy, '    if (resolved.t < 0.0) { parent.skipAtm = 1.0; }');

  const storedLeg = functionRange(graph.files[names[4]], 'continuationComposeStoredLeg').text;
  const colorLoad = '  var color = glassStageRecords[recordIndex].parents[legIndex].leaves[0].color;\n';
  const waterMode = '  if (glassStageRecords[recordIndex].parents[legIndex].waterMode > 0.5) {';
  const beer = `  } else if (!(glassStageRecords[recordIndex].parents[legIndex].resolved.t < 0.0) && glassStageRecords[recordIndex].base.legs[legIndex].reflectPolicy > 0.5 && glassStageRecords[recordIndex].parents[legIndex].resolved.isGravityBody < 0.5) {
    color = attenuatePrimaryWater(glassStageRecords[recordIndex].base.legs[legIndex].ro, glassStageRecords[recordIndex].parents[legIndex].resolved, color);
  }`;
  const [legPrefix, afterColor] = splitContinuationOnce(storedLeg, colorLoad);
  const [waterBlock, atmTail] = splitContinuationOnce(afterColor, beer);
  splitContinuationOnce(waterBlock, waterMode);
  const dryBeer = beer.replace('} else if (', 'if (');
  // Dry expansion puts the resolved hit in the sole leaf; retain one copy.
  const dryStoredLeg = `${legPrefix}  var color = glassStageRecords[recordIndex].parents[legIndex].leaf.color;\n${dryBeer}${atmTail}`
    .replaceAll('glassStageRecords[recordIndex].parents[legIndex].resolved',
      'glassStageRecords[recordIndex].parents[legIndex].leaf.hit');
  const dryStoredCompose = functionRange(graph.files[names[4]], 'continuationComposeStored').text;
  splitContinuationOnce(dryStoredCompose, 'continuationComposeStoredLeg(recordIndex, legIndex)');

  const expand = functionRange(graph.files[names[1]], 'glassMain').text;
  const eligibility = '  if (glassStageRecords[recordIndex].base.isGlass < 0.5) { return; }\n';
  const [prefix] = splitContinuationOnce(expand, eligibility);
  const [resolvePrefix] = splitContinuationOnce(expansionPolicy, '  parent.resolved = resolved;');
  splitContinuationOnce(expansionPolicy, '  parent.pathDist = dist;');
  splitContinuationOnce(resolvePrefix, '  var parent: GlassContinuationParent;');
  splitContinuationOnce(resolvePrefix, '  var dist = leg.pathDist;');
  let resolveSetup = resolvePrefix.slice(resolvePrefix.indexOf('{') + 1)
    .replace('  var parent: GlassContinuationParent;\n', '')
    .replace('  var dist = leg.pathDist;', '  var dist = leg.pathDist;\n  var skipAtm = 0.0;')
    .replace(/\bparent\.skipAtm/g, 'skipAtm');
  if (transmissionMissReuse) resolveSetup = applyGlassExpandTransmissionMissReuse(resolveSetup);
  const opaqueLeafInit = opaqueLeaf.replace('    parent.leaves[0] = leaf;', '').replace(/^ {4}/gm, '    ');
  const expandMain = `${prefix}${eligibility}  let legCount = u32(glassStageRecords[recordIndex].base.legCount);
  for (var legIndex = 0u; legIndex < legCount; legIndex++) {
    let leg = glassStageRecords[recordIndex].base.legs[legIndex];
${resolveSetup}
${reconstructLeaf ? '' : opaqueLeafInit}    glassStageRecords[recordIndex].parents[legIndex].pathDist = dist;
    glassStageRecords[recordIndex].parents[legIndex].skipAtm = skipAtm;
    glassStageRecords[recordIndex].parents[legIndex].${reconstructLeaf ? 'hit = resolved' : 'leaf = leaf'};
  }
}`;

  const lightMains = ['continuationLight', 'continuationSolarLight'].map(name => `${prefix}  if (gid.z >= 3u) { return; }
${eligibility}  let legCount = u32(glassStageRecords[recordIndex].base.legCount);
  let legIndex = gid.z;
  if (legIndex >= legCount) { return; }
  let leaf = glassStageRecords[recordIndex].parents[legIndex].leaf;
  glassStageRecords[recordIndex].parents[legIndex].leaf.color = ${name}(leaf, false);
}`);

  const mains = [
    functionRange(graph.files[names[0]], 'glassMain').text,
    expandMain,
    ...lightMains,
    functionRange(graph.files[names[4]], 'glassMain').text,
  ];
  const files = {};
  for (let i = 0; i < names.length; i++) {
    const source = graph.files[names[i]], main = functionRange(source, 'glassMain').text;
    const binding = `@group(2) @binding(0) var<storage, ${i === 4 ? 'read' : 'read_write'}> glassStageRecords: array<GlassContinuationPixel>;`;
    splitContinuationOnce(source, binding);
    let next = source.replace(binding, compact + binding.replace('GlassContinuationPixel', 'GlassCompactPixel'))
      .replace(main, mains[i]);
    if (i === 4) {
      next = next
        .replace(functionRange(next, 'continuationComposeStoredLeg').text, dryStoredLeg)
        .replace(functionRange(next, 'continuationComposeStored').text, dryStoredCompose);
    }
    if (reconstructLeaf) {
      if (i === 2 || i === 3) {
        const load = '  let leaf = glassStageRecords[recordIndex].parents[legIndex].leaf;';
        splitContinuationOnce(next, load);
        next = next.replace(load, `  let leg = glassStageRecords[recordIndex].base.legs[legIndex];
  var leaf: GlassContinuationLeaf;
  leaf.ro = leg.ro;
  leaf.rd = leg.rd;
  leaf.fullShade = leg.fullShade;
  leaf.useShaded = leg.useShaded;
  leaf.hit = glassStageRecords[recordIndex].parents[legIndex].hit;${i === 3 ? '\n  leaf.color = glassStageRecords[recordIndex].parents[legIndex].color;' : ''}`);
      }
      next = next.replaceAll('parents[legIndex].leaf.', 'parents[legIndex].');
    }
    files[names[i]] = next;
  }
  return { ...graph, files, manifest: { ...graph.manifest,
    recordType: 'GlassCompactPixel', bytesPerPixel: compactLayout.stride,
    layouts: { ...graph.manifest.layouts, GlassCompactParent: parentLayout, GlassCompactPixel: compactLayout },
    memoryExamples: graph.manifest.memoryExamples.map(({ width, height }) => ({ width, height,
      bytes: width * height * compactLayout.stride, MiB: width * height * compactLayout.stride / 1048576 })),
    execution: 'Water-free Glass: same five tiled stages/Z3, three opaque leaves, indexed stored compose, unchanged local/solar shade and Beer/atmosphere order.',
  } };
}

  window.EngineGlassTransportBuilder = Object.freeze({
    functionRange, maskStageComments, removeStageWrappers, selectStageHelperSource, selectStageModuleSource, stageHelperRanges, structFields, layout, declaration, generateGlassStages, generateGlassContinuations,
    GLASS_EXPAND_TRANSMISSION_MISS_REPEAT, applyGlassExpandTransmissionMissReuse,
    compactOpaqueGlassTransport,
    normalizePolicy, assertWaterSecondaryTransportPolicy, expectedWaterSecondary, expectedWaterLoop,
  });
})();
