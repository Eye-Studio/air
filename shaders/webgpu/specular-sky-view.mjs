// Explicit dry/clear, same-frame opt-in. Hosts own admission, immutable view
// snapshots and classify -> finalize -> producer -> Solar pass dependencies.
const ANCHOR = '  let atmosphere = integrateAtmosphereSegment(rd, bodyBlockRay, false);';
const REPLACEMENT = `  var atmosphere: vec4f;
  if (skyDemand.admitted == 1u && skyDemand.generation > 0u && skyDemand.completion == 0x534b5931u) {
    atmosphere = sampleSkyViewLut(rd);
  } else {
    atmosphere = integrateAtmosphereSegment(rd, bodyBlockRay, false);
  }`;
const RESERVED = /\b(?:SpecularSkyViewDemand|skyDemand|specularSkyViewMain|skyViewLut\w*|sampleSkyViewLut)\b/;

// Exact legacy angular mapping, including horizon warp and polar basis fallback.
function mappingWGSL() {
  return `
fn skyViewLutHorizonTheta() -> f32 {
  let h = max(uCameraHeight(), 0.0);
  let R = max(uGravityBodyRadius(), 1.0);
  return acos(clamp(-sqrt(h * (2.0 * R + h)) / (R + h), -1.0, 1.0));
}
fn skyViewLutUv(rd: vec3f) -> vec2f {
  let up = normalize(uCamPos() - uBodyCenter());
  var east = cross(up, vec3f(0.0, 1.0, 0.0));
  if (dot(east, east) < 1.0e-8) {
    east = cross(up, vec3f(1.0, 0.0, 0.0));
  }
  east = normalize(east);
  let north = cross(up, east);
  let azimuth = atan2(dot(rd, north), dot(rd, east));
  let U = fract(azimuth / (2.0 * 3.141592653589793) + 0.5);
  let horizon = skyViewLutHorizonTheta();
  let theta = acos(clamp(dot(rd, up), -1.0, 1.0));
  let range = select(horizon, 3.141592653589793 - horizon, theta > horizon);
  let V = clamp(0.5 + sign(theta - horizon) * 0.5 * sqrt(abs(theta - horizon) / max(range, 1.0e-8)), 0.0, 1.0);
  return vec2f(U, V);
}
fn skyViewLutDirection(uv: vec2f) -> vec3f {
  let up = normalize(uCamPos() - uBodyCenter());
  var east = cross(up, vec3f(0.0, 1.0, 0.0));
  if (dot(east, east) < 1.0e-8) {
    east = cross(up, vec3f(1.0, 0.0, 0.0));
  }
  east = normalize(east);
  let north = cross(up, east);
  let azi = (uv.x - 0.5) * (2.0 * 3.141592653589793);
  let horizon = skyViewLutHorizonTheta();
  let range = select(horizon, 3.141592653589793 - horizon, uv.y > 0.5);
  let theta = horizon + sign(uv.y - 0.5) * pow(2.0 * abs(uv.y - 0.5), 2.0) * range;
  return up * cos(theta) + (east * cos(azi) + north * sin(azi)) * sin(theta);
}
`;
}

function checkedRange(source, name, functionRange) {
  const r = functionRange(source, name);
  if (!r || !Number.isInteger(r.start) || !Number.isInteger(r.end)
      || r.start < 0 || r.end <= r.start || r.end > source.length
      || source.slice(r.start, r.end) !== r.text || !r.text.startsWith(`fn ${name}(`)
      || source.split(`fn ${name}(`).length !== 2) {
    throw Error('Specular sky view function range drift: ' + name);
  }
  return r;
}

