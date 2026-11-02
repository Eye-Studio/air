import { buildViewSkyField } from './view-sky-field.mjs';

export const DEMAND_SKY_SIZE = 512;

// World-axis octahedral coordinates, with sign(0) deliberately positive.
export function demandSkyOctEncode(rd) {
  if (!Array.isArray(rd) || rd.length !== 3 || !rd.every(Number.isFinite)) return null;
  const scale = Math.max(...rd.map(Math.abs));
  if (!(scale > 0) || scale > 3.402823e38) return null;
  const v = rd.map(x => x / scale), sum = v.reduce((s, x) => s + Math.abs(x), 0);
  let [x, y, z] = v.map(x => x / sum);
  if (z < 0) [x, y] = [(1 - Math.abs(y)) * (x < 0 ? -1 : 1), (1 - Math.abs(x)) * (y < 0 ? -1 : 1)];
  return [x * 0.5 + 0.5, y * 0.5 + 0.5];
}

export function demandSkyOctDecode(uv) {
  let x = uv[0] * 2 - 1, y = uv[1] * 2 - 1;
  const z = 1 - Math.abs(x) - Math.abs(y);
  if (z < 0) [x, y] = [(1 - Math.abs(y)) * (x < 0 ? -1 : 1), (1 - Math.abs(x)) * (y < 0 ? -1 : 1)];
  const norm = Math.hypot(x, y, z);
  return [x / norm, y / norm, z / norm];
}

export function demandSkyTaps(rd) {
  const uv = demandSkyOctEncode(rd);
  if (!uv) return null;
  const p = uv.map(x => x * DEMAND_SKY_SIZE - 0.5), lo = p.map(Math.floor);
  if (lo.some(x => x < 0 || x + 1 >= DEMAND_SKY_SIZE)) return null;
  return { indices: [lo[1] * 512 + lo[0], lo[1] * 512 + lo[0] + 1,
    (lo[1] + 1) * 512 + lo[0], (lo[1] + 1) * 512 + lo[0] + 1], weight: p.map((x, i) => x - lo[i]) };
}

export const demandSkyMappingWGSL = `
const demandSkySize: u32 = 512u;
fn demandSkySign(v: vec2f) -> vec2f {
  return select(vec2f(1.0), vec2f(-1.0), v < vec2f(0.0));
}
fn demandSkyOctEncode(rd: vec3f) -> vec2f {
  if (!all(abs(rd) <= vec3f(3.402823e38))) { return vec2f(-1.0); }
  let scale = max(max(abs(rd.x), abs(rd.y)), abs(rd.z));
  if (!(scale > 0.0)) { return vec2f(-1.0); }
  let v = rd / scale;
  let n = v / (abs(v.x) + abs(v.y) + abs(v.z));
  var p = n.xy;
  if (n.z < 0.0) { p = (vec2f(1.0) - abs(p.yx)) * demandSkySign(p); }
  return p * 0.5 + vec2f(0.5);
}
fn demandSkyOctDecode(uv: vec2f) -> vec3f {
  let p = uv * 2.0 - vec2f(1.0);
  var n = vec3f(p, 1.0 - abs(p.x) - abs(p.y));
  if (n.z < 0.0) { n = vec3f((vec2f(1.0) - abs(p.yx)) * demandSkySign(p), n.z); }
  return normalize(n);
}
fn demandSkyCoord(rd: vec3f) -> vec2f {
  let uv = demandSkyOctEncode(rd);
  let coord = uv * f32(demandSkySize) - vec2f(0.5);
  let lo = floor(coord);
  if (!all(lo >= vec2f(0.0)) || !all(lo + vec2f(1.0) < vec2f(f32(demandSkySize)))) {
    return vec2f(-1.0);
  }
  return coord;
}
`;

