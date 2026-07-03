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

  window.EngineVisibility = { createVisibility };
})();
