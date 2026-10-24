export const WATER_OPTICAL_CACHE_RECORD_BYTES = 16;
export const WATER_OPTICAL_CACHE_RECORD_VERSION = 1;

// Linear HDR radiance, weighted reflection radiance, finite nonnegative weight.
// A projected-area microfacet estimator is not a probability and may exceed one.
// Validity covers metadata only: consumers must separately reject nonfinite HDR.
export const waterOpticalCacheRecordSource = /* wgsl */ `
fn waterOpticalCacheHalf(v:f32)->u32 {
  let bits=bitcast<u32>(v);let magnitude=bits&0x7fffffffu;let sign=(bits>>16u)&0x8000u;
  // pack2x16float outside finite binary16 range is indeterminate in WGSL.
  if(magnitude<=0x477fe000u){return pack2x16float(vec2f(v,0.0))&0xffffu;}
  if(magnitude>0x7f800000u){return sign|0x7e00u;}
  if(magnitude<0x477ff000u){return sign|0x7bffu;}
  return sign|0x7c00u;
}
fn waterOpticalCacheHalf2(v:vec2f)->u32 {
  return waterOpticalCacheHalf(v.x)|(waterOpticalCacheHalf(v.y)<<16u);
}
fn waterOpticalCachePack(color: vec3f, weightedReflection: vec3f, coefficient: f32) -> vec4u {
  var metadata = 0u;
  if (coefficient >= 0.0 && coefficient <= 3.402823466e38) {
    metadata = bitcast<u32>(coefficient) | 0x80000000u;
  }
  return vec4u(waterOpticalCacheHalf2(color.xy),
    waterOpticalCacheHalf2(vec2f(color.z, weightedReflection.x)),
    waterOpticalCacheHalf2(weightedReflection.yz), metadata);
}

fn waterOpticalCacheColorFinite(p:vec4u)->bool {
  return (p.x&0x7c00u)!=0x7c00u&&((p.x>>16u)&0x7c00u)!=0x7c00u&&(p.y&0x7c00u)!=0x7c00u;
}
fn waterOpticalCacheReflectionFinite(p:vec4u)->bool {
  return ((p.y>>16u)&0x7c00u)!=0x7c00u&&(p.z&0x7c00u)!=0x7c00u&&((p.z>>16u)&0x7c00u)!=0x7c00u;
}

fn waterOpticalCacheCoefficient(p: vec4u) -> f32 {
  return bitcast<f32>(p.w & 0x7fffffffu);
}

fn waterOpticalCacheValid(p: vec4u) -> bool {
  // Positive IEEE bits are ordered; this also rejects infinity and every NaN.
  return (p.w & 0x80000000u) != 0u && (p.w & 0x7fffffffu) < 0x7f800000u;
}

fn waterOpticalCacheColor(p: vec4u) -> vec3f {
  return vec3f(unpack2x16float(p.x), unpack2x16float(p.y).x);
}

fn waterOpticalCacheReflection(p: vec4u) -> vec3f {
  return vec3f(unpack2x16float(p.y).y, unpack2x16float(p.z));
}
`;

const scratch = new DataView(new ArrayBuffer(4));
function floatBits(value) {
  scratch.setFloat32(0, value, true);
  return scratch.getUint32(0, true);
}
function bitsFloat(bits) {
  scratch.setUint32(0, bits, true);
  return scratch.getFloat32(0, true);
}
function roundEven(value) {
  const floor = Math.floor(value);
  const remainder = value - floor;
  return floor + Number(remainder > 0.5 || (remainder === 0.5 && (floor & 1) !== 0));
}

// CPU reference: round to f32 first, then IEEE binary16, nearest/ties-to-even.
// NaNs stay NaNs (payload/sign are not a cross-GPU contract).
export function waterOpticalCacheFloat32ToFloat16(value) {
  const bits = floatBits(value);
  const sign = (bits >>> 16) & 0x8000;
  const exponent = (bits >>> 23) & 0xff;
  const fraction = bits & 0x7fffff;
  if (exponent === 255) return sign | (fraction === 0 ? 0x7c00 : 0x7e00);
  if (exponent < 102) return sign;
  if (exponent <= 112) {
    return sign | roundEven((0x800000 + fraction) / 2 ** (126 - exponent));
  }
  if (exponent >= 143) return sign | 0x7c00;
  return sign | (((exponent - 112) << 10) + roundEven(fraction / 8192));
}

export function waterOpticalCacheFloat16ToFloat32(bits) {
  const sign = (bits & 0x8000) !== 0 ? -1 : 1;
  const exponent = (bits >>> 10) & 31;
  const fraction = bits & 1023;
  if (exponent === 31) return fraction === 0 ? sign * Infinity : NaN;
  if (exponent === 0) return sign * fraction * 2 ** -24;
  return sign * (1024 + fraction) * 2 ** (exponent - 25);
}

function packPair(a, b) {
  return (waterOpticalCacheFloat32ToFloat16(a)
    | (waterOpticalCacheFloat32ToFloat16(b) << 16)) >>> 0;
}

export function encodeWaterOpticalCacheRecord(color, weightedReflection, coefficient) {
  const c = Math.fround(coefficient);
  const metadata = c >= 0 && Number.isFinite(c) ? (floatBits(c) | 0x80000000) >>> 0 : 0;
  return new Uint32Array([
    packPair(color[0], color[1]), packPair(color[2], weightedReflection[0]),
    packPair(weightedReflection[1], weightedReflection[2]), metadata,
  ]);
}

export function decodeWaterOpticalCacheRecord(p) {
  const magnitude = p[3] & 0x7fffffff;
  const half = waterOpticalCacheFloat16ToFloat32;
  return {
    valid: (p[3] & 0x80000000) !== 0 && magnitude < 0x7f800000,
    color: [half(p[0] & 0xffff), half(p[0] >>> 16), half(p[1] & 0xffff)],
    weightedReflection: [half(p[1] >>> 16), half(p[2] & 0xffff), half(p[2] >>> 16)],
    coefficient: bitsFloat(magnitude),
  };
}
