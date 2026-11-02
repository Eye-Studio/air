// Opt-in current-frame angular interpolation, not a nearest-hit certificate.
const screenPolicy = `fn proScreenUv(pixel: vec2i, dims: vec2u) -> vec2f {
  var frag = vec2f(f32(pixel.x) + 0.5, f32(pixel.y) + 0.5);
  frag.x = frag.x - uEyeOffsetX();
  var baseUv = (frag - 0.5 * uResolution()) / uResolution().y;
  baseUv.y = -baseUv.y;
  let coverage = coverageSampleFramebufferOffset(u.orbitalDetail.w);
  if (u.orbitalDetail.w != 0.0) {
    let resY = uResolution().y;
    baseUv.x = baseUv.x + coverage.x / resY;
    baseUv.y = baseUv.y + coverage.y * u.prevCamRight.w / resY;
  }
  return baseUv;
}`;
const cameraPolicy = `fn proCameraRay(baseUv: vec2f, lensDisk: vec2f, dofOn: f32) -> vec3f {
  let forward = uCamForward();
  let right = uCamRight();
  let up = uCamUp();
  let fovScale = tan(radians(uFov()) * 0.5);
  let rdIdeal = normalize(forward + baseUv.x * fovScale * right + baseUv.y * fovScale * up);
  var camPos = uCamPos();
  var rd = rdIdeal;
  if (dofOn > 0.5 && uAperture() > 0.0001) {
    let lensRadius = uAperture() * 0.5;
    let lensOffset = (right * lensDisk.x + up * lensDisk.y) * lensRadius;
    camPos = uCamPos() + lensOffset;
    let focusPoint = uCamPos() + rdIdeal * uFocusDist();
    rd = normalize(focusPoint - camPos);
  }
  return rd;
}`;
const compact = s => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '').replace(/\s+/g, '');
const binding = access => `\n@group(1) @binding(10) var viewSkyField: texture_storage_2d<rgba16float, ${access}>;\n`;
const valid = `
fn viewSkyFieldValid(v: vec4f) -> bool {
  return v.a >= 0.0 && all(abs(v) <= vec4f(65504.0));
}
`;
const lookup = wet => `${valid}
fn viewSkyFieldAtmosphere(rd: vec3f, bodyBlockRay: f32) -> vec4f {
  if (!(bodyBlockRay <= 0.0) || !(u.atmosphereParams.z > 0.5)${wet ? ' || waterContains(uCamPos())' : ''}) {
    return integrateAtmosphereSegment(rd, bodyBlockRay, false);
  }
  let scale = max(max(abs(rd.x), abs(rd.y)), abs(rd.z));
  if (!(scale > 0.0 && scale <= 3.402823e38)) {
    return integrateAtmosphereSegment(rd, bodyBlockRay, false);
  }
  let direction = normalize(rd / scale);
  let forward = uCamForward();
  let right = uCamRight();
  let up = uCamUp();
  // Invert the actual basis, not an assumed orthogonal camera frame.
  let determinant = dot(forward, cross(right, up));
  let z = dot(direction, cross(right, up)) / determinant;
  let fovScale = tan(radians(uFov()) * 0.5);
  let uv = vec2f(dot(direction, cross(up, forward)), dot(direction, cross(forward, right)))
    / (determinant * z * fovScale);
  if (!(z > 0.0 && abs(determinant) > 1.0e-6 && fovScale > 0.0) ||
      !all(abs(uv) <= vec2f(3.402823e38))) {
    return integrateAtmosphereSegment(rd, bodyBlockRay, false);
  }
  let view = uResolution();
  var coverage = vec2f(0.0);
  if (u.orbitalDetail.w != 0.0) { coverage = coverageSampleFramebufferOffset(u.orbitalDetail.w); }
  // Quad centres are local framebuffer coordinates (2*q + 1), not pixel indices.
  let frag = vec2f(uv.x * view.y - coverage.x + 0.5 * view.x,
    -uv.y * view.y + coverage.y * u.prevCamRight.w + 0.5 * view.y);
  let coarse = (frag - vec2f(1.0)) * 0.5;
  let dims = textureDimensions(viewSkyField);
  if (!all(view > vec2f(0.0)) || any(dims != vec2u(ceil(view * 0.5))) ||
      !all(coarse >= vec2f(0.0)) || !all(coarse < vec2f(dims) - vec2f(1.0))) {
    return integrateAtmosphereSegment(rd, bodyBlockRay, false);
  }
  let lo = vec2i(floor(coarse));
  let a = textureLoad(viewSkyField, lo);
  let b = textureLoad(viewSkyField, lo + vec2i(1, 0));
  let c = textureLoad(viewSkyField, lo + vec2i(0, 1));
  let d = textureLoad(viewSkyField, lo + vec2i(1, 1));
  if (!(viewSkyFieldValid(a) && viewSkyFieldValid(b) && viewSkyFieldValid(c) && viewSkyFieldValid(d))) {
    return integrateAtmosphereSegment(rd, bodyBlockRay, false);
  }
  let weight = fract(coarse);
  return mix(mix(a, b, weight.x), mix(c, d, weight.x), weight.y);
}
`;

