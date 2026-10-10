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

  /**
   * Proper rotation for Mixamo rest facing local -Z after prepare-model's Y-π.
   * Columns are [right, up, -forward] with right = forward × up (det +1).
   */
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

  /**
   * Camera-relative viewProj matching Pro rays: (pixel-halfRes)/height, not NDC.
   * ySign: +1 browser (primary rays flip screen Y), -1 native (unflipped + blit flip).
   */
  function mat4ViewProjRayMatch(out, right, up, forward, fovDeg, aspect, ySign, near = 0.1, far = 5000) {
    const scale = Math.tan((fovDeg * Math.PI) / 360);
    const rs = [right.x, right.y, right.z];
    const us = [up.x, up.y, up.z];
    const fs = [forward.x, forward.y, forward.z];
    const y = ySign < 0 ? -1 : 1;
    for (let i = 0; i < 3; i++) {
      out[i * 4] = (2 * rs[i]) / (scale * aspect);
      out[i * 4 + 1] = (y * 2 * us[i]) / scale;
      out[i * 4 + 2] = (fs[i] * far) / (far - near);
      out[i * 4 + 3] = fs[i];
    }
    out[12] = 0;
    out[13] = 0;
    out[14] = (-near * far) / (far - near);
    out[15] = 0;
    return out;
  }

  /** Exponential angular response on the local tangent plane, including 180-degree turns. */
  function turnCharacterDirection(current, target, up, response, dt) {
    const project = (v) => {
      const d = v.x * up.x + v.y * up.y + v.z * up.z;
      const p = { x: v.x - up.x * d, y: v.y - up.y * d, z: v.z - up.z * d };
      const length = Math.hypot(p.x, p.y, p.z);
      return length > 1e-8 ? { x: p.x / length, y: p.y / length, z: p.z / length } : null;
    };
    const to = project(target);
    const from = current && project(current);
    if (!to) return from || { ...target };
    if (!from) return to;
    if (!Number.isFinite(dt) || dt <= 0 || !Number.isFinite(response) || response <= 0) return from;
    const cross = {
      x: from.y * to.z - from.z * to.y,
      y: from.z * to.x - from.x * to.z,
      z: from.x * to.y - from.y * to.x,
    };
    const sine = cross.x * up.x + cross.y * up.y + cross.z * up.z;
    const cosine = Math.max(-1, Math.min(1, from.x * to.x + from.y * to.y + from.z * to.z));
    // An exact reversal has two shortest arcs; choose the positive arc stably.
    const angle = cosine < 0 && Math.abs(sine) < 1e-8 ? Math.PI : Math.atan2(sine, cosine);
    const step = angle * (1 - Math.exp(-response * dt));
    const c = Math.cos(step), s = Math.sin(step);
    return {
      x: from.x * c + (up.y * from.z - up.z * from.y) * s,
      y: from.y * c + (up.z * from.x - up.x * from.z) * s,
      z: from.z * c + (up.x * from.y - up.y * from.x) * s,
    };
  }

  /** Orthonormal intent basis: right = forward × up, det([right,up,-forward]) = +1. */
  function characterFacingBasis(up, intentForward) {
    let forward = {
      x: intentForward.x - up.x * (intentForward.x * up.x + intentForward.y * up.y + intentForward.z * up.z),
      y: intentForward.y - up.y * (intentForward.x * up.x + intentForward.y * up.y + intentForward.z * up.z),
      z: intentForward.z - up.z * (intentForward.x * up.x + intentForward.y * up.y + intentForward.z * up.z),
    };
    const fl = Math.hypot(forward.x, forward.y, forward.z) || 1;
    forward = { x: forward.x / fl, y: forward.y / fl, z: forward.z / fl };
    let right = {
      x: forward.y * up.z - forward.z * up.y,
      y: forward.z * up.x - forward.x * up.z,
      z: forward.x * up.y - forward.y * up.x,
    };
    const rl = Math.hypot(right.x, right.y, right.z) || 1;
    right = { x: right.x / rl, y: right.y / rl, z: right.z / rl };
    forward = {
      x: up.y * right.z - up.z * right.y,
      y: up.z * right.x - up.x * right.z,
      z: up.x * right.y - up.y * right.x,
    };
    const f2 = Math.hypot(forward.x, forward.y, forward.z) || 1;
    forward = { x: forward.x / f2, y: forward.y / f2, z: forward.z / f2 };
    return { right, up, forward };
  }

  function mat3Determinant(right, up, forwardColumn) {
    return right.x * (up.y * forwardColumn.z - up.z * forwardColumn.y)
      - right.y * (up.x * forwardColumn.z - up.z * forwardColumn.x)
      + right.z * (up.x * forwardColumn.y - up.y * forwardColumn.x);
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

  // Surface vertices are eye-relative but keep world-oriented axes.
  function characterLightingForView(lighting, camPos) {
    if (!lighting?.localLights?.length) return lighting;
    const eye = camPos || { x: 0, y: 0, z: 0 };
    return {
      ...lighting,
      localLights: lighting.localLights.map(light => light?.pos ? {
        ...light,
        pos: {
          x: light.pos.x - eye.x,
          y: light.pos.y - eye.y,
          z: light.pos.z - eye.z,
        },
      } : light),
    };
  }

  window.EngineCharacterMath = {
    characterLightingForView,
    createMat4Identity,
    mat4Multiply,
    mat4FromBasisTranslation,
    mat4FromBasisTranslationScale,
    mat4ViewFromBasis,
    mat4Perspective,
    mat4ViewProjRayMatch,
    characterFacingBasis,
    turnCharacterDirection,
    mat3Determinant,
    mat4Translation,
    mat4RotationY,
    mat4Scaling,
    mat4FromMixamoRoot,
    quatNormalize,
    quatSlerp,
    mat4FromQuatTranslation,
  };
})();