export function createSpecularSkyViewSources({ producerBase, solarSource, selectModule, functionRange } = {}) {
  if (typeof producerBase !== 'string' || !producerBase.trim()
      || typeof solarSource !== 'string' || !solarSource.trim()
      || typeof selectModule !== 'function' || typeof functionRange !== 'function') {
    throw TypeError('Canonical atmosphere/Solar sources and selector functions required');
  }
  if (RESERVED.test(producerBase) || RESERVED.test(solarSource)
      || /@group\s*\(\s*2\s*\)/.test(producerBase)) {
    throw Error('Specular sky view name/binding collision');
  }
  // The complete Solar module owns scratch0/tile1; no other group2 slot is free.
  const group2 = [...solarSource.matchAll(/@group\s*\(\s*2\s*\)\s*@binding\s*\(\s*(\d+)\s*\)/g)];
  if (group2.length !== 2 || group2.map(m => +m[1]).sort().join(',') !== '0,1'
      || [...solarSource.matchAll(/@group\s*\(\s*2\s*\)/g)].length !== 2) {
    throw Error('Specular sky view Solar binding collision or missing scratch/tile');
  }
  const declarations = group2.map(m => solarSource.slice(m.index, solarSource.indexOf(';', m.index) + 1));
  if (!declarations.some(s => /@binding\s*\(\s*0\s*\)\s+var<storage,\s*read_write>\s+specularStageRecords:\s*array<Specular(?:Compact|Continuation)Pixel>;/.test(s))
      || !declarations.some(s => /@binding\s*\(\s*1\s*\)\s+var<uniform>\s+glassTile:\s*GlassTileParams;/.test(s))) {
    throw Error('Specular sky view Solar scratch/tile type drift');
  }
  const sky = checkedRange(solarSource, 'getSkyColorInternal', functionRange);
  if (!sky.text.startsWith('fn getSkyColorInternal(rd: vec3f, allowClouds: f32) -> vec3f {')
      || sky.text.split(ANCHOR).length !== 2) {
    throw Error('Specular sky view atmosphere marker/type drift');
  }
  const main = checkedRange(solarSource, 'specularMain', functionRange);
  const solar = checkedRange(solarSource, 'specularSolarLight', functionRange);
  const segment = checkedRange(solarSource, 'integrateAtmosphereSegment', functionRange);
  if (!main.text.startsWith('fn specularMain(@builtin(global_invocation_id) gid: vec3u) {')
      || !main.text.includes('specularSolarLight(')
      || !solar.text.startsWith('fn specularSolarLight(leaf: SpecularContinuationLeaf, waterMode: bool) -> vec3f {')
      || !segment.text.startsWith('fn integrateAtmosphereSegment(rd: vec3f, maxDist: f32, traceBody: bool) -> vec4f {')) {
    throw Error('Specular sky view Solar entry/integral type drift');
  }
  const integral = checkedRange(producerBase, 'integrateAtmosphere', functionRange);
  if (!integral.text.startsWith('fn integrateAtmosphere(rd: vec3f, maxDist: f32) -> vec4f {')) {
    throw Error('Specular sky view atmosphere type drift');
  }
  const producer = selectModule(producerBase + mappingWGSL() + `
@group(2) @binding(0) var skyViewLutOutput: texture_storage_2d<rgba16float, write>;
@compute @workgroup_size(8, 8)
fn specularSkyViewMain(@builtin(global_invocation_id) gid: vec3u) {
  let dims = textureDimensions(skyViewLutOutput);
  if (gid.x >= dims.x || gid.y >= dims.y) { return; }
  let uv = vec2f((f32(gid.x) + 0.5) / f32(dims.x), f32(gid.y) / max(f32(dims.y) - 1.0, 1.0));
  let rd = skyViewLutDirection(uv);
  let atmosphere = integrateAtmosphere(rd, -1.0);
  textureStore(skyViewLutOutput, vec2i(gid.xy), atmosphere);
}
`, 'specularSkyViewMain');
  if (typeof producer !== 'string' || !producer.trim()) {
    throw TypeError('Specular sky view selected producer source required');
  }
  const consumer = `
struct SpecularSkyViewDemand {
  eligible: u32, admitted: u32, generation: u32, completion: u32,
  dispatch: vec4u,
}
@group(2) @binding(2) var skyViewLutTexture: texture_2d<f32>;
@group(2) @binding(3) var skyViewLutSampler: sampler;
@group(2) @binding(4) var<uniform> skyDemand: SpecularSkyViewDemand;
fn sampleSkyViewLut(rd: vec3f) -> vec4f {
  let uv = skyViewLutUv(rd);
  let dims = vec2f(textureDimensions(skyViewLutTexture));
  // Include both poles in the grid; map their values to texel centres.
  let sampleUv = vec2f(uv.x, (uv.y * (dims.y - 1.0) + 0.5) / dims.y);
  return textureSampleLevel(skyViewLutTexture, skyViewLutSampler, sampleUv, 0.0);
}
` + mappingWGSL() + solarSource.slice(0, sky.start)
    + sky.text.replace(ANCHOR, REPLACEMENT) + solarSource.slice(sky.end);
  return Object.freeze({ producer, consumer });
}
