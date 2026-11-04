import './global-relief.js';

/** Binding-free fine-layer sampler; caller supplies the canonical global height. */
export function createFineReliefLodSamplingWGSL({ storageName = 'globalRelief', prefix = 'fineLod', headerValidated = false } = {}) {
  if (typeof headerValidated !== 'boolean') throw TypeError('Explicit header validation policy required');
  for (const name of [storageName, prefix]) {
    if (typeof name !== 'string' || !/^[A-Za-z][A-Za-z0-9_]*$/.test(name)) throw TypeError('WGSL identifier');
  }
  return `
fn ${prefix}Finite(v: f32) -> bool {
  return (bitcast<u32>(v) & 0x7fffffffu) < 0x7f800000u;
}

fn ${prefix}HeaderOk() -> bool {
  let n = arrayLength(&${storageName});
  if (n < 24u) { return false; }
  for (var i = 0u; i < 16u; i++) { if (!${prefix}Finite(${storageName}[i])) { return false; } }
  if (${storageName}[0] != 5.0 || ${storageName}[1] != 0.0
    || ${storageName}[4] != 0.0 || ${storageName}[5] != 0.0 || ${storageName}[6] != 0.0
    || ${storageName}[13] != 0.5 || ${storageName}[14] != 10800.0) { return false; }
  let w = ${storageName}[2]; let h = ${storageName}[3];
  if (!(w >= 4.0 && w <= 4320.0 && h >= 2.0 && h <= 2160.0
    && w == h * 2.0 && w == floor(w) && h == floor(h))) { return false; }
  let d = 16u + u32(w) * u32(h);
  if (d > n || n - d < 8u || ${storageName}[15] != f32(d)) { return false; }
  for (var i = 0u; i < 8u; i++) { if (!${prefix}Finite(${storageName}[d + i])) { return false; } }
  let width = ${storageName}[d + 1u]; let height = ${storageName}[d + 2u];
  let level = ${storageName}[d + 4u];
  if (!(width >= 2.0 && width <= 602.0 && height == width && width == floor(width)
    && level >= 0.0 && level <= 10.0 && level == floor(level))) { return false; }
  var expected = 602u;
  for (var i = 0u; i < u32(level); i++) { expected = (expected / 2u) + 1u; }
  if (u32(width) != expected || ${storageName}[10] != width
    || ${storageName}[d] != 1.0 || ${storageName}[9] != f32(d + 8u)
    || ${storageName}[d + 3u] != f32(d + 8u)
    || ${storageName}[d + 5u] != 601.0 || ${storageName}[d + 6u] != 60.0
    || ${storageName}[d + 7u] != 0.5 || n - d - 8u != expected * expected) { return false; }
  let x = ${storageName}[11]; let y = ${storageName}[12];
  return x >= 0.0 && x < 72.0 && x == floor(x)
    && y >= 1.0 && y <= 33.0 && y == floor(y);
}
// Inputs are latitude [-90,90], NORMALIZED longitude [-180,180], and the
// canonical global parent's height. Normalize in the world layer before f32 upload.
// (height, valid). An invalid result must fall back, never mean zero terrain.
fn ${prefix}Sample(latLon: vec2f, parent: f32) -> vec2f {
  if (!${prefix}Finite(latLon.x) || !${prefix}Finite(latLon.y) || !${prefix}Finite(parent)
    || abs(latLon.x) > 90.0 || abs(latLon.y) > 180.0${headerValidated ? '' : ` || !${prefix}HeaderOk()`}) { return vec2f(0.0); }
  var east = latLon.y + 180.0 - ${storageName}[11] * 5.0;
  east = east - 360.0 * floor(east / 360.0);
  let coordinate = vec2f(east, 90.0 - ${storageName}[12] * 5.0 - latLon.x);
  if (any(coordinate <= vec2f(0.0)) || any(coordinate >= vec2f(10.0))) { return vec2f(parent, 1.0); }
  let edges = min(coordinate, vec2f(10.0) - coordinate);
  let weights = smoothstep(vec2f(0.0), vec2f(0.5), edges);
  let d = u32(${storageName}[15]); let size = u32(${storageName}[10]);
  var cell = coordinate * 60.0 + vec2f(0.5);
  // Preserve canonical L0 arithmetic rather than divide/multiply by 601.
  if (${storageName}[d + 4u] != 0.0) { cell = (cell / 601.0) * f32(size - 1u); }
  let ij = min(vec2u(floor(cell)), vec2u(size - 2u));
  let f = cell - vec2f(ij);
  let at = u32(${storageName}[9]) + ij.y * size + ij.x;
  let a = ${storageName}[at]; let b = ${storageName}[at + 1u];
  let c = ${storageName}[at + size]; let e = ${storageName}[at + size + 1u];
  if (!${prefix}Finite(a) || !${prefix}Finite(b) || !${prefix}Finite(c) || !${prefix}Finite(e)) { return vec2f(0.0); }
  let fine = mix(mix(a, b, f.x), mix(c, e, f.x), f.y);
  let height = mix(parent, fine, weights.x * weights.y);
  if (!${prefix}Finite(height)) { return vec2f(0.0); }
  return vec2f(height, 1.0);
}
`;
}

/** Complete parent/fine sampling; production coarse formulas have one shared source. */
export function createFineReliefLodGeographicSamplingWGSL(options = {}) {
  const fine = createFineReliefLodSamplingWGSL(options);
  const { storageName = 'globalRelief', prefix = 'fineLod', headerValidated = false } = options;
  const coarse = globalThis.EngineShaderChunks.webgpuRay.createGlobalReliefCoarseHeightWGSL({
    storageName, prefix: `${prefix}Parent`, readFunction: `${prefix}ParentRead`, headerExpression: '16' });
  return fine + `
fn ${prefix}ParentRead(index: i32) -> f32 {
  return ${storageName}[u32(index)];
}
${coarse}
fn ${prefix}GeographicSample(latLon: vec2f) -> vec2f {
  if (!${prefix}Finite(latLon.x) || !${prefix}Finite(latLon.y)
    || abs(latLon.x) > 90.0 || abs(latLon.y) > 180.0${headerValidated ? '' : ` || !${prefix}HeaderOk()`}) { return vec2f(0.0); }
  let parent = ${prefix}ParentCoarseHeight(latLon.x, latLon.y);
  if (!${prefix}Finite(parent)) { return vec2f(0.0); }
  return ${prefix}Sample(latLon, parent);
}
`;
}
