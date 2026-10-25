(function () {
  function createVisibility({
    world,
    scene,
    math,
    intersectBoxJS,
    intersectSphereJS,
  }) {
    const {
      gravityBody,
      SUN_ANGULAR_RADIUS,
      MAX_SPHERES,
    } = world;
    const { dot3, clamp01, smoothstepJS } = math;
    const { spheres, sceneObjects } = scene;

    function sunVisibilityFromCameraJS(camPos, sunDir) {
      const toBodyCenter = {
        x: gravityBody.center.x - camPos.x,
        y: gravityBody.center.y - camPos.y,
        z: gravityBody.center.z - camPos.z,
      };
      const distToBodyCenter = Math.max(1e-6, Math.hypot(toBodyCenter.x, toBodyCenter.y, toBodyCenter.z));
      if (distToBodyCenter <= gravityBody.radius * 0.25) return 1;
      const bodyDir = {
        x: toBodyCenter.x / distToBodyCenter,
        y: toBodyCenter.y / distToBodyCenter,
        z: toBodyCenter.z / distToBodyCenter,
      };
      const bodyAngularRadius = Math.asin(clamp01(gravityBody.radius / distToBodyCenter));
      const sunBodyAngle = Math.acos(Math.max(-1, Math.min(1, dot3(sunDir, bodyDir))));
      const softSunRadius = Math.max(SUN_ANGULAR_RADIUS * 1.35, 0.001);
      return smoothstepJS(bodyAngularRadius - softSunRadius, bodyAngularRadius + softSunRadius, sunBodyAngle);
    }

    function sunVisibilityFromSceneJS(camPos, sunDir) {
      let visibility = 1;
      for (const obj of sceneObjects) {
        if (obj.type !== 'box') continue;
        if (intersectBoxJS(camPos, sunDir, obj) > 0) return 0;
      }
      const sunRadius = Math.max(SUN_ANGULAR_RADIUS, 0.0005);
      for (const s of spheres) {
        const toSphere = {
          x: s.pos.x - camPos.x,
          y: s.pos.y - camPos.y,
          z: s.pos.z - camPos.z,
        };
        const dist = Math.max(1e-6, Math.hypot(toSphere.x, toSphere.y, toSphere.z));
        const radius = s.radius || 0;
        if (dist <= radius * 1.02) continue;
        const sphereDir = { x: toSphere.x / dist, y: toSphere.y / dist, z: toSphere.z / dist };
        const facing = dot3(sphereDir, sunDir);
        if (facing <= 0) continue;
        const sphereRadius = Math.asin(Math.min(0.999, Math.max(0, radius / dist)));
        const separation = Math.acos(Math.max(-1, Math.min(1, facing)));
        visibility *= smoothstepJS(sphereRadius - sunRadius, sphereRadius + sunRadius, separation);
      }
      return visibility;
    }

    function sourceVisibilityFromSceneJS(camPos, sourcePos, sourceRadius, ignoreSphereIndex = -1) {
      const toSource = {
        x: sourcePos.x - camPos.x,
        y: sourcePos.y - camPos.y,
        z: sourcePos.z - camPos.z,
      };
      const dist = Math.max(1e-6, Math.hypot(toSource.x, toSource.y, toSource.z));
      if (dist <= sourceRadius * 1.05) return 0;
      const dir = { x: toSource.x / dist, y: toSource.y / dist, z: toSource.z / dist };
      const hitLimit = Math.max(0.001, dist - sourceRadius * 1.02);
      const sourceAngularRadius = Math.asin(Math.min(0.999, Math.max(0, sourceRadius / dist)));
      let visibility = 1;

      for (const obj of sceneObjects) {
        if (obj.type !== 'box') continue;
        const tB = intersectBoxJS(camPos, dir, obj);
        if (tB > 0.001 && tB < hitLimit) return 0;
      }
      const maxCount = Math.min(spheres.length, MAX_SPHERES);
      for (let i = 0; i < maxCount; i++) {
        if (i === ignoreSphereIndex) continue;
        const s = spheres[i];
        const toSphere = { x: s.pos.x - camPos.x, y: s.pos.y - camPos.y, z: s.pos.z - camPos.z };
        const sphereDist = Math.max(1e-6, Math.hypot(toSphere.x, toSphere.y, toSphere.z));
        if (sphereDist >= hitLimit + s.radius) continue;
        const sphereDir = { x: toSphere.x / sphereDist, y: toSphere.y / sphereDist, z: toSphere.z / sphereDist };
        const facing = dot3(sphereDir, dir);
        if (facing <= 0) continue;
        const sphereAngularRadius = Math.asin(Math.min(0.999, Math.max(0, s.radius / sphereDist)));
        const separation = Math.acos(Math.max(-1, Math.min(1, facing)));
        visibility *= smoothstepJS(sphereAngularRadius - sourceAngularRadius, sphereAngularRadius + sourceAngularRadius, separation);
      }
      const tBody = intersectSphereJS(camPos, dir, gravityBody.center, gravityBody.radius);
      if (tBody > 0.2 && tBody < hitLimit) return 0;
      return visibility;
    }

    return { sunVisibilityFromCameraJS, sunVisibilityFromSceneJS, sourceVisibilityFromSceneJS };
  }

  function measurePositionBounds(positions) {
    const n = positions?.length;
    if (!Number.isSafeInteger(n) || n < 3 || n % 3 !== 0) return null;
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < n; i++) {
      const v = positions[i];
      if (!Number.isFinite(v)) return null;
      const axis = i % 3;
      if (v < min[axis]) min[axis] = v;
      if (v > max[axis]) max[axis] = v;
    }
    return { min, max };
  }

  function boundsVisible(bounds, model, viewProj, viewport) {
    const f32Max = 3.4028234663852886e38;
    if (!bounds?.min || !bounds?.max || bounds.min.length !== 3 || bounds.max.length !== 3) return true;
    for (let i = 0; i < 3; i++) {
      if (!Number.isFinite(bounds.min[i]) || !Number.isFinite(bounds.max[i]) || bounds.min[i] > bounds.max[i]
        || Math.abs(bounds.min[i]) > f32Max || Math.abs(bounds.max[i]) > f32Max) return true;
    }
    for (const m of [model, viewProj]) {
      if (!m || m.length !== 16) return true;
      for (let i = 0; i < 16; i++) if (!Number.isFinite(m[i]) || Math.abs(m[i]) > f32Max) return true;
    }
    if (model[3] !== 0 || model[7] !== 0 || model[11] !== 0 || model[15] !== 1) return true;
    const width = viewport?.width, height = viewport?.height;
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return true;
    const marginX = 4 / width, marginY = 4 / height;
    const eye = new Float64Array(4), eyeError = new Float64Array(4);
    const clip = new Float64Array(4), clipError = new Float64Array(4);
    const outside = new Uint8Array(6);
    // Bound both shader f32 matrix products, including cancellation in each dot.
    const relativeError = 2 ** -20;
    for (let corner = 0; corner < 8; corner++) {
      const x = (corner & 1 ? bounds.max : bounds.min)[0];
      const y = (corner & 2 ? bounds.max : bounds.min)[1];
      const z = (corner & 4 ? bounds.max : bounds.min)[2];
      for (let row = 0; row < 4; row++) {
        const a = model[row] * x, b = model[row + 4] * y, c = model[row + 8] * z, d = model[row + 12];
        eye[row] = a + b + c + d;
        const magnitude = Math.abs(a) + Math.abs(b) + Math.abs(c) + Math.abs(d);
        if (!Number.isFinite(magnitude) || magnitude > f32Max) return true;
        eyeError[row] = relativeError * (magnitude + 1);
      }
      for (let row = 0; row < 4; row++) {
        let value = 0, magnitude = 0, propagated = 0;
        for (let col = 0; col < 4; col++) {
          const coefficient = viewProj[col * 4 + row], term = coefficient * eye[col];
          value += term; magnitude += Math.abs(term);
          propagated += Math.abs(coefficient) * eyeError[col];
        }
        clip[row] = value;
        clipError[row] = propagated + relativeError * (magnitude + 1);
        if (!Number.isFinite(value) || !Number.isFinite(clipError[row]) || magnitude > f32Max) return true;
      }
      const [cx, cy, cz, cw] = clip;
      const px = marginX * Math.abs(cw), py = marginY * Math.abs(cw);
      const ex = clipError[0] + (1 + marginX) * clipError[3];
      const ey = clipError[1] + (1 + marginY) * clipError[3];
      if (cx + cw < -px - ex) outside[0]++;
      if (cx - cw > px + ex) outside[1]++;
      if (cy + cw < -py - ey) outside[2]++;
      if (cy - cw > py + ey) outside[3]++;
      if (cz < -clipError[2]) outside[4]++;
      if (cz - cw > clipError[2] + clipError[3]) outside[5]++;
    }
    return !outside.some(count => count === 8);
  }

  window.EngineVisibility = { createVisibility, measurePositionBounds, boundsVisible };
})();
