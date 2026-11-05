const dot = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0);

function vector(value, length, name) {
  if ((!Array.isArray(value) && !ArrayBuffer.isView(value)) || value.length !== length
      || !Array.from(value).every(v => typeof v === 'number' && Number.isFinite(v))) {
    throw new TypeError(`${name} must contain ${length} finite numbers`);
  }
  return Array.from(value);
}

/**
 * Pinhole primary Pro projection (no lens/optics subsamples).
 * camera: {position, right, up, forward}, all vectors of three numbers;
 * fovDegrees; view: {width, height, eyeOffsetX, framebufferWidth, framebufferHeight};
 * coverageOffset: framebuffer [dx,dy]; rayYSign: prevCamRight.w (-1 browser
 * and shared native Pro compute, +1 native legacy fragment rewrite); near/far:
 * positive forward-axis distances, not metric ray lengths. Basis handedness is
 * not restricted: reflected bases match their rays but are not a culling contract.
 * depthMode defaults to 'forward'. 'reverse' maps near to1 and far to0, and
 * permits far=Infinity without subtracting nearly equal depth values.
 *
 * matrix is column-major Float32, WebGPU NDC z=[0,1]. It consumes ONLY local
 * camera-relative vertices: subtract returned origin from geometry in JS f64
 * (or a split/high precision producer) BEFORE converting vertices to f32.
 * Never multiply global f32 positions or bake global translations into it.
 * Position and geometry must share one rebased LOCAL coordinate frame, not
 * planetary/global f32 coordinates; numbers cannot prove
 * that semantic contract. F32 local vertex/matrix rounding still limits accuracy.
 *
 * Derived from ray-pro-gbuffer.js proScreenUv/proCameraRay and the existing
 * engine/character/math.js mat4ViewProjRayMatch; intentionally no general matrix
 * library, browser globals, normalization repair, or integration dependency.
 */
export function createProRayProjection({ camera, fovDegrees, view, coverageOffset,
  rayYSign, near, far, depthMode = 'forward' } = {}) {
  const origin = vector(camera?.position, 3, 'camera.position');
  const right = vector(camera?.right, 3, 'camera.right');
  const up = vector(camera?.up, 3, 'camera.up');
  const forward = vector(camera?.forward, 3, 'camera.forward');
  const coverage = vector(coverageOffset, 2, 'coverageOffset');
  const basis = [right, up, forward];
  for (let i = 0; i < 3; i++) {
    for (let j = i; j < 3; j++) {
      if (Math.abs(dot(basis[i], basis[j]) - (i === j ? 1 : 0)) > 1e-6) {
        throw new RangeError('camera basis must be orthonormal');
      }
    }
  }
  if (!(Number.isFinite(fovDegrees) && fovDegrees > 0 && fovDegrees < 180)
      || (rayYSign !== -1 && rayYSign !== 1)
      || !['forward', 'reverse'].includes(depthMode)
      || !(Number.isFinite(near) && near > 0 && ((Number.isFinite(far) && far > near)
        || (depthMode === 'reverse' && far === Infinity)))) {
    throw new RangeError('invalid fovDegrees, rayYSign or near/far');
  }
  const { width, height, eyeOffsetX, framebufferWidth, framebufferHeight } = view ?? {};
  if (![width, height, framebufferWidth, framebufferHeight].every(
    // Beyond 2^23, WGSL f32(pixel)+0.5 cannot retain every pixel center.
    v => Number.isSafeInteger(v) && v > 0 && v <= 2 ** 23)
      || !Number.isSafeInteger(eyeOffsetX) || eyeOffsetX < 0
      || eyeOffsetX + width > framebufferWidth || height > framebufferHeight) {
    throw new RangeError('invalid active eye/framebuffer rectangle');
  }
  if (coverage.some(v => Math.abs(v) > 0.5)) {
    throw new RangeError('coverageOffset must stay within the pixel');
  }
  const scale = Math.tan(fovDegrees * Math.PI / 360);
  const sx = 2 * height / (width * scale);
  const sy = -rayYSign * 2 / scale;
  const reverse = depthMode === 'reverse';
  const infinite = far === Infinity;
  const depth = reverse ? (infinite ? 0 : near / (near - far)) : far / (far - near);
  const matrix = new Float32Array(16);
  for (let i = 0; i < 3; i++) {
    matrix[i * 4] = sx * right[i] - 2 * coverage[0] / width * forward[i];
    matrix[i * 4 + 1] = sy * up[i] + 2 * coverage[1] / height * forward[i];
    matrix[i * 4 + 2] = depth * forward[i];
    matrix[i * 4 + 3] = forward[i];
  }
  matrix[14] = reverse ? (infinite ? near : near * (far / (far - near))) : -near * depth;
  const invalidDepth = reverse
    ? Math.fround(near) < 2 ** -126 || matrix[14] <= 0 || (!infinite && Math.fround(depth) >= 0)
    : Math.fround(depth) <= 1;
  if (!Array.from(matrix).every(Number.isFinite) || invalidDepth
      || matrix[14] === 0 || Math.fround(sx) === 0 || Math.fround(sy) === 0) {
    throw new RangeError('projection is not representable with finite f32 depth/scale');
  }
  return {
    matrix,
    origin: new Float64Array(origin),
    viewport: { x: eyeOffsetX, y: 0, width, height, minDepth: 0, maxDepth: 1 },
  };
}
