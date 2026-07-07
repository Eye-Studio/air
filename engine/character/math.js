(function () {
  function createMat4Identity(out) {
    out[0] = 1; out[1] = 0; out[2] = 0; out[3] = 0;
    out[4] = 0; out[5] = 1; out[6] = 0; out[7] = 0;
    out[8] = 0; out[9] = 0; out[10] = 1; out[11] = 0;
    out[12] = 0; out[13] = 0; out[14] = 0; out[15] = 1;
    return out;
  }

  function mat4Multiply(out, a, b) {
    for (let c = 0; c < 4; c++) {
      for (let r = 0; r < 4; r++) {
        out[c * 4 + r] =
          a[0 * 4 + r] * b[c * 4 + 0] +
          a[1 * 4 + r] * b[c * 4 + 1] +
          a[2 * 4 + r] * b[c * 4 + 2] +
          a[3 * 4 + r] * b[c * 4 + 3];
      }
    }
    return out;
  }

  function mat4FromBasisTranslation(out, right, up, forward, tx, ty, tz) {
    out[0] = right.x; out[1] = right.y; out[2] = right.z; out[3] = 0;
    out[4] = up.x; out[5] = up.y; out[6] = up.z; out[7] = 0;
    out[8] = -forward.x; out[9] = -forward.y; out[10] = -forward.z; out[11] = 0;
    out[12] = tx; out[13] = ty; out[14] = tz; out[15] = 1;
    return out;
  }

  function mat4FromBasisTranslationScale(out, right, up, forward, tx, ty, tz, scale) {
    const s = scale;
    out[0] = right.x * s; out[1] = right.y * s; out[2] = right.z * s; out[3] = 0;
    out[4] = up.x * s; out[5] = up.y * s; out[6] = up.z * s; out[7] = 0;
    out[8] = -forward.x * s; out[9] = -forward.y * s; out[10] = -forward.z * s; out[11] = 0;
    out[12] = tx; out[13] = ty; out[14] = tz; out[15] = 1;
    return out;
  }

  function mat4Perspective(out, fovDeg, aspect, near, far) {
    const f = 1 / Math.tan((fovDeg * Math.PI) / 360);
    out[0] = f / aspect; out[1] = 0; out[2] = 0; out[3] = 0;
    out[4] = 0; out[5] = f; out[6] = 0; out[7] = 0;
    out[8] = 0; out[9] = 0; out[10] = far / (near - far); out[11] = -1;
    out[12] =  0; out[13] = 0; out[14] = (near * far) / (near - far); out[15] = 0;
    return out;
  }

  /** Ray-traced scene UV uses flipped/scaled Y vs GL-style mat4Perspective. */
  function mat4PerspectiveRayOverlay(out, fovDeg, aspect, near, far) {
    mat4Perspective(out, fovDeg, aspect, near, far);
    out[5] = -2 * out[5];
    return out;
  }

  /** WebGPU framebuffer Y axis vs GL-style projection used by the ray pass. */
  function mat4PerspectiveWebGPU(out, fovDeg, aspect, near, far) {
    mat4Perspective(out, fovDeg, aspect, near, far);
    out[5] = -out[5];
    return out;
  }

  function quatNormalize(q) {
    const len = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
    q[0] /= len; q[1] /= len; q[2] /= len; q[3] /= len;
    return q;
  }

  function quatSlerp(out, a, b, t) {
    let ax = a[0], ay = a[1], az = a[2], aw = a[3];
    let bx = b[0], by = b[1], bz = b[2], bw = b[3];
    let cos = ax * bx + ay * by + az * bz + aw * bw;
    if (cos < 0) { cos = -cos; bx = -bx; by = -by; bz = -bz; bw = -bw; }
    if (cos > 0.9995) {
      out[0] = ax + t * (bx - ax);
      out[1] = ay + t * (by - ay);
      out[2] = az + t * (bz - az);
      out[3] = aw + t * (bw - aw);
      return quatNormalize(out);
    }
    const sin = Math.sqrt(1 - cos * cos);
    const ang = Math.atan2(sin, cos);
    const wa = Math.sin((1 - t) * ang) / sin;
    const wb = Math.sin(t * ang) / sin;
    out[0] = ax * wa + bx * wb;
    out[1] = ay * wa + by * wb;
    out[2] = az * wa + bz * wb;
    out[3] = aw * wa + bw * wb;
    return out;
  }

  function mat4FromQuatTranslation(out, q, tx, ty, tz) {
    const x = q[0], y = q[1], z = q[2], w = q[3];
    const x2 = x + x, y2 = y + y, z2 = z + z;
    const xx = x * x2, xy = x * y2, xz = x * z2;
    const yy = y * y2, yz = y * z2, zz = z * z2;
    const wx = w * x2, wy = w * y2, wz = w * z2;
    out[0] = 1 - (yy + zz); out[1] = xy + wz; out[2] = xz - wy; out[3] = 0;
    out[4] = xy - wz; out[5] = 1 - (xx + zz); out[6] = yz + wx; out[7] = 0;
    out[8] = xz + wy; out[9] = yz - wx; out[10] = 1 - (xx + yy); out[11] = 0;
    out[12] = tx; out[13] = ty; out[14] = tz; out[15] = 1;
    return out;
  }

  function mat4ViewFromBasis(out, right, up, forward) {
    out[0] = right.x; out[1] = up.x; out[2] = -forward.x; out[3] = 0;
    out[4] = right.y; out[5] = up.y; out[6] = -forward.y; out[7] = 0;
    out[8] = right.z; out[9] = up.z; out[10] = -forward.z; out[11] = 0;
    out[12] = 0; out[13] = 0; out[14] = 0; out[15] = 1;
    return out;
  }

  function mat4Translation(out, tx, ty, tz) {
    createMat4Identity(out);
    out[12] = tx;
    out[13] = ty;
    out[14] = tz;
    return out;
  }

  function mat4RotationY(out, angleRad) {
    const c = Math.cos(angleRad);
    const s = Math.sin(angleRad);
    createMat4Identity(out);
    out[0] = c;
    out[2] = -s;
    out[8] = s;
    out[10] = c;
    return out;
  }

  function mat4Scaling(out, sx, sy, sz) {
    createMat4Identity(out);
    out[0] = sx;
    out[5] = sy;
    out[10] = sz;
    return out;
  }

  function mat4FromMixamoRoot(out, mixamoRoot) {
    const scaleMat = new Float32Array(16);
    const rotMat = new Float32Array(16);
    const rotScaleMat = new Float32Array(16);
    const transMat = new Float32Array(16);
    const s = mixamoRoot?.scale ?? 0.01;
    mat4Scaling(scaleMat, s, s, s);
    mat4RotationY(rotMat, mixamoRoot?.rotationY ?? Math.PI);
    mat4Multiply(rotScaleMat, rotMat, scaleMat);
    mat4Translation(transMat, 0, mixamoRoot?.footOffsetY ?? 0, 0);
    mat4Multiply(out, transMat, rotScaleMat);
    return out;
  }

  window.EngineCharacterMath = {
    createMat4Identity,
    mat4Multiply,
    mat4FromBasisTranslation,
    mat4FromBasisTranslationScale,
    mat4ViewFromBasis,
    mat4Perspective,
    mat4PerspectiveWebGPU,
    mat4PerspectiveRayOverlay,
    mat4Translation,
    mat4RotationY,
    mat4Scaling,
    mat4FromMixamoRoot,
    quatNormalize,
    quatSlerp,
    mat4FromQuatTranslation,
  };
})();
