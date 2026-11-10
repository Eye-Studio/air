// Tools-only counters, not timing or physical validation. Host owns group 3 and
// poison initialization; inactive invocations deliberately never write a record.
const compactLayout = `struct SpecularCompactPixel {
  isSpecular: f32,
  usePassThrough: f32,
  atmosphereDist: f32,
  pad: f32,
  base: SpecularStageBase,
  leaf: SpecularContinuationLeaf,
}`;
const binding = '@group(2) @binding(0) var<storage, read_write> specularStageRecords: array<SpecularCompactPixel>;';
const active = '  if (specularStageRecords[recordIndex].isSpecular < 0.5 || specularStageRecords[recordIndex].base.applyReflection < 0.5) { return; }';
const leaf = '  let leaf = specularStageRecords[recordIndex].leaf;';
const shade = '  specularStageRecords[recordIndex].leaf.color = specularSolarLight(leaf, false);';

function once(source, before, after = before) {
  if (source.split(before).length !== 2) throw Error('Solar work source anchor changed or absent');
  return source.replace(before, after);
}

export function createSolarWorkSource(source, functionRange) {
  if (typeof source !== 'string' || typeof functionRange !== 'function'
      || /\bsolarWork\w*\b|\bSolarWorkRecord\b|@group\(\s*3\s*\)/.test(source)) {
    throw Error('Uninstrumented dry Solar source required');
  }
  once(source, compactLayout);
  once(source, binding);
  if (/array<SpecularContinuationPixel>|\bfn specularCompose\b/.test(source)) {
    throw Error('Unsupported Solar layout');
  }
  const edit = (name, transform) => {
    const fn = functionRange(source, name);
    if (!fn || source.slice(fn.start, fn.end) !== fn.text
        || !fn.text.startsWith('fn ' + name + '(')) throw Error('Solar work function range changed');
    source = source.slice(0, fn.start) + transform(fn.text) + source.slice(fn.end);
  };
  edit('specularMain', fn => {
    // Match the complete entry body: counters cannot run before an inactive exit.
    const expected = `fn specularMain(@builtin(global_invocation_id) gid: vec3u) {
  let pixel = glassTilePixel(gid);
  let dims = textureDimensions(gbufHit0);
  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }  let recordIndex = glassTileRecordIndex(gid);
  if (recordIndex >= arrayLength(&specularStageRecords)) { return; }  if (gid.z >= 1u) { return; }
${active}
${leaf}
${shade}
}`;
    if (fn !== expected) throw Error('Dry Solar entry anchor changed');
    return fn.replace(leaf, `  solarWorkScope = 0u;
  solarWorkCalls = vec4u(0u);
  solarWorkSteps = vec4u(0u);
  solarWorkMaxima = vec4u(0u);
${leaf}`).replace(shade, `${shade}
  let solarWorkIndex = u32(pixel.y) * dims.x + u32(pixel.x);
  if (solarWorkIndex < arrayLength(&solarWorkRecords)) {
    solarWorkRecords[solarWorkIndex] = SolarWorkRecord(solarWorkCalls, solarWorkSteps,
      solarWorkMaxima, vec4u(1u, u32(pixel.x), u32(pixel.y), 0u));
  }`);
  });
  edit('intersectGlobalReliefDistance', fn => {
    if (!fn.startsWith('fn intersectGlobalReliefDistance(ro: vec3f, rd: vec3f, minT: f32, maxT: f32) -> f32 {\n  let miss = -1.0;')) {
      throw Error('Solar work root entry anchor changed');
    }
    let out = once(fn, '  let miss = -1.0;', `  solarWorkCalls[solarWorkScope] += 1u;
  var solarWorkIterations = 0u;
  let miss = -1.0;`);
    out = once(out, '  for (var i = 0; i < stepLimit; i = i + 1) {', `  for (var i = 0; i < stepLimit; i = i + 1) {
    solarWorkIterations += 1u;
    solarWorkSteps[solarWorkScope] += 1u;
    solarWorkMaxima[solarWorkScope] = max(solarWorkMaxima[solarWorkScope], solarWorkIterations);`);
    return out;
  });
  edit('getSkyColorInternal', fn => {
    let out = once(fn,
      'let bodyBlockRay = intersectGravityBody(uCamPos() + localUp * SURFACE_RAY_BIAS, rd);',
      'let bodyBlockRay = solarWorkBodyView(uCamPos() + localUp * SURFACE_RAY_BIAS, rd);');
    out = once(out,
      'let sunViewOd = opticalDepthToSun(uCamPos() + localUp * SURFACE_RAY_BIAS, sunDir, atmosphereRadiusForSun, scaleHeightForSun);',
      'let sunViewOd = solarWorkOpticalDepth(uCamPos() + localUp * SURFACE_RAY_BIAS, sunDir, atmosphereRadiusForSun, scaleHeightForSun, 2u);');
    return out;
  });
  edit('integrateAtmosphereSegment', fn => {
    once(fn, `    if (solarIrradiance(u.sunDirIntensity.w) > 0.0) {
      odSun = opticalDepthToSun(samplePos, sunDir, atmosphereRadius, scaleHeight);
    }`);
    return once(fn,
      '      odSun = opticalDepthToSun(samplePos, sunDir, atmosphereRadius, scaleHeight);',
      '      odSun = solarWorkOpticalDepth(samplePos, sunDir, atmosphereRadius, scaleHeight, 3u);');
  });
  return source + `
// Solar work ABI: four vec4u fields, 64 bytes per full-frame pixel.
// Components: other/surface, sky body view, camera Sun, atmosphere sample Sun.
struct SolarWorkRecord {
  calls: vec4u,
  steps: vec4u,
  maxima: vec4u,
  tag: vec4u,
}
@group(3) @binding(0) var<storage, read_write> solarWorkRecords: array<SolarWorkRecord>;
var<private> solarWorkScope: u32;
var<private> solarWorkCalls: vec4u;
var<private> solarWorkSteps: vec4u;
var<private> solarWorkMaxima: vec4u;

fn solarWorkBodyView(ro: vec3f, rd: vec3f) -> f32 {
  let solarWorkPreviousScope = solarWorkScope;
  solarWorkScope = 1u;
  let result = intersectGravityBody(ro, rd);
  solarWorkScope = solarWorkPreviousScope;
  return result;
}

fn solarWorkOpticalDepth(pos: vec3f, sunDir: vec3f, atmosphereRadius: f32, scaleHeight: f32, scope: u32) -> f32 {
  let solarWorkPreviousScope = solarWorkScope;
  solarWorkScope = scope;
  let result = opticalDepthToSun(pos, sunDir, atmosphereRadius, scaleHeight);
  solarWorkScope = solarWorkPreviousScope;
  return result;
}
`;
}
