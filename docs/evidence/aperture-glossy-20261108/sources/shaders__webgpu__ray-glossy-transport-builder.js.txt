/** Pure WGSL glossy continuation assembly. Diagnostic only; hosts own resources. */
(function () {
const { functionRange, structFields, layout, declaration, selectStageHelperSource, removeStageWrappers } = window.EngineGlassTransportBuilder;

function splitOnce(text, marker) {
  const i = text.indexOf(marker);
  if (i < 0 || text.indexOf(marker, i + marker.length) >= 0) throw new Error(`Glossy continuation policy changed: ${marker}`);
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

const expectedApplyGlossy = `fn applyGlossyReflection(camPos: vec3f, rd: vec3f, uv: vec2f, hit: Hit, baseColor: vec3f) -> vec3f {
  if (hit.reflectivity < 0.01 || u.flags0.w < 0.5) {
    return baseColor;
  }
  if (u.flags1.y < 0.5 || hit.roughness < 0.02 || hit.roughness >= 0.5) {
    return baseColor;
  }
  let maxDist = max(u.params0.x, 0.001);
  let reflectionFade = 1.0 - smoothstep(maxDist * 0.65, maxDist, hit.t);
  if (reflectionFade < 0.001) {
    return baseColor;
  }
  let reflDir = reflect(rd, hit.normal);
  let reflOrigin = camPos + rd * hit.t + hit.normal * 0.01;
  let reflColor = attenuatePrimaryWater(camPos, hit,
    blurredReflection(reflOrigin, reflDir, hit, uv));
  let mixFactor = reflectionMixFactor(hit, rd);
  return mix(baseColor, reflColor, mixFactor * 0.9 * reflectionFade);
}`;

const expectedGlossyMain = `fn glossyMain(@builtin(global_invocation_id) gid: vec3u) {
  let pixel = proPixelCoord(gid);
  let dims = textureDimensions(gbufHit0);
  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }
  let baseUv = proScreenUv(pixel, dims);
  let hit = loadPrimaryHit(pixel);
  let camPos = uCamPos();
  let rd = proCameraRay(baseUv, vec2f(0.0), 0.0);
  let staged = textureLoad(fxTemp, pixel);
  var color = staged.rgb;
  var atmosphereDist = staged.a;
  if (hit.t >= 0.0 && hit.isRing < 0.5 && hit.isWater < 0.5) {
    color = applyGlossyReflection(camPos, rd, baseUv, hit, color);
  }
  textureStore(fxScratch, pixel, vec4f(color, atmosphereDist));
}`;

const expectedBlurredReflection = "fn blurredReflection(origin: vec3f, reflDir: vec3f, baseHit: Hit, uv: vec2f) -> vec3f {\n  var t = normalize(cross(reflDir, vec3f(0.0, 1.0, 0.0)));\n  if (abs(reflDir.y) >= 0.99) {\n    t = normalize(cross(reflDir, vec3f(1.0, 0.0, 0.0)));\n  }\n  let b = cross(reflDir, t);\n  var samples = 1;\n  if (u.flags1.y > 0.5) {\n    if (baseHit.roughness < 0.20) { samples = 3; }\n    else if (baseHit.roughness < 0.45) { samples = 4; }\n    else { samples = 5; }\n  }\n  var blurAmount = baseHit.roughness * 0.52;\n  let maxReflDist = max(u.params0.x, 0.001);\n  var centerHitDist = 0.0;\n  var centerIsEmissive = false;\n  var acc = vec3f(0.0);\n  var wsum = 0.0;\n  // Center + up to 5 rough offsets share one trace/shade call site.\n  var rayCount = 1;\n  for (var i = 0; i < rayCount; i = i + 1) {\n    var sampleDir = reflDir;\n    var useApprox = 0.0;\n    var w = 1.4;\n    if (i > 0) {\n      let oi = i - 1;\n      if (u.flags1.y < 1.5) {\n        let fi = f32(oi);\n        let p = uv * uResolution() + vec2f(fi * 13.1, fi * 7.7);\n        let r1 = hash(p);\n        let r2 = hash(p + vec2f(31.7, 19.3));\n        let angle = r1 * 6.2831853;\n        let radius = sqrt(r2) * blurAmount;\n        sampleDir = normalize(reflDir + (cos(angle) * t + sin(angle) * b) * radius);\n      } else {\n        let d = blurDisk3(oi);\n        sampleDir = normalize(reflDir + (d.x * t + d.y * b) * blurAmount);\n      }\n      useApprox = 1.0;\n      w = 0.85;\n      if (u.flags1.y > 1.5) { w = 0.8; }\n    }\n    let h = traceScene(origin, sampleDir);\n    var col = reflectionHitColor(origin, sampleDir, h, u.flags1.z, useApprox);\n    if (i == 0) {\n      centerHitDist = h.t;\n      centerIsEmissive = h.emission > 0.001;\n      if (h.t > 0.0) {\n        let distScale = clamp(h.t * 0.18, 0.35, 1.0);\n        blurAmount = blurAmount * distScale;\n        let farK = clamp(h.t / maxReflDist, 0.0, 1.0);\n        blurAmount = blurAmount * (1.0 + 1.2 * farK);\n        if (h.t > maxReflDist * 0.75) { samples = max(2, samples - 1); }\n        if (h.t > maxReflDist * 1.10) { samples = 1; }\n      }\n      if (blurAmount >= 0.001) { rayCount = 1 + samples; }\n    } else {\n      if (h.t > 0.0) {\n        let reflFade = 1.0 - smoothstep(maxReflDist * 0.70, maxReflDist * 1.15, h.t);\n        col = col * reflFade;\n      }\n      let sampleIsEmissive = h.emission > 0.001;\n      if (centerHitDist > 0.0 && h.t > 0.0 && !centerIsEmissive && !sampleIsEmissive) {\n        let dd = abs(h.t - centerHitDist);\n        let bilateral = 1.0 - smoothstep(centerHitDist * 0.18, centerHitDist * 1.20, dd);\n        w = w * max(0.22, bilateral);\n      }\n    }\n    acc = acc + col * w;\n    wsum = wsum + w;\n  }\n  return acc / max(wsum, 0.001);\n}";

const expectedWaterTail = '\n  }\n  if (exiting) { color *= waterAttenuation(hit.t); }\n  return vec4f(color, hit.t);\n';

const blurCallMarker = '  let reflColor = attenuatePrimaryWater(camPos, hit,\n    blurredReflection(reflOrigin, reflDir, hit, uv));';

function generateGlossyContinuations(source) {
  if (typeof source !== 'string' || !source) throw new Error('Glossy WGSL source is required');
  if (/@group\(2\)/.test(source) || /GlossyContinuation/.test(source)) throw new Error('Stage ABI name/binding collision');
  if (normalizePolicy(functionRange(source, 'opaqueReflectionHitColor').text) !== normalizePolicy(expectedOpaqueReflection)) {
    throw new Error('Glossy opaque reflection policy changed');
  }
  if (normalizePolicy(functionRange(source, 'reflectionHitColor').text) !== normalizePolicy(expectedReflectionHit)) {
    throw new Error('Glossy reflection hit policy changed');
  }
  if (normalizePolicy(functionRange(source, 'applyGlossyReflection').text) !== normalizePolicy(expectedApplyGlossy)) {
    throw new Error('Glossy apply policy changed');
  }
  if (normalizePolicy(functionRange(source, 'glossyMain').text) !== normalizePolicy(expectedGlossyMain)) {
    throw new Error('Glossy entry policy changed');
  }
  const shadeHitPolicy = 'fn shadeHit(ro: vec3f, rd: vec3f, hit: Hit) -> vec3f { return shadeInternal(ro, rd, hit, 1.0, 1.0); }';
  if (normalizePolicy(functionRange(source, 'shadeHit').text) !== normalizePolicy(shadeHitPolicy)) {
    throw new Error('Glossy water lighting policy changed');
  }

  const blurred = functionRange(source, 'blurredReflection').text;
  if (!/\bw\s*=\s*1\.4\s*;/.test(blurred)) throw new Error('Glossy center weight policy changed');
  if (!/\buseApprox\s*=\s*0\.0\s*;/.test(blurred) || !/\buseApprox\s*=\s*1\.0\s*;/.test(blurred)) {
    throw new Error('Glossy useApprox policy changed');
  }
  if (!/var rayCount = 1;/.test(blurred) || !/if \(blurAmount >= 0\.001\) \{ rayCount = 1 \+ samples; \}/.test(blurred)) {
    throw new Error('Glossy ray count policy changed');
  }
  if (!/hash\(p\)/.test(blurred) || !/blurDisk3\(oi\)/.test(blurred)) throw new Error('Glossy hash\/disk policy changed');
  if (!/centerIsEmissive/.test(blurred) || !/bilateral/.test(blurred)) throw new Error('Glossy bilateral policy changed');
  if (!/smoothstep\(maxReflDist \* 0\.70, maxReflDist \* 1\.15, h\.t\)/.test(blurred)) {
    throw new Error('Glossy distance fade policy changed');
  }
  if ((blurred.match(/\btraceScene\s*\(/g) || []).length !== 1) throw new Error('Glossy blur trace call sites changed');
  if ((blurred.match(/\breflectionHitColor\s*\(/g) || []).length !== 1) throw new Error('Glossy blur reflection call sites changed');
  if (!/acc = acc \+ col \* w;/.test(blurred) || !/wsum = wsum \+ w;/.test(blurred) || !/return acc \/ max\(wsum, 0\.001\);/.test(blurred)) {
    throw new Error('Glossy accumulator policy changed');
  }

  const apply = functionRange(source, 'applyGlossyReflection');
  if (normalizePolicy(blurred) !== normalizePolicy(expectedBlurredReflection)) {
    throw new Error('Glossy sampling policy changed');
  }
  const entry = functionRange(source, 'glossyMain');
  const hitFields = structFields(source, 'Hit');
  const types = { f32: { size: 4, alignment: 4 }, vec2f: { size: 8, alignment: 8 }, vec3f: { size: 12, alignment: 16 }, vec4f: { size: 16, alignment: 16 } };
  const hitLayout = layout(hitFields, types);
  types.Hit = hitLayout;

  const baseFields = [
    { name: 'applyReflection', type: 'f32' }, { name: 'reflectionFade', type: 'f32' },
    { name: 'mixFactor', type: 'f32' }, { name: 'useShaded', type: 'f32' },
    { name: 'initialSamples', type: 'f32' }, { name: 'initialBlur', type: 'f32' },
    { name: 'camPos', type: 'vec3f' }, { name: 'rd', type: 'vec3f' },
    { name: 'uv', type: 'vec2f' }, { name: 'reflOrigin', type: 'vec3f' },
    { name: 'reflDir', type: 'vec3f' }, { name: 'primaryHit', type: 'Hit' },
    { name: 'baseColor', type: 'vec3f' },
  ];
  const leafFields = [
    { name: 'ro', type: 'vec3f' }, { name: 'rd', type: 'vec3f' }, { name: 'hit', type: 'Hit' },
    ...['useShaded', 'useApprox', 'inWater', 'waterPath', 'status'].map(name => ({ name, type: 'f32' })),
    { name: 'color', type: 'vec3f' },
    { name: 'weight', type: 'f32' },
  ];
  const sampleFields = [
    { name: 'hit', type: 'Hit' }, { name: 'sampleDir', type: 'vec3f' },
    ...['useApprox', 'baseWeight', 'waterMode', 'exiting', 'fresnel', 'rayCount'].map(name => ({ name, type: 'f32' })),
    { name: 'leaves', type: 'array<GlossyContinuationLeaf, 4>' },
  ];
  const pixelFields = [
    { name: 'isGlossy', type: 'f32' }, { name: 'usePassThrough', type: 'f32' },
    { name: 'atmosphereDist', type: 'f32' }, { name: 'pad', type: 'f32' },
    { name: 'rayCount', type: 'f32' }, { name: 'centerHitDist', type: 'f32' },
    { name: 'centerIsEmissive', type: 'f32' }, { name: 'blurAmount', type: 'f32' },
    { name: 'base', type: 'GlossyStageBase' },
    { name: 'samples', type: 'array<GlossyContinuationSample, 6>' },
  ];
  const baseLayout = layout(baseFields, types);
  types.GlossyStageBase = baseLayout;
  const leafLayout = layout(leafFields, types);
  types['array<GlossyContinuationLeaf, 4>'] = { size: leafLayout.stride * 4, alignment: leafLayout.alignment };
  types.GlossyContinuationLeaf = leafLayout;
  const sampleLayout = layout(sampleFields, types);
  types['array<GlossyContinuationSample, 6>'] = { size: sampleLayout.stride * 6, alignment: sampleLayout.alignment };
  types.GlossyContinuationSample = sampleLayout;
  const pixelLayout = layout(pixelFields, types);

  const applyBody = apply.text.slice(apply.text.indexOf('{') + 1, -1);
  const [prepareBody, afterBlur] = splitOnce(applyBody, blurCallMarker);
  const expectedComposeTail = `\n  let mixFactor = reflectionMixFactor(hit, rd);\n  return mix(baseColor, reflColor, mixFactor * 0.9 * reflectionFade);\n`;
  if (afterBlur.replace(/\r/g, '') !== expectedComposeTail) throw new Error('Glossy apply mix policy changed');

  const prepareFn = `fn glossyStagePrepare(camPos: vec3f, rd: vec3f, uv: vec2f, hit: Hit, baseColor: vec3f) -> GlossyStageBase {
  var record: GlossyStageBase;
  record.baseColor = baseColor;
  record.primaryHit = hit;
  record.camPos = camPos;
  record.rd = rd;
  record.uv = uv;
  record.applyReflection = 0.0;
  record.useShaded = u.flags1.z;
  record.mixFactor = reflectionMixFactor(hit, rd);
  record.initialSamples = 1.0;
  record.initialBlur = 0.0;${prepareBody.replace(/return baseColor;/g, 'return record;')}
  record.reflDir = reflDir;
  record.reflOrigin = reflOrigin;
  record.reflectionFade = reflectionFade;
  var samples = 1;
  if (u.flags1.y > 0.5) {
    if (hit.roughness < 0.20) { samples = 3; }
    else if (hit.roughness < 0.45) { samples = 4; }
    else { samples = 5; }
  }
  record.initialSamples = f32(samples);
  record.initialBlur = hit.roughness * 0.52;
  record.applyReflection = 1.0;
  return record;
}
`;

  const water = functionRange(source, 'composeWaterColor').text;
  const waterBody = water.slice(water.indexOf('{') + 1, -1);
  const [waterPrefix, waterRest] = splitOnce(waterBody, '  var color = vec3f(0.0);');
  const [waterLoop, waterTail] = splitOnce(waterRest, '    color += weight * waterSecondaryColor(pos, direction, inWater);');
  const { assertWaterSecondaryTransportPolicy, expectedWaterLoop } = window.EngineGlassTransportBuilder;
  if (normalizePolicy(waterLoop) !== normalizePolicy(expectedWaterLoop)) throw new Error('Glossy water weighting policy changed');
  if (waterTail.replace(/\r/g, '') !== expectedWaterTail) throw new Error('Glossy water composition changed');
  assertWaterSecondaryTransportPolicy(source, 'Glossy');

  const helpers = `
fn glossyPackWaterLeaf(geo: WaterSecondaryLeaf, useApprox: f32) -> GlossyContinuationLeaf {
  var leaf: GlossyContinuationLeaf;
  leaf.ro = geo.ro;
  leaf.rd = geo.rd;
  leaf.hit = geo.hit;
  leaf.useShaded = u.flags1.z;
  leaf.useApprox = useApprox;
  leaf.inWater = 0.0;
  leaf.waterPath = geo.waterPath;
  leaf.status = f32(geo.status);
  leaf.weight = geo.weight;
  return leaf;
}

fn glossyExpandSample(origin: vec3f, sampleDir: vec3f, useApprox: f32, baseWeight: f32, h: Hit) -> GlossyContinuationSample {
  var sample: GlossyContinuationSample;
  sample.sampleDir = sampleDir;
  sample.useApprox = useApprox;
  sample.baseWeight = baseWeight;
  sample.waterMode = 0.0;
  sample.exiting = 0.0;
  sample.fresnel = 0.0;
  sample.rayCount = 1.0;
  sample.hit = h;
  if (h.isWater > 0.5) {
    sample.waterMode = 1.0;
    let ro = origin;
    let rd = sampleDir;
    let hit = h;${waterPrefix}
    sample.exiting = select(0.0, 1.0, exiting);
    sample.fresnel = fresnel;
    sample.rayCount = f32(rayCount);${waterLoop}
      let expansion = traceWaterSecondaryGeometry(pos, direction, inWater);
      sample.leaves[rayIndex * 2u + 0u] = glossyPackWaterLeaf(expansion.leaves[0], useApprox);
      sample.leaves[rayIndex * 2u + 1u] = glossyPackWaterLeaf(expansion.leaves[1], useApprox);
    }
  } else {
    var leaf: GlossyContinuationLeaf;
    leaf.ro = origin;
    leaf.rd = sampleDir;
    leaf.hit = h;
    leaf.useShaded = u.flags1.z;
    leaf.useApprox = useApprox;
    leaf.inWater = 0.0;
    leaf.waterPath = 0.0;
    leaf.status = f32(WATER_SEC_OPAQUE);
    leaf.weight = 1.0;
    sample.leaves[0] = leaf;
  }
  return sample;
}

fn glossyStageExpand(input: GlossyContinuationPixel) -> GlossyContinuationPixel {
  var pixel = input;
  let base = pixel.base;
  var t = normalize(cross(base.reflDir, vec3f(0.0, 1.0, 0.0)));
  if (abs(base.reflDir.y) >= 0.99) {
    t = normalize(cross(base.reflDir, vec3f(1.0, 0.0, 0.0)));
  }
  let b = cross(base.reflDir, t);
  var samples = i32(base.initialSamples);
  var blurAmount = base.initialBlur;
  let maxReflDist = max(u.params0.x, 0.001);
  pixel.samples[0] = glossyExpandSample(base.reflOrigin, base.reflDir, 0.0, 1.4, traceScene(base.reflOrigin, base.reflDir));
  let centerHit = pixel.samples[0].hit;
  pixel.centerHitDist = centerHit.t;
  pixel.centerIsEmissive = select(0.0, 1.0, centerHit.emission > 0.001);
  if (centerHit.t > 0.0) {
    let distScale = clamp(centerHit.t * 0.18, 0.35, 1.0);
    blurAmount = blurAmount * distScale;
    let farK = clamp(centerHit.t / maxReflDist, 0.0, 1.0);
    blurAmount = blurAmount * (1.0 + 1.2 * farK);
    if (centerHit.t > maxReflDist * 0.75) { samples = max(2, samples - 1); }
    if (centerHit.t > maxReflDist * 1.10) { samples = 1; }
  }
  var rayCount = 1;
  if (blurAmount >= 0.001) { rayCount = 1 + samples; }
  pixel.blurAmount = blurAmount;
  pixel.rayCount = f32(rayCount);
  for (var i = 1; i < rayCount; i = i + 1) {
    let oi = i - 1;
    var sampleDir = base.reflDir;
    var w = 0.85;
    if (u.flags1.y < 1.5) {
      let fi = f32(oi);
      let p = base.uv * uResolution() + vec2f(fi * 13.1, fi * 7.7);
      let r1 = hash(p);
      let r2 = hash(p + vec2f(31.7, 19.3));
      let angle = r1 * 6.2831853;
      let radius = sqrt(r2) * blurAmount;
      sampleDir = normalize(base.reflDir + (cos(angle) * t + sin(angle) * b) * radius);
    } else {
      let d = blurDisk3(oi);
      sampleDir = normalize(base.reflDir + (d.x * t + d.y * b) * blurAmount);
    }
    if (u.flags1.y > 1.5) { w = 0.8; }
    pixel.samples[i] = glossyExpandSample(base.reflOrigin, sampleDir, 1.0, w, traceScene(base.reflOrigin, sampleDir));
  }
  return pixel;
}

fn glossyLightLeaf(leaf: GlossyContinuationLeaf, waterMode: bool) -> vec3f {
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

fn glossyStageLight(input: GlossyContinuationPixel) -> GlossyContinuationPixel {
  var pixel = input;
  if (pixel.base.applyReflection < 0.5) { return pixel; }
  for (var sampleIndex = 0; sampleIndex < i32(pixel.rayCount); sampleIndex = sampleIndex + 1) {
    var sample = pixel.samples[sampleIndex];
    let waterMode = sample.waterMode > 0.5;
    let leafCount = select(1u, u32(sample.rayCount) * 2u, waterMode);
    for (var leafIndex = 0u; leafIndex < leafCount; leafIndex++) {
      sample.leaves[leafIndex].color = glossyLightLeaf(sample.leaves[leafIndex], waterMode);
    }
    pixel.samples[sampleIndex] = sample;
  }
  return pixel;
}

fn glossySampleReflectionColor(origin: vec3f, sample: GlossyContinuationSample) -> vec3f {
  var color = sample.leaves[0].color;
  if (sample.waterMode > 0.5) {
    color = vec3f(0.0);
    for (var rayIndex = 0u; rayIndex < u32(sample.rayCount); rayIndex++) {
      let weight = select(sample.fresnel, 1.0 - sample.fresnel, rayIndex == 1u);
      for (var terminal = 0u; terminal < 2u; terminal++) {
        let leaf = sample.leaves[rayIndex * 2u + terminal];
        color += weight * leaf.weight * leaf.color;
      }
    }
    if (sample.exiting > 0.5) { color *= waterAttenuation(sample.hit.t); }
  } else {
    color = attenuatePrimaryWater(origin, sample.hit, color);
  }
  return color;
}

fn glossyStageBlurColor(pixel: GlossyContinuationPixel) -> vec3f {
  let base = pixel.base;
  let maxReflDist = max(u.params0.x, 0.001);
  var acc = vec3f(0.0);
  var wsum = 0.0;
  for (var i = 0; i < i32(pixel.rayCount); i = i + 1) {
    let sample = pixel.samples[i];
    var col = glossySampleReflectionColor(base.reflOrigin, sample);
    var w = sample.baseWeight;
    if (i > 0) {
      if (sample.hit.t > 0.0) {
        let reflFade = 1.0 - smoothstep(maxReflDist * 0.70, maxReflDist * 1.15, sample.hit.t);
        col = col * reflFade;
      }
      let sampleIsEmissive = sample.hit.emission > 0.001;
      if (pixel.centerHitDist > 0.0 && sample.hit.t > 0.0 && !(pixel.centerIsEmissive > 0.5) && !sampleIsEmissive) {
        let dd = abs(sample.hit.t - pixel.centerHitDist);
        let bilateral = 1.0 - smoothstep(pixel.centerHitDist * 0.18, pixel.centerHitDist * 1.20, dd);
        w = w * max(0.22, bilateral);
      }
    }
    acc = acc + col * w;
    wsum = wsum + w;
  }
  return acc / max(wsum, 0.001);
}

fn glossyStageMix(pixel: GlossyContinuationPixel) -> vec3f {
  let base = pixel.base;
  if (base.applyReflection < 0.5) { return base.baseColor; }
  let reflColor = attenuatePrimaryWater(base.camPos, base.primaryHit, glossyStageBlurColor(pixel));
  return mix(base.baseColor, reflColor, base.mixFactor * 0.9 * base.reflectionFade);
}
`;

  const wrapper = `fn applyGlossyReflection(camPos: vec3f, rd: vec3f, uv: vec2f, hit: Hit, baseColor: vec3f) -> vec3f {
  var pixel: GlossyContinuationPixel;
  pixel.base = glossyStagePrepare(camPos, rd, uv, hit, baseColor);
  pixel.isGlossy = 1.0;
  pixel.usePassThrough = 0.0;
  pixel.atmosphereDist = hit.t;
  pixel.rayCount = 0.0;
  if (pixel.base.applyReflection > 0.5) {
    pixel = glossyStageExpand(pixel);
    pixel = glossyStageLight(pixel);
  }
  return glossyStageMix(pixel);
}`;
  const common = source.slice(0, apply.start) + wrapper + source.slice(apply.end);
  const updatedEntry = functionRange(common, 'glossyMain');

  const records = declaration('GlossyStageBase', baseFields)
    + declaration('GlossyContinuationLeaf', leafFields)
    + declaration('GlossyContinuationSample', sampleFields)
    + declaration('GlossyContinuationPixel', pixelFields);

  const recordIndexLine = '  let recordIndex = u32(pixel.y) * dims.x + u32(pixel.x);';
  const guard = `${recordIndexLine}
  if (recordIndex >= arrayLength(&glossyStageRecords)) { return; }`;
  const bounds = '  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }';
  splitOnce(entry.text, bounds);
  splitOnce(entry.text, '    color = applyGlossyReflection(camPos, rd, baseUv, hit, color);');
  splitOnce(entry.text, 'if (hit.t >= 0.0 && hit.isRing < 0.5 && hit.isWater < 0.5)');

  const entryPrefix = entry.text.slice(0, entry.text.indexOf('  let staged = textureLoad(fxTemp, pixel);'));
  const sharedPrefix = entryPrefix.replace(bounds, bounds + guard);
  const minimalPrefix = entry.text.slice(0, entry.text.indexOf(bounds) + bounds.length) + guard;

  const prepareMain = `${sharedPrefix}  let staged = textureLoad(fxTemp, pixel);
  var continuation: GlossyContinuationPixel;
  continuation.isGlossy = 0.0;
  continuation.usePassThrough = 0.0;
  continuation.atmosphereDist = staged.a;
  continuation.rayCount = 0.0;
  continuation.centerHitDist = 0.0;
  continuation.centerIsEmissive = 0.0;
  continuation.blurAmount = 0.0;
  if (hit.t >= 0.0 && hit.isRing < 0.5 && hit.isWater < 0.5) {
    continuation.isGlossy = 1.0;
    continuation.base = glossyStagePrepare(camPos, rd, baseUv, hit, staged.rgb);
  } else {
    continuation.usePassThrough = 1.0;
    continuation.base.baseColor = staged.rgb;
    continuation.base.applyReflection = 0.0;
  }
${pixelFields.filter(field => field.name !== 'samples').map(field =>
    `  glossyStageRecords[recordIndex].${field.name} = continuation.${field.name};`).join('\n')}
}`;

  // Extract the canonical sampling policy once. The center hit determines the
  // offset count/blur before parallel offset tracing; water expansion consumes
  // those stored hits without repeating their scene queries.
  const expandPolicy = functionRange(helpers, 'glossyStageExpand').text;
  const policySlice = (begin, end) => {
    splitOnce(expandPolicy, begin);
    splitOnce(expandPolicy, end);
    const start = expandPolicy.indexOf(begin);
    const finish = expandPolicy.indexOf(end, start);
    if (finish < start) throw new Error('Glossy expansion policy order changed');
    return expandPolicy.slice(start, finish);
  };
  const traceSample = `fn glossyTraceSample(origin: vec3f, sampleDir: vec3f, useApprox: f32, baseWeight: f32) -> GlossyContinuationSample {
  var sample: GlossyContinuationSample;
  sample.hit = traceScene(origin, sampleDir);
  sample.sampleDir = sampleDir;
  sample.useApprox = useApprox;
  sample.baseWeight = baseWeight;
  sample.rayCount = 1.0;
  return sample;
}
`;
  const eligibility = '  if (glossyStageRecords[recordIndex].isGlossy < 0.5 || glossyStageRecords[recordIndex].base.applyReflection < 0.5) { return; }\n';
  const centerPolicy = policySlice('  var samples = i32(base.initialSamples);', '  for (var i = 1; i < rayCount; i = i + 1) {')
    .replace('glossyExpandSample(base.reflOrigin, base.reflDir, 0.0, 1.4, traceScene(base.reflOrigin, base.reflDir))',
      'glossyTraceSample(base.reflOrigin, base.reflDir, 0.0, 1.4)')
    .replace(/\bpixel\./g, 'continuation.');
  const centerMain = `${minimalPrefix}${eligibility}  let base = glossyStageRecords[recordIndex].base;
  var continuation: GlossyContinuationPixel;
${centerPolicy}${['rayCount', 'centerHitDist', 'centerIsEmissive', 'blurAmount'].map(name =>
    `  glossyStageRecords[recordIndex].${name} = continuation.${name};`).join('\n')}
  glossyStageRecords[recordIndex].samples[0] = continuation.samples[0];
}`;
  const basis = policySlice('  var t = normalize(cross(base.reflDir, vec3f(0.0, 1.0, 0.0)));', '  var samples = i32(base.initialSamples);');
  const offsetPolicy = policySlice('    let oi = i - 1;', '  return pixel;')
    .replace('glossyExpandSample(base.reflOrigin, sampleDir, 1.0, w, traceScene(base.reflOrigin, sampleDir))',
      'glossyTraceSample(base.reflOrigin, sampleDir, 1.0, w)')
    .replace('    pixel.samples[i] = ', '    let sample = ');
  if (!offsetPolicy.endsWith('  }\n')) throw new Error('Glossy offset loop boundary changed');
  const offsetBody = offsetPolicy.slice(0, -'  }\n'.length);
  const raysMain = `${minimalPrefix}${eligibility}  if (gid.z >= 5u) { return; }
  let i = i32(gid.z) + 1;
  if (i >= i32(glossyStageRecords[recordIndex].rayCount)) { return; }
  let base = glossyStageRecords[recordIndex].base;
  let blurAmount = glossyStageRecords[recordIndex].blurAmount;
${basis}
  {
${offsetBody}    glossyStageRecords[recordIndex].samples[i] = sample;
  }
}`;
  const expandMain = `${minimalPrefix}${eligibility}  if (gid.z >= 6u || gid.z >= u32(glossyStageRecords[recordIndex].rayCount)) { return; }
  let sample = glossyStageRecords[recordIndex].samples[gid.z];
  let origin = glossyStageRecords[recordIndex].base.reflOrigin;
  glossyStageRecords[recordIndex].samples[gid.z] = glossyExpandSample(origin, sample.sampleDir, sample.useApprox, sample.baseWeight, sample.hit);
}`;

  // Twelve lanes: sampleIndex = z/2, primary secondary ray = z%2. Eligibility
  // before whole-record load; each eligible lane writes its two terminal leaves.
  const lightMain = `${minimalPrefix}  if (gid.z >= 12u) { return; }
  if (glossyStageRecords[recordIndex].isGlossy < 0.5 || glossyStageRecords[recordIndex].base.applyReflection < 0.5) { return; }
  let sampleIndex = gid.z / 2u;
  let primaryRayIndex = gid.z % 2u;
  if (sampleIndex >= u32(glossyStageRecords[recordIndex].rayCount)) { return; }
  if (primaryRayIndex >= u32(glossyStageRecords[recordIndex].samples[sampleIndex].rayCount)) { return; }
  let waterMode = glossyStageRecords[recordIndex].samples[sampleIndex].waterMode > 0.5;
  let terminalCount = select(1u, 2u, waterMode);
  for (var terminal = 0u; terminal < terminalCount; terminal++) {
    let leafIndex = select(0u, primaryRayIndex * 2u + terminal, waterMode);
    let leaf = glossyStageRecords[recordIndex].samples[sampleIndex].leaves[leafIndex];
    let color = glossyLightLeaf(leaf, waterMode);
    glossyStageRecords[recordIndex].samples[sampleIndex].leaves[leafIndex].color = color;
  }
}`;

  const composeMain = `${sharedPrefix}  let staged = textureLoad(fxTemp, pixel);
  var color = staged.rgb;
  let atmosphereDist = glossyStageRecords[recordIndex].atmosphereDist;
  if (glossyStageRecords[recordIndex].isGlossy > 0.5) {
    if (glossyStageRecords[recordIndex].base.applyReflection < 0.5) {
      color = glossyStageRecords[recordIndex].base.baseColor;
    } else {
      color = glossyStageMix(glossyStageRecords[recordIndex]);
    }
  } else if (glossyStageRecords[recordIndex].usePassThrough > 0.5) {
    color = glossyStageRecords[recordIndex].base.baseColor;
  }
  textureStore(fxScratch, pixel, vec4f(color, atmosphereDist));
}`;

  const prefix = common.slice(0, updatedEntry.start);
  const entryAttributes = '@compute @workgroup_size(8, 8)\n';
  if (!prefix.endsWith(entryAttributes)) throw new Error('Glossy entry attributes changed');
  const fullPrefix = prefix.slice(0, -entryAttributes.length);
  const shaderPrefix = removeStageWrappers(fullPrefix, ['applyProEffectsReflect', 'applyGlossyReflection']);
  const suffix = common.slice(updatedEntry.end);
  if (suffix.trim()) throw new Error('Glossy entry suffix changed');
  const helperPool = prepareFn + helpers + traceSample;
  const externalSource = shaderPrefix + records + '\nfn glossyMain() {}';
  const stage = (access, main) => shaderPrefix
    + records
    + `@group(2) @binding(0) var<storage, ${access}> glossyStageRecords: array<GlossyContinuationPixel>;\n`
    + selectStageHelperSource(helperPool, main, externalSource) + entryAttributes + main + suffix;

  const files = {
    'glossy-prepare.wgsl': stage('read_write', prepareMain),
    'glossy-center.wgsl': stage('read_write', centerMain),
    'glossy-rays.wgsl': stage('read_write', raysMain),
    'glossy-expand.wgsl': stage('read_write', expandMain),
    'glossy-lighting.wgsl': stage('read_write', lightMain),
    'glossy-compose.wgsl': stage('read', composeMain),
  };

  const manifest = {
    diagnosticOnly: true,
    entryPoint: 'glossyMain',
    workgroupSize: [8, 8, 1],
    binding: { group: 2, binding: 0, prepare: 'read_write', center: 'read_write', rays: 'read_write', expand: 'read_write', lighting: 'read_write', compose: 'read' },
    stages: Object.keys(files),
    stageOrder: ['prepare', 'center', 'rays', 'expand', 'lighting', 'compose'],
    dispatchWorkgroupsZ: { prepare: 1, center: 1, rays: 5, expand: 6, lighting: 12, compose: 1 },
    retainedResourceGroups: [0, 1],
    layouts: {
      Hit: hitLayout,
      GlossyStageBase: baseLayout,
      GlossyContinuationLeaf: leafLayout,
      GlossyContinuationSample: sampleLayout,
      GlossyContinuationPixel: pixelLayout,
    },
    bytesPerPixel: pixelLayout.stride,
    memoryExamples: [[128, 128], [1920, 1080]].map(([width, height]) => ({
      width, height, bytes: width * height * pixelLayout.stride, MiB: width * height * pixelLayout.stride / 1048576,
    })),
    execution: 'prepare -> center -> rays (5 independent offsets) -> expand (6 independent samples) -> lighting (12 independent leaf lanes) -> compose; identical scene/uniform snapshot and proPixelCoord mapping. Capacity guard returns without output on undersized buffers.',
    limitations: [
      'Full-frame storage is unsuitable; production requires bounded tiles/worklists.',
      'No GPU image/equivalence or compile-time acceptance. Uses blurredReflection/applyGlossyReflection, not glossyReflection.',
      'Diagnostic only; production glossy dispatch remains monolithic.',
    ],
  };
  return { files, manifest, helpersWGSL: helpers + traceSample };
}

function createTiledGlossyTransport(base) {
  return window.EngineShaderChunks.webgpuRay.createTiledTransport(base,
    ['glossy-prepare.wgsl', 'glossy-center.wgsl', 'glossy-rays.wgsl', 'glossy-expand.wgsl', 'glossy-lighting.wgsl', 'glossy-compose.wgsl'], 'glossy');
}

window.EngineGlossyTransportBuilder = Object.freeze({
  functionRange, layout, declaration, generateGlossyContinuations, createTiledGlossyTransport,
});
})();
