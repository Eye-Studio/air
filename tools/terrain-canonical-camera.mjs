import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';

const wrapper = `
fn terrainPrimaryPixelRay(pixel:vec2i)->vec3f {
  let baseUv=proScreenUv(pixel,vec2u(uResolution()));
  return proCameraRay(baseUv,vec2f(0.0),0.0);
}
`;

function frameLayout(wgsl) {
  const structs = [...wgsl.matchAll(/\bstruct FrameUniforms\s*\{([^}]+)\}/g)];
  if (structs.length !== 1) throw new Error('Expected exactly one FrameUniforms');
  const members = structs[0][1].replace(/\/\/[^\n]*/g, '').split(',')
    .map(member => member.trim()).filter(Boolean);
  const offsets = new Map();
  for (const member of members) {
    const match = /^(\w+)\s*:\s*vec4f$/.exec(member);
    if (!match || offsets.has(match[1])) throw new Error('Unsupported FrameUniforms ABI');
    // vec4f has size and alignment 16 in the emitted uniform ABI.
    offsets.set(match[1], offsets.size * 4);
  }
  for (const name of ['resolutionEyeTime', 'camPosFov', 'orbitalDetail',
    'prevCamRight', 'cameraRight', 'cameraUp', 'cameraForward']) {
    if (!offsets.has(name)) throw new Error(`Missing FrameUniforms member ${name}`);
  }
  return offsets;
}

function basisVector(value, name) {
  if ((!Array.isArray(value) && !ArrayBuffer.isView(value)) || value.length !== 3
      || !Array.from(value).every(v => typeof v === 'number' && Number.isFinite(v)
        && Number.isFinite(Math.fround(v)))) {
    throw new TypeError(`${name} must contain three finite f32 values`);
  }
  const vector = Array.from(value, Math.fround);
  const squaredLength = Math.fround(vector.reduce((sum, v) => sum + v * v, 0));
  // A subnormal dot product may flush to zero during shader normalization.
  if (!(squaredLength >= 2 ** -126 && Number.isFinite(squaredLength))) {
    throw new RangeError(`${name} must have a finite normal f32 squared length`);
  }
  return vector;
}

function validateBasisRank(vectors) {
  const [r, u, f] = vectors.map(vector => {
    const length = Math.hypot(...vector);
    return vector.map(v => Math.fround(v / length));
  });
  const determinant = r[0] * (u[1] * f[2] - u[2] * f[1])
    - r[1] * (u[0] * f[2] - u[2] * f[0])
    + r[2] * (u[0] * f[1] - u[1] * f[0]);
  // Scale-independent rank margin; either handedness is valid. Do not repair inputs.
  if (!(Math.abs(determinant) > 1e-6)) {
    throw new RangeError('camera basis must have a nonsingular normalized determinant (> 1e-6)');
  }
}

/** Fixture-only canonical primary rays; no browser host or active renderer integration. */
export async function createTerrainCanonicalCamera() {
  const { source, window } = await loadRayTransport('specular');
  const selected = window.EngineWgslModuleSelector.selectStageModuleSource(
    source + wrapper, 'terrainPrimaryPixelRay');
  const binding = /@group\(0\) @binding\(0\) var<uniform> u: FrameUniforms;/g;
  if ([...selected.matchAll(binding)].length !== 1) {
    throw new Error('Expected exactly one canonical camera uniform binding');
  }
  const wgsl = selected.replace(binding, '@group(0) @binding(2) var<uniform> u: FrameUniforms;');
  const offsets = frameLayout(wgsl);
  const uniformByteLength = offsets.size * 16;
  function makeUniforms({ width, height, eyeOffsetX = 0, fovDegrees, phase = 0,
    rayYSign = -1, right = [1, 0, 0], up = [0, 1, 0], forward = [0, 0, 1] } = {}) {
    if (![width, height].every(v => Number.isSafeInteger(v) && v > 0 && v <= 2 ** 23)
        || !Number.isSafeInteger(eyeOffsetX) || eyeOffsetX < 0 || eyeOffsetX + width > 2 ** 23) {
      throw new RangeError('Invalid width, height or eyeOffsetX');
    }
    const fov = Math.fround(fovDegrees);
    if (typeof fovDegrees !== 'number' || !Number.isFinite(fovDegrees) || !(fov > 0 && fov < 180)) {
      throw new RangeError('fovDegrees must be finite and strictly between 0 and 180 in f32');
    }
    if (!Number.isInteger(phase) || phase < 0 || phase > 4) throw new RangeError('phase must be an integer in 0..4');
    if (rayYSign !== -1 && rayYSign !== 1) throw new RangeError('rayYSign must be -1 or 1');
    const vectors = [basisVector(right, 'right'), basisVector(up, 'up'), basisVector(forward, 'forward')];
    validateBasisRank(vectors);
    const uniforms = new Float32Array(uniformByteLength / 4);
    uniforms.set([width, height, eyeOffsetX, 0], offsets.get('resolutionEyeTime'));
    uniforms[offsets.get('camPosFov') + 3] = fov;
    uniforms[offsets.get('orbitalDetail') + 3] = phase;
    uniforms[offsets.get('prevCamRight') + 3] = rayYSign;
    for (const [i, name] of ['cameraRight', 'cameraUp', 'cameraForward'].entries()) {
      uniforms.set(vectors[i], offsets.get(name));
    }
    return uniforms;
  }
  return { wgsl, uniformByteLength, makeUniforms };
}
