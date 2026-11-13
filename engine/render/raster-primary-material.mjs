export const RASTER_PRIMARY_STATIC_FLAGS = 128;
export const RASTER_PRIMARY_PLANET_FLAGS = 129;

function scalar(value, name, min, max) {
  if (!Number.isFinite(value) || value < min || value > max) {
    throw new RangeError(`${name} must be finite in [${min}, ${max}]`);
  }
  return value;
}

function validateMaterial(material) {
  if (!material || typeof material !== 'object') throw new TypeError('Material required');
  scalar(material.roughness, 'roughness', 0.04, 1);
  scalar(material.emission, 'emission', 0, 65504);
  scalar(material.reflectivity, 'reflectivity', 0, 1);
}

export function packRasterPrimaryFrame(frame, material, metersPerUnit) {
  if (!(frame instanceof Float32Array) || frame.length !== 104) {
    throw new TypeError('Frame must be a Float32Array of 104 floats');
  }
  if (!frame.every(Number.isFinite)) throw new RangeError('Frame must be finite');
  validateMaterial(material);
  const packed = new Float32Array(frame);
  if (metersPerUnit !== undefined) {
    scalar(metersPerUnit, 'metersPerUnit', 2 ** -16, 1e9);
    if (Math.fround(metersPerUnit) !== metersPerUnit) throw RangeError('Unit scale must be exactly F32 representable');
    packed[51] = metersPerUnit; // camera.w, scaled-primary capability only
  }
  packed[55] = material.roughness; // lightDirection.w
  packed[59] = material.emission; // lightRadiance.w
  packed[63] = material.reflectivity; // ambient.w
  return packed;
}

function pixelVector(value, name) {
  if (!(Array.isArray(value) || value instanceof Float32Array) || value.length !== 4) {
    throw new TypeError(`${name} must contain four numbers`);
  }
  for (const component of value) {
    if (!Number.isFinite(component)) throw new RangeError(`${name} must be finite`);
  }
}

// Static unlit ABI: hit0=(normal, metres), hit1=(albedo, reflectivity),
// hit2=(roughness, emission, flags128, sphereId=-1). No late radiance or motion.
export function decodeRasterPrimaryPixel(hit0, hit1, hit2) {
  pixelVector(hit0, 'hit0');
  pixelVector(hit1, 'hit1');
  pixelVector(hit2, 'hit2');
  if (hit2[2] !== RASTER_PRIMARY_STATIC_FLAGS && hit2[2] !== RASTER_PRIMARY_PLANET_FLAGS)
    throw new RangeError('Expected explicit static128 or planet129 material');
  if (!(hit0[3] > 0)) throw new RangeError('Metric depth must be positive');
  if (Math.abs(Math.hypot(hit0[0], hit0[1], hit0[2]) - 1) > 1e-3) {
    throw new RangeError('Normal must have unit length within 1e-3');
  }
  for (let i = 0; i < 3; i++) scalar(hit1[i], 'albedo', 0, 65504);
  const material = { roughness: hit2[0], emission: hit2[1], reflectivity: hit1[3] };
  validateMaterial(material);
  if (hit2[3] !== -1) throw new RangeError('Static raster sphereId must be -1');
  return {
    t: hit0[3], normal: [hit0[0], hit0[1], hit0[2]],
    color: [hit1[0], hit1[1], hit1[2]], ...material,
    flags: hit2[2], sphereId: -1,
  };
}