const flags = (group, binding) => `@group(${group}) @binding(${binding}) var<storage, read_write> demandSkyFlags: array<atomic<u32>>;`;
const field = (group, binding, access) => `@group(${group}) @binding(${binding}) var demandSkyField: texture_storage_2d<rgba32float, ${access}>;`;
const mark = `
fn demandSkyMark(rd: vec3f) {
  let coord = demandSkyCoord(rd);
  if (!all(coord >= vec2f(0.0)) || arrayLength(&demandSkyFlags) < demandSkySize * demandSkySize) { return; }
  let lo = vec2u(floor(coord));
  let index = lo.y * demandSkySize + lo.x;
  atomicOr(&demandSkyFlags[index], 1u);
  atomicOr(&demandSkyFlags[index + 1u], 1u);
  atomicOr(&demandSkyFlags[index + demandSkySize], 1u);
  atomicOr(&demandSkyFlags[index + demandSkySize + 1u], 1u);
}
`;
const valid = `
fn demandSkyValid(v: vec4f) -> bool {
  return v.a >= 0.0 && v.a <= 1.0 && all(abs(v) <= vec4f(3.402823e38));
}
`;

// Parse the supplied compact ABI instead of assuming offsets from a name alone.
function validateSpecularAbi(source) {
  const types = { f32: [4, 4], vec2f: [8, 8], vec3f: [12, 16], vec4f: [16, 16] };
  const layouts = {};
  for (const name of ['Hit', 'SpecularStageBase', 'SpecularContinuationLeaf', 'SpecularCompactPixel']) {
    const matches = [...source.matchAll(new RegExp(`\\bstruct\\s+${name}\\s*\\{([^}]*)\\}`, 'g'))];
    const body = matches[0]?.[1].replace(/\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g, '');
    const pattern = /(\w+)\s*:\s*(\w+)\s*,/g;
    if (matches.length !== 1 || !body || body.replace(pattern, '').trim()) throw Error('Demand sky unsupported compact ABI');
    let size = 0, alignment = 1;
    const members = {};
    for (const [, member, type] of body.matchAll(pattern)) {
      if (!types[type] || members[member]) throw Error('Demand sky unsupported ABI member');
      const [bytes, align] = types[type];
      size = Math.ceil(size / align) * align;
      members[member] = { offset: size, type }; size += bytes; alignment = Math.max(alignment, align);
    }
    types[name] = [Math.ceil(size / alignment) * alignment, alignment]; layouts[name] = members;
  }
  const at = (s, m, o, t) => layouts[s][m]?.offset === o && layouts[s][m]?.type === t;
  if (types.Hit[0] !== 96 || types.SpecularStageBase[0] !== 192 || types.SpecularContinuationLeaf[0] !== 176 ||
      types.SpecularCompactPixel[0] !== 384 || !at('Hit', 't', 0, 'f32') ||
      !at('SpecularCompactPixel', 'isSpecular', 0, 'f32') || !at('SpecularCompactPixel', 'base', 16, 'SpecularStageBase') ||
      !at('SpecularStageBase', 'applyReflection', 0, 'f32') || !at('SpecularCompactPixel', 'leaf', 208, 'SpecularContinuationLeaf') ||
      !at('SpecularContinuationLeaf', 'rd', 16, 'vec3f') || !at('SpecularContinuationLeaf', 'hit', 32, 'Hit') ||
      source.split('var<storage, read_write> specularStageRecords: array<SpecularCompactPixel>;').length !== 2) {
    throw Error('Demand sky compact ABI drift');
  }
}

function replaceOne(source, anchor, replacement) {
  const at = source.indexOf(anchor);
  if (at < 0 || source.indexOf(anchor, at + anchor.length) >= 0) throw Error('Demand sky canonical anchor drift');
  return source.slice(0, at) + replacement + source.slice(at + anchor.length);
}

