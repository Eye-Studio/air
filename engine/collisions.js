(function () {
  function tangentComponent(v, up, dot3) {
    const radial = dot3(v, up);
    return {
      x: v.x - up.x * radial,
      y: v.y - up.y * radial,
      z: v.z - up.z * radial,
    };
  }

  function intersectBoxJS(ro, rd, box, inflate = 0) {
    const px = ro.x - box.center.x;
    const py = ro.y - box.center.y;
    const pz = ro.z - box.center.z;
    const lo = [
      px * box.axisX.x + py * box.axisX.y + pz * box.axisX.z,
      px * box.axisY.x + py * box.axisY.y + pz * box.axisY.z,
      px * box.axisZ.x + py * box.axisZ.y + pz * box.axisZ.z,
    ];
    const ld = [
      rd.x * box.axisX.x + rd.y * box.axisX.y + rd.z * box.axisX.z,
      rd.x * box.axisY.x + rd.y * box.axisY.y + rd.z * box.axisY.z,
      rd.x * box.axisZ.x + rd.y * box.axisZ.y + rd.z * box.axisZ.z,
    ];
    const h = [box.half.x + inflate, box.half.y + inflate, box.half.z + inflate];
    let tMin = -Infinity;
    let tMax = Infinity;
    for (let axis = 0; axis < 3; axis++) {
      const o = lo[axis];
      const d = ld[axis];
      const he = h[axis];
      if (Math.abs(d) < 1e-6) {
        if (Math.abs(o) > he) return -1;
        continue;
      }
      let t1 = (-he - o) / d;
      let t2 = (he - o) / d;
      if (t1 > t2) [t1, t2] = [t2, t1];
      tMin = Math.max(tMin, t1);
      tMax = Math.min(tMax, t2);
      if (tMin > tMax) return -1;
    }
    const t = tMin > 0.001 ? tMin : tMax;
    return t > 0.001 ? t : -1;
  }

  function collideSphereWithBox(sphere, box, dt, objBounceGlobal) {
    const dx = sphere.pos.x - box.center.x;
    const dy = sphere.pos.y - box.center.y;
    const dz = sphere.pos.z - box.center.z;
    const lx = dx * box.axisX.x + dy * box.axisX.y + dz * box.axisX.z;
    const ly = dx * box.axisY.x + dy * box.axisY.y + dz * box.axisY.z;
    const lz = dx * box.axisZ.x + dy * box.axisZ.y + dz * box.axisZ.z;
    const inside = Math.abs(lx) <= box.half.x && Math.abs(ly) <= box.half.y && Math.abs(lz) <= box.half.z;
    let nxLocal = 0;
    let nyLocal = 0;
    let nzLocal = 0;
    let penetration = 0;

    if (inside) {
      const px = box.half.x - Math.abs(lx);
      const py = box.half.y - Math.abs(ly);
      const pz = box.half.z - Math.abs(lz);
      if (px <= py && px <= pz) {
        nxLocal = lx >= 0 ? 1 : -1;
        penetration = sphere.radius + px;
      } else if (py <= pz) {
        nyLocal = ly >= 0 ? 1 : -1;
        penetration = sphere.radius + py;
      } else {
        nzLocal = lz >= 0 ? 1 : -1;
        penetration = sphere.radius + pz;
      }
    } else {
      const cx = Math.max(-box.half.x, Math.min(box.half.x, lx));
      const cy = Math.max(-box.half.y, Math.min(box.half.y, ly));
      const cz = Math.max(-box.half.z, Math.min(box.half.z, lz));
      nxLocal = lx - cx;
      nyLocal = ly - cy;
      nzLocal = lz - cz;
      const dist = Math.hypot(nxLocal, nyLocal, nzLocal);
      if (dist <= 1e-8 || dist >= sphere.radius) return false;
      nxLocal /= dist;
      nyLocal /= dist;
      nzLocal /= dist;
      penetration = sphere.radius - dist;
    }

    const nx = box.axisX.x * nxLocal + box.axisY.x * nyLocal + box.axisZ.x * nzLocal;
    const ny = box.axisX.y * nxLocal + box.axisY.y * nyLocal + box.axisZ.y * nzLocal;
    const nz = box.axisX.z * nxLocal + box.axisY.z * nyLocal + box.axisZ.z * nzLocal;
    sphere.pos.x += nx * penetration;
    sphere.pos.y += ny * penetration;
    sphere.pos.z += nz * penetration;

    const vn = sphere.vel.x * nx + sphere.vel.y * ny + sphere.vel.z * nz;
    if (vn < 0) {
      const bounce = Math.max(0, Math.min(1, objBounceGlobal * box.restitution * sphere.restitution));
      sphere.vel.x -= nx * vn * (1 + bounce);
      sphere.vel.y -= ny * vn * (1 + bounce);
      sphere.vel.z -= nz * vn * (1 + bounce);
    }
    if (dt > 0) {
      const vn2 = sphere.vel.x * nx + sphere.vel.y * ny + sphere.vel.z * nz;
      const tx = sphere.vel.x - nx * vn2;
      const ty = sphere.vel.y - ny * vn2;
      const tz = sphere.vel.z - nz * vn2;
      const friction = Math.max(0, 1 - box.friction * 3.0 * dt);
      sphere.vel.x = tx * friction + nx * vn2;
      sphere.vel.y = ty * friction + ny * vn2;
      sphere.vel.z = tz * friction + nz * vn2;
    }
    return { normal: { x: nx, y: ny, z: nz } };
  }

  function sweepSphereAgainstBox(prevPos, nextPos, sphereRadius, box) {
    const px = prevPos.x - box.center.x;
    const py = prevPos.y - box.center.y;
    const pz = prevPos.z - box.center.z;
    const vx = nextPos.x - prevPos.x;
    const vy = nextPos.y - prevPos.y;
    const vz = nextPos.z - prevPos.z;
    const lo = [
      px * box.axisX.x + py * box.axisX.y + pz * box.axisX.z,
      px * box.axisY.x + py * box.axisY.y + pz * box.axisY.z,
      px * box.axisZ.x + py * box.axisZ.y + pz * box.axisZ.z,
    ];
    const ld = [
      vx * box.axisX.x + vy * box.axisX.y + vz * box.axisX.z,
      vx * box.axisY.x + vy * box.axisY.y + vz * box.axisY.z,
      vx * box.axisZ.x + vy * box.axisZ.y + vz * box.axisZ.z,
    ];
    const h = [box.half.x + sphereRadius, box.half.y + sphereRadius, box.half.z + sphereRadius];
    if (Math.abs(lo[0]) <= h[0] && Math.abs(lo[1]) <= h[1] && Math.abs(lo[2]) <= h[2]) return null;
    let tEnter = 0;
    let tExit = 1;
    let hitAxis = -1;
    let hitSign = 1;
    for (let axis = 0; axis < 3; axis++) {
      const o = lo[axis];
      const d = ld[axis];
      const he = h[axis];
      if (Math.abs(d) < 1e-8) {
        if (Math.abs(o) > he) return null;
        continue;
      }
      let t1 = (-he - o) / d;
      let t2 = (he - o) / d;
      let sign = -1;
      if (t1 > t2) {
        [t1, t2] = [t2, t1];
        sign = 1;
      }
      if (t1 > tEnter) {
        tEnter = t1;
        hitAxis = axis;
        hitSign = sign;
      }
      tExit = Math.min(tExit, t2);
      if (tEnter > tExit) return null;
    }
    if (hitAxis < 0 || tEnter < 0 || tEnter > 1) return null;
    const nxLocal = hitAxis === 0 ? hitSign : 0;
    const nyLocal = hitAxis === 1 ? hitSign : 0;
    const nzLocal = hitAxis === 2 ? hitSign : 0;
    return {
      t: tEnter,
      normal: {
        x: box.axisX.x * nxLocal + box.axisY.x * nyLocal + box.axisZ.x * nzLocal,
        y: box.axisX.y * nxLocal + box.axisY.y * nyLocal + box.axisZ.y * nzLocal,
        z: box.axisX.z * nxLocal + box.axisY.z * nyLocal + box.axisZ.z * nzLocal,
      },
    };
  }

  function applyContactVelocity(sphere, normal, restitution, friction, dt, dot3) {
    const vn = dot3(sphere.vel, normal);
    if (vn < 0) {
      const bounce = Math.max(0, Math.min(1, restitution));
      sphere.vel.x -= normal.x * vn * (1 + bounce);
      sphere.vel.y -= normal.y * vn * (1 + bounce);
      sphere.vel.z -= normal.z * vn * (1 + bounce);
    }
    if (dt > 0 && friction > 0) {
      const vn2 = dot3(sphere.vel, normal);
      const tx = sphere.vel.x - normal.x * vn2;
      const ty = sphere.vel.y - normal.y * vn2;
      const tz = sphere.vel.z - normal.z * vn2;
      const factor = Math.max(0, 1 - friction * dt);
      sphere.vel.x = tx * factor + normal.x * vn2;
      sphere.vel.y = ty * factor + normal.y * vn2;
      sphere.vel.z = tz * factor + normal.z * vn2;
    }
  }

  function resolveSphereBoxCollisions({
    spheres,
    sceneObjects,
    playerIndex,
    playerUp,
    dt,
    dot3,
    objBounceGlobal,
  }) {
    let playerSupported = false;
    for (let i = 0; i < spheres.length; i++) {
      for (const obj of sceneObjects) {
        if (obj.type !== 'box') continue;
        const s = spheres[i];
        const hasPrev = !!s.prevPos;
        if (hasPrev) {
          const travel = {
            x: s.pos.x - s.prevPos.x,
            y: s.pos.y - s.prevPos.y,
            z: s.pos.z - s.prevPos.z,
          };
          const travelLen = Math.hypot(travel.x, travel.y, travel.z);
          const swept = travelLen > Math.max(0.03, s.radius * 0.25)
            ? sweepSphereAgainstBox(s.prevPos, s.pos, s.radius, obj)
            : null;
          if (swept) {
            const safeT = Math.max(0, swept.t - 0.001);
            s.pos.x = s.prevPos.x + travel.x * safeT + swept.normal.x * 0.0015;
            s.pos.y = s.prevPos.y + travel.y * safeT + swept.normal.y * 0.0015;
            s.pos.z = s.prevPos.z + travel.z * safeT + swept.normal.z * 0.0015;
            applyContactVelocity(
              s,
              swept.normal,
              objBounceGlobal * obj.restitution * s.restitution,
              obj.friction * 2.5,
              dt,
              dot3
            );
            if (i === playerIndex && dot3(swept.normal, playerUp) > 0.35) playerSupported = true;
          }
        }
        const hit = collideSphereWithBox(s, obj, dt, objBounceGlobal);
        if (hit && i === playerIndex && dot3(hit.normal, playerUp) > 0.35) playerSupported = true;
      }
    }
    return playerSupported;
  }

  window.EngineCollisions = {
    tangentComponent,
    intersectBoxJS,
    collideSphereWithBox,
    sweepSphereAgainstBox,
    applyContactVelocity,
    resolveSphereBoxCollisions,
  };
})();
