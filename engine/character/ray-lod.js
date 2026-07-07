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

  function buildCapsuleTris(out, startIndex, center, up, right, forward, radius, height) {
    const halfH = height * 0.5;
    const top = { x: center.x + up.x * halfH, y: center.y + up.y * halfH, z: center.z + up.z * halfH };
    const bottom = { x: center.x - up.x * halfH, y: center.y - up.y * halfH, z: center.z - up.z * halfH };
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
      const ti = tri * 3;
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
      const out = new Float32Array(64 * FLOATS_PER_TRI);
      const triCount = buildCapsuleTris(out, 0, center, up, right, forward, radius, heightM);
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