export function buildDemandSkyField({ directPrepare, specularSolar, functionRange, selectStageModuleSource } = {}) {
  if ([directPrepare, specularSolar].some(s => typeof s === 'string' && /\bdemandSky\w*\b/.test(s))) {
    throw Error('Demand sky name collision');
  }
  // Reuse the established clear/dry, camera, binding and integral policy checks.
  buildViewSkyField({ directPrepare, specularSolar, functionRange, selectStageModuleSource });
  validateSpecularAbi(specularSolar);
  const select = (source, entry) => {
    try { return selectStageModuleSource(source, entry); }
    catch (error) {
      if (!/^Unknown stage module dependency: atomic(?:Load|Store|Or)$/.test(error.message)) throw error;
      // Older selectors lack these WGSL builtins. Temporary declarations teach
      // dependency discovery only; none are present in the compiled module.
      const shims = ['atomicLoad', 'atomicStore', 'atomicOr'].map(n => `\nfn ${n}() {}\n`);
      let result = selectStageModuleSource(source + shims.join(''), entry);
      for (const shim of shims) result = result.replace(shim, '');
      if (/\bfn\s+atomic(?:Load|Store|Or)\b/.test(result)) throw Error('Demand sky selector shim leaked');
      return result;
    }
  };
  const consumer = (source, entry) => {
    let count = 0;
    for (const name of ['getSkyColorInternal', 'getPrimarySkyColorFromProMiss']) {
      if (!new RegExp(`\\bfn\\s+${name}\\s*\\(`).test(source)) continue;
      const r = functionRange(source, name);
      const call = 'integrateAtmosphereSegment(rd, bodyBlockRay, false)';
      const text = replaceOne(r.text, 'let atmosphere = ' + call + ';',
        'let atmosphere = demandSkyAtmosphere(rd, bodyBlockRay);');
      source = source.slice(0, r.start) + text + source.slice(r.end); count++;
    }
    if (!count) throw Error('Demand sky missing consumer');
    const wet = /\bfn\s+waterContains\s*\(/.test(source);
    const lookup = `
fn demandSkyLookup(rd: vec3f, bodyBlockRay: f32) -> vec4f {
  if (!(bodyBlockRay <= 0.0) || !(u.atmosphereParams.z > 0.5)${wet ? ' || waterContains(uCamPos())' : ''}) {
    return vec4f(0.0, 0.0, 0.0, -1.0);
  }
  let coord = demandSkyCoord(rd);
  if (!all(coord >= vec2f(0.0)) || any(textureDimensions(demandSkyField) != vec2u(demandSkySize))) {
    return vec4f(0.0, 0.0, 0.0, -1.0);
  }
  let lo = vec2i(floor(coord));
  let a = textureLoad(demandSkyField, lo);
  let b = textureLoad(demandSkyField, lo + vec2i(1, 0));
  let c = textureLoad(demandSkyField, lo + vec2i(0, 1));
  let d = textureLoad(demandSkyField, lo + vec2i(1, 1));
  if (!(demandSkyValid(a) && demandSkyValid(b) && demandSkyValid(c) && demandSkyValid(d))) {
    return vec4f(0.0, 0.0, 0.0, -1.0);
  }
  let weight = fract(coord);
  return mix(mix(a, b, weight.x), mix(c, d, weight.x), weight.y);
}
fn demandSkyAtmosphere(rd: vec3f, bodyBlockRay: f32) -> vec4f {
  let cached = demandSkyLookup(rd, bodyBlockRay);
  if (cached.a >= 0.0) { return cached; }
  return integrateAtmosphereSegment(rd, bodyBlockRay, false);
}
`;
    return selectStageModuleSource(source + field(1, 10, 'read') + demandSkyMappingWGSL + valid + lookup, entry);
  };
  const r = functionRange(directPrepare, 'directMain');
  const prefix = directPrepare.slice(0, r.start);
  const attributes = prefix.match(/@compute\s*@workgroup_size\([^)]*\)\s*$/);
  if (!attributes) throw Error('Demand sky unsupported Direct entry attributes');
  const seed = (prefix.slice(0, attributes.index) + directPrepare.slice(r.end))
    .replace(/@group\([12]\)\s*@binding\(\d+\)\s*var[^;]+;/g, '');
  if (/@group\([12]\)/.test(seed)) throw Error('Demand sky unsupported seed resource declaration');
  const producer = select(seed + flags(1, 0) + field(1, 1, 'write') + demandSkyMappingWGSL + valid + `
@compute @workgroup_size(8, 8)
fn demandSkyProduceMain(@builtin(global_invocation_id) gid: vec3u) {
  if (any(gid.xy >= vec2u(demandSkySize)) || any(textureDimensions(demandSkyField) != vec2u(demandSkySize)) ||
      arrayLength(&demandSkyFlags) < demandSkySize * demandSkySize) { return; }
  let index = gid.y * demandSkySize + gid.x;
  let state = atomicLoad(&demandSkyFlags[index]);
  if ((state & 1u) == 0u || (state & 2u) != 0u) { return; }
  let rd = demandSkyOctDecode((vec2f(gid.xy) + vec2f(0.5)) / f32(demandSkySize));
  let layer = integrateAtmosphereSegment(rd, -1.0, false);
  if (demandSkyValid(layer)) {
    textureStore(demandSkyField, vec2i(gid.xy), layer);
    atomicOr(&demandSkyFlags[index], 2u);
  }
}
`, 'demandSkyProduceMain');
  const primaryMark = select(seed + flags(1, 1) +
    '@group(1) @binding(0) var demandSkyPrimaryHit: texture_storage_2d<rgba32float, read>;\n' + demandSkyMappingWGSL + mark + `
@compute @workgroup_size(8, 8)
fn demandSkyPrimaryMain(@builtin(global_invocation_id) gid: vec3u) {
  if (any(gid.xy >= vec2u(uResolution()))) { return; }
  let pixel = proPixelCoord(gid);
  let dims = textureDimensions(demandSkyPrimaryHit);
  if (any(pixel < vec2i(0)) || any(vec2u(pixel) >= dims)) { return; }
  if (!(textureLoad(demandSkyPrimaryHit, pixel).w < 0.0)) { return; }
  demandSkyMark(proCameraRay(proScreenUv(pixel, dims), vec2f(0.0), 0.0));
}
`, 'demandSkyPrimaryMain');
  const specularMark = select(flags(0, 2) + demandSkyMappingWGSL + mark + `
struct Scan { count: u32, }
@group(0) @binding(0) var<uniform> demandSkyScan: Scan;
@group(0) @binding(1) var<storage, read> demandSkyRecords: array<u32>;
@compute @workgroup_size(64)
fn demandSkySpecularMain(@builtin(global_invocation_id) gid: vec3u) {
  let index = gid.x;
  if (index >= demandSkyScan.count || index >= arrayLength(&demandSkyRecords) / 96u) { return; }
  let base = index * 96u;
  if (!(bitcast<f32>(demandSkyRecords[base]) >= 0.5) ||
      !(bitcast<f32>(demandSkyRecords[base + 4u]) >= 0.5) ||
      !(bitcast<f32>(demandSkyRecords[base + 60u]) < 0.0)) { return; }
  let rd = vec3f(bitcast<f32>(demandSkyRecords[base + 56u]),
    bitcast<f32>(demandSkyRecords[base + 57u]), bitcast<f32>(demandSkyRecords[base + 58u]));
  demandSkyMark(rd);
}
`, 'demandSkySpecularMain');
  const clear = select(flags(0, 0) + field(0, 1, 'write') + demandSkyMappingWGSL + `
@compute @workgroup_size(8, 8)
fn demandSkyClearMain(@builtin(global_invocation_id) gid: vec3u) {
  if (any(gid.xy >= vec2u(demandSkySize)) || any(textureDimensions(demandSkyField) != vec2u(demandSkySize)) ||
      arrayLength(&demandSkyFlags) < demandSkySize * demandSkySize) { return; }
  atomicStore(&demandSkyFlags[gid.y * demandSkySize + gid.x], 0u);
  textureStore(demandSkyField, vec2i(gid.xy), vec4f(0.0, 0.0, 0.0, -1.0));
}
`, 'demandSkyClearMain');
  return { producer, primaryMark, specularMark, directPrepare: consumer(directPrepare, 'directMain'),
    specularSolar: consumer(specularSolar, 'specularMain'), clear };
}
