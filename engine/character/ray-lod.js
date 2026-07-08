(function () {
  const MAX_TRIS = 4096;
  const FLOATS_PER_TRI = 16;

  function estimateScreenPixels({ heightM, distM, fovDeg, renderHeight }) {
    const angular = heightM / Math.max(distM, 0.05);
    const pixels = angular / (2 * Math.tan((Math.max(1, fovDeg) * Math.PI) / 360)) * renderHeight;
    return Math.max(0, pixels);
  }

  /** LOD = max consecutive triangles (never stride-skip — that leaves holes). */
  function selectLodMaxTris(screenPx) {
    if (screenPx < 70) return 0;
    if (screenPx < 140) return 512;
    if (screenPx < 280) return 2048;
    return MAX_TRIS;
  }

  function transformPoint(m, x, y, z) {
    return {
      x: m[0] * x + m[4] * y + m[8] * z + m[12],
      y: m[1] * x + m[5] * y + m[9] * z + m[13],
      z: m[2] * x + m[6] * y + m[10] * z + m[14],
    };
  }

  function addScaled(a, b, s) {
    return { x: a.x + b.x * s, y: a.y + b.y * s, z: a.z + b.z * s };
  }

  function normalize(v) {
    const len = Math.hypot(v.x, v.y, v.z) || 1;
    return { x: v.x / len, y: v.y / len, z: v.z / len };
  }

  function cross(a, b) {
    return {
      x: a.y * b.z - a.z * b.y,
      y: a.z * b.x - a.x * b.z,
      z: a.x * b.y - a.y * b.x,
    };
  }

  function projectOnPlane(v, axis) {
    const dot = v.x * axis.x + v.y * axis.y + v.z * axis.z;
    return {
      x: v.x - axis.x * dot,
      y: v.y - axis.y * dot,
      z: v.z - axis.z * dot,
    };
  }

  function makeBasisFromAxis(axis, refA, refB) {
    const nAxis = normalize(axis);
    let right = projectOnPlane(refA, nAxis);
    if (Math.hypot(right.x, right.y, right.z) < 1e-4) {
      right = projectOnPlane(refB, nAxis);
    }
    right = normalize(right);
    const forward = normalize(cross(nAxis, right));
    return { axis: nAxis, right, forward };
  }

  function pushTri(out, offset, v0, v1, v2, uv0, uv1, uv2, reflectivity, roughness) {
    const base = offset * FLOATS_PER_TRI;
    out[base + 0] = v0.x;
    out[base + 1] = v0.y;
    out[base + 2] = v0.z;
    out[base + 3] = v1.x;
    out[base + 4] = v1.y;
    out[base + 5] = v1.z;
    out[base + 6] = v2.x;
    out[base + 7] = v2.y;
    out[base + 8] = v2.z;
    out[base + 9] = uv0.u;
    out[base + 10] = uv0.v;
    out[base + 11] = uv1.u;
    out[base + 12] = uv1.v;
    out[base + 13] = uv2.u;
    out[base + 14] = uv2.v;
    out[base + 15] = reflectivity * 0.5 + roughness * 0.5;
  }

  function buildCapsuleTris(out, startIndex, center, axis, right, forward, radius, height) {
    const halfH = height * 0.5;
    const top = { x: center.x + axis.x * halfH, y: center.y + axis.y * halfH, z: center.z + axis.z * halfH };
    const bottom = { x: center.x - axis.x * halfH, y: center.y - axis.y * halfH, z: center.z - axis.z * halfH };
    const segments = 12;
    let count = 0;
    const gray = { u: 0.5, v: 0.5 };

    for (let i = 0; i < segments; i++) {
      const a0 = (i / segments) * Math.PI * 2;
      const a1 = ((i + 1) / segments) * Math.PI * 2;
      const c0 = Math.cos(a0);
      const s0 = Math.sin(a0);
      const c1 = Math.cos(a1);
      const s1 = Math.sin(a1);
      const r0 = {
        x: right.x * c0 + forward.x * s0,
        y: right.y * c0 + forward.y * s0,
        z: right.z * c0 + forward.z * s0,
      };
      const r1 = {
        x: right.x * c1 + forward.x * s1,
        y: right.y * c1 + forward.y * s1,
        z: right.z * c1 + forward.z * s1,
      };
      const t0 = { x: top.x + r0.x * radius, y: top.y + r0.y * radius, z: top.z + r0.z * radius };
      const t1 = { x: top.x + r1.x * radius, y: top.y + r1.y * radius, z: top.z + r1.z * radius };
      const b0 = { x: bottom.x + r0.x * radius, y: bottom.y + r0.y * radius, z: bottom.z + r0.z * radius };
      const b1 = { x: bottom.x + r1.x * radius, y: bottom.y + r1.y * radius, z: bottom.z + r1.z * radius };
      pushTri(out, startIndex + count++, top, t0, t1, gray, gray, gray, 0.05, 0.72);
      pushTri(out, startIndex + count++, bottom, b1, b0, gray, gray, gray, 0.05, 0.72);
      pushTri(out, startIndex + count++, t0, b0, t1, gray, gray, gray, 0.05, 0.72);
      pushTri(out, startIndex + count++, t1, b0, b1, gray, gray, gray, 0.05, 0.72);
    }
    return count;
  }

  function buildHumanoidProxyTris(out, center, up, right, forward, height) {
    let count = 0;
    const basisUp = makeBasisFromAxis(up, right, forward);
    const torsoCenter = addScaled(center, up, height * 0.08);
    count += buildCapsuleTris(out, count, torsoCenter, basisUp.axis, basisUp.right, basisUp.forward, height * 0.105, height * 0.36);

    const pelvisCenter = addScaled(center, up, -height * 0.12);
    count += buildCapsuleTris(out, count, pelvisCenter, basisUp.axis, basisUp.right, basisUp.forward, height * 0.11, height * 0.16);

    const headCenter = addScaled(center, up, height * 0.31);
    count += buildCapsuleTris(out, count, headCenter, basisUp.axis, basisUp.right, basisUp.forward, height * 0.075, height * 0.12);

    const leftLegCenter = addScaled(addScaled(center, up, -height * 0.31), right, height * 0.055);
    const rightLegCenter = addScaled(addScaled(center, up, -height * 0.31), right, -height * 0.055);
    count += buildCapsuleTris(out, count, leftLegCenter, basisUp.axis, basisUp.right, basisUp.forward, height * 0.05, height * 0.42);
    count += buildCapsuleTris(out, count, rightLegCenter, basisUp.axis, basisUp.right, basisUp.forward, height * 0.05, height * 0.42);

    const leftShoulderAxis = makeBasisFromAxis(
      addScaled(addScaled({ x: 0, y: 0, z: 0 }, right, 1.0), up, -0.35),
      forward,
      up,
    );
    const rightShoulderAxis = makeBasisFromAxis(
      addScaled(addScaled({ x: 0, y: 0, z: 0 }, right, -1.0), up, -0.35),
      forward,
      up,
    );
    const leftShoulderCenter = addScaled(addScaled(center, up, height * 0.14), right, height * 0.115);
    const rightShoulderCenter = addScaled(addScaled(center, up, height * 0.14), right, -height * 0.115);
    count += buildCapsuleTris(out, count, leftShoulderCenter, leftShoulderAxis.axis, leftShoulderAxis.right, leftShoulderAxis.forward, height * 0.042, height * 0.16);
    count += buildCapsuleTris(out, count, rightShoulderCenter, rightShoulderAxis.axis, rightShoulderAxis.right, rightShoulderAxis.forward, height * 0.042, height * 0.16);

    const leftUpperArmCenter = addScaled(addScaled(center, up, height * 0.07), right, height * 0.18);
    const rightUpperArmCenter = addScaled(addScaled(center, up, height * 0.07), right, -height * 0.18);
    const leftForeArmCenter = addScaled(addScaled(center, up, -height * 0.06), right, height * 0.225);
    const rightForeArmCenter = addScaled(addScaled(center, up, -height * 0.06), right, -height * 0.225);
    count += buildCapsuleTris(out, count, leftUpperArmCenter, leftShoulderAxis.axis, leftShoulderAxis.right, leftShoulderAxis.forward, height * 0.038, height * 0.18);
    count += buildCapsuleTris(out, count, rightUpperArmCenter, rightShoulderAxis.axis, rightShoulderAxis.right, rightShoulderAxis.forward, height * 0.038, height * 0.18);
    count += buildCapsuleTris(out, count, leftForeArmCenter, leftShoulderAxis.axis, leftShoulderAxis.right, leftShoulderAxis.forward, height * 0.033, height * 0.16);
    count += buildCapsuleTris(out, count, rightForeArmCenter, rightShoulderAxis.axis, rightShoulderAxis.right, rightShoulderAxis.forward, height * 0.033, height * 0.16);
    return count;
  }

  function buildMeshTris({
    positions,
    uvs,
    indices,
    modelMatrix,
    maxTris,
  }) {
    const out = new Float32Array(maxTris * FLOATS_PER_TRI);
    const totalTris = Math.floor(indices.length / 3);
    const limit = Math.min(maxTris, totalTris);
    let triCount = 0;
    for (let tri = 0; tri < limit; tri++) {
      const srcTri = limit >= totalTris
        ? tri
        : Math.min(totalTris - 1, Math.floor((tri + 0.5) * totalTris / limit));
      const ti = srcTri * 3;
      const i0 = indices[ti];
      const i1 = indices[ti + 1];
      const i2 = indices[ti + 2];
      const p0 = transformPoint(
        modelMatrix,
        positions[i0 * 3],
        positions[i0 * 3 + 1],
        positions[i0 * 3 + 2]
      );
      const p1 = transformPoint(
        modelMatrix,
        positions[i1 * 3],
        positions[i1 * 3 + 1],
        positions[i1 * 3 + 2]
      );
      const p2 = transformPoint(
        modelMatrix,
        positions[i2 * 3],
        positions[i2 * 3 + 1],
        positions[i2 * 3 + 2]
      );
      const uv0 = { u: uvs[i0 * 2] ?? 0, v: uvs[i0 * 2 + 1] ?? 0 };
      const uv1 = { u: uvs[i1 * 2] ?? 0, v: uvs[i1 * 2 + 1] ?? 0 };
      const uv2 = { u: uvs[i2 * 2] ?? 0, v: uvs[i2 * 2 + 1] ?? 0 };
      pushTri(out, triCount, p0, p1, p2, uv0, uv1, uv2, 0.08, 0.68);
      triCount += 1;
    }
    return { data: out, triCount };
  }

  function build({
    positions,
    uvs,
    indices,
    modelMatrix,
    renderOrigin,
    screenPx,
    heightM,
    center,
    up,
    right,
    forward,
    radius = 0.35,
    minTris = 0,
  }) {
    const maxTris = Math.max(selectLodMaxTris(screenPx), minTris);
    if (maxTris === 0) {
      const out = new Float32Array(640 * FLOATS_PER_TRI);
      const triCount = buildHumanoidProxyTris(out, center, up, right, forward, heightM);
      return { data: out.subarray(0, triCount * FLOATS_PER_TRI), triCount, lod: 0 };
    }
    const built = buildMeshTris({
      positions,
      uvs,
      indices,
      modelMatrix,
      maxTris,
    });
    return {
      ...built,
      lod: maxTris >= MAX_TRIS ? 3 : (maxTris >= 2048 ? 2 : 1),
      center,
    };
  }

  window.EngineCharacterRayLod = {
    MAX_TRIS,
    FLOATS_PER_TRI,
    estimateScreenPixels,
    selectLodMaxTris,
    build,
  };
})();