export function buildViewSkyField({ directPrepare, specularSolar, functionRange, selectStageModuleSource } = {}) {
  if (typeof functionRange !== 'function' || typeof selectStageModuleSource !== 'function' ||
      [directPrepare, specularSolar].some(s => typeof s !== 'string' || !s.length || s.length > 2 ** 22)) {
    throw Error('View sky field requires canonical pruned sources and selectors');
  }
  const fn = (s, n) => functionRange(s, n).text;
  const has = (s, n) => new RegExp(`\\bfn\\s+${n}\\s*\\(`).test(s);
  for (const [s, entry] of [[directPrepare, 'directMain'], [specularSolar, 'specularMain']]) {
    if (/\bviewSkyField\w*\b/.test(s) || /@group\s*\(\s*1\s*\)\s*@binding\s*\(\s*10\s*\)/.test(s) ||
        /@binding\s*\(\s*10\s*\)\s*@group\s*\(\s*1\s*\)/.test(s)) throw Error('View sky field binding10/name collision');
    if (selectStageModuleSource(s, entry) !== s) throw Error('View sky field input must be pruned');
    const dryRecord = entry === 'directMain' ? 'DirectCompactPixel' : 'SpecularCompactPixel';
    if (!new RegExp(`\\bstruct ${dryRecord}\\b`).test(s) ||
        !/var gbufHit0:\s*texture_storage_2d<rgba32float,\s*read>/.test(s) ||
        compact(fn(s, 'integrateClouds')) !== 'fnintegrateClouds(rd:vec3f,maxDist:f32)->vec4f{returnvec4f(0.0);}') {
      throw Error('View sky field supports clear dry canonical graphs only');
    }
    if (has(s, 'waterContains') && compact(fn(s, 'waterContains')) !== 'fnwaterContains(p:vec3f)->bool{returnfalse;}') {
      throw Error('View sky field requires dry water policy');
    }
    fn(s, 'integrateAtmosphereSegment');
  }
  for (const [name, policy] of [['proScreenUv', screenPolicy], ['proCameraRay', cameraPolicy]]) {
    if (compact(fn(directPrepare, name)) !== compact(policy)) throw Error(`View sky field ${name} policy drift`);
  }
  if (fn(directPrepare, 'integrateAtmosphereSegment') !== fn(specularSolar, 'integrateAtmosphereSegment')) {
    throw Error('View sky field atmosphere policy mismatch');
  }
  // Restore only function dependencies lost to Specular's entrypoint pruning.
  const copyHelpers = source => {
    const visited = new Set();
    const copy = name => {
      if (visited.has(name)) return;
      visited.add(name);
      const text = fn(directPrepare, name);
      if (has(source, name)) {
        if (compact(fn(source, name)) !== compact(text)) throw Error(`View sky field helper collision: ${name}`);
      } else source += '\n' + text;
      for (const m of text.matchAll(/\b(\w+)\s*\(/g)) if (has(directPrepare, m[1])) copy(m[1]);
    };
    for (const n of ['proScreenUv', 'proCameraRay', 'uResolution', 'uEyeOffsetX']) copy(n);
    if (has(directPrepare, 'waterContains')) copy('waterContains');
    return source;
  };
  const consumer = (source, entry) => {
    let count = 0;
    for (const name of ['getSkyColorInternal', 'getPrimarySkyColorFromProMiss']) {
      if (!has(source, name)) continue;
      const r = functionRange(source, name);
      const call = 'integrateAtmosphereSegment(rd, bodyBlockRay, false)';
      if (r.text.split(call).length !== 2 || !r.text.includes('let atmosphere = ' + call + ';')) {
        throw Error(`View sky field missing/ambiguous atmosphere policy: ${name}`);
      }
      source = source.slice(0, r.start) + r.text.replace(call, 'viewSkyFieldAtmosphere(rd, bodyBlockRay)') + source.slice(r.end);
      count++;
    }
    if (!count) throw Error('View sky field missing sky consumer policy');
    source = copyHelpers(source);
    return selectStageModuleSource(source + binding('read') + lookup(has(source, 'waterContains')), entry);
  };
  const r = functionRange(directPrepare, 'directMain');
  const prefix = directPrepare.slice(0, r.start);
  const attributes = prefix.match(/@compute\s*@workgroup_size\([^)]*\)\s*$/);
  if (!attributes) throw Error('View sky field unsupported Direct entry attributes');
  const wet = has(directPrepare, 'waterContains');
  const main = `@compute @workgroup_size(8, 8)
fn viewSkyFieldMain(@builtin(global_invocation_id) gid: vec3u) {
  let q = vec2i(gid.xy);
  let fieldDims = textureDimensions(viewSkyField);
  if (any(gid.xy >= fieldDims)) { return; }
  textureStore(viewSkyField, q, vec4f(0.0, 0.0, 0.0, -1.0));
  let view = vec2u(uResolution());
  let local = gid.xy * 2u;
  if (any(fieldDims != (view + vec2u(1)) / 2u) || any(local + vec2u(1) >= view) ||
      !(u.atmosphereParams.z > 0.5)${wet ? ' || waterContains(uCamPos())' : ''}) { return; }
  let pixel = vec2i(local) + vec2i(i32(uEyeOffsetX()), 0);
  let dims = textureDimensions(gbufHit0);
  if (any(pixel < vec2i(0)) || any(pixel + vec2i(1) >= vec2i(dims))) { return; }
  if (!(textureLoad(gbufHit0, pixel).w < 0.0 &&
        textureLoad(gbufHit0, pixel + vec2i(1, 0)).w < 0.0 &&
        textureLoad(gbufHit0, pixel + vec2i(0, 1)).w < 0.0 &&
        textureLoad(gbufHit0, pixel + vec2i(1, 1)).w < 0.0)) { return; }
  let uv = (proScreenUv(pixel, dims) + proScreenUv(pixel + vec2i(1, 1), dims)) * 0.5;
  let rd = proCameraRay(uv, vec2f(0.0), 0.0);
  let layer = integrateAtmosphereSegment(rd, -1.0, false);
  if (viewSkyFieldValid(layer)) { textureStore(viewSkyField, q, layer); }
}
`;
  const producer = selectStageModuleSource(prefix.slice(0, attributes.index) + main +
    directPrepare.slice(r.end) + binding('write') + valid, 'viewSkyFieldMain');
  return { producer, directPrepare: consumer(directPrepare, 'directMain'),
    specularSolar: consumer(specularSolar, 'specularMain') };
}
