(function () {
  /** Glass torus centerline 200 km above the surface, 250 m tube diameter. */
  const ORBITAL_RING_ALTITUDE = 200000;
  const TUBE_RADIUS = 125;
  const LOCAL_PROP_RENDER_DIST = 280;

  function unwrapAngleDelta(prev, next) {
    let d = next - prev;
    const twoPi = Math.PI * 2;
    d = ((d + Math.PI) % twoPi + twoPi) % twoPi - Math.PI;
    return d;
  }

  function rotatePointBodyY(pos, center, angle) {
    const dx = pos.x - center.x;
    const dz = pos.z - center.z;
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    return {
      x: center.x + dx * c + dz * s,
      y: pos.y,
      z: center.z - dx * s + dz * c,
    };
  }

  function rotateVectorBodyY(vec, angle) {
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    return {
      x: vec.x * c + vec.z * s,
      y: vec.y,
      z: -vec.x * s + vec.z * c,
    };
  }

  /** Advance ring spin; returns delta radians for co-rotating bodies inside the tube. */
  function stepRingRotation(ring, nextRotation) {
    const prev = ring.rotation || 0;
    const dAngle = unwrapAngleDelta(prev, nextRotation);
    ring.rotation = nextRotation;
    return dAngle;
  }

  /** Keep a body in the ring's rotating frame (position + velocity around body Y). */
  function coRotateBodyY(body, center, dAngle) {
    if (Math.abs(dAngle) < 1e-12) return;
    const pos = rotatePointBodyY(body.pos, center, dAngle);
    body.pos.x = pos.x;
    body.pos.y = pos.y;
    body.pos.z = pos.z;
    const vel = rotateVectorBodyY(body.vel, dAngle);
    body.vel.x = vel.x;
    body.vel.y = vel.y;
    body.vel.z = vel.z;
  }

  function createOrbitalRing(body) {
    const majorRadius = body.radius + ORBITAL_RING_ALTITUDE;
    return {
      center: { x: body.center.x, y: body.center.y, z: body.center.z },
      /** World Y — equatorial ring in the XZ plane through the body center. */
      axis: { x: 0, y: 1, z: 0 },
      majorRadius,
      tubeRadius: TUBE_RADIUS,
      /** Radians around body Y — synced to sun/sky rotation each frame. */
      rotation: 0,
      /** Static structure: mass is recorded but not integrated (won't fall). */
      mass: body.mass * 1e-8,
      static: true,
      altitude: ORBITAL_RING_ALTITUDE,
    };
  }

  function centerlinePoint(ring, pos) {
    const px = pos.x - ring.center.x;
    const pz = pos.z - ring.center.z;
    // The centerline is rotationally invariant; structural rib rotation does
    // not rotate a world-space query into a different world-space point.
    const theta = Math.atan2(pz, px);
    const c = Math.cos(theta);
    const s = Math.sin(theta);
    return {
      x: ring.center.x + c * ring.majorRadius,
      y: ring.center.y,
      z: ring.center.z + s * ring.majorRadius,
    };
  }

  function spawnInside(ring, playerRadius) {
    // Spawn halfway between the fixed 100 m structural ribs.
    const rot = (ring.rotation || 0) + 50 / ring.majorRadius;
    const cl = {
      x: ring.center.x + Math.cos(rot) * ring.majorRadius,
      y: ring.center.y,
      z: ring.center.z + Math.sin(rot) * ring.majorRadius,
    };
    const inset = Math.max(ring.tubeRadius - playerRadius - 0.08, playerRadius);
    const ix = ring.center.x - cl.x;
    const iz = ring.center.z - cl.z;
    const ilen = Math.hypot(ix, iz) || 1;
    return {
      x: cl.x + (ix / ilen) * inset,
      y: cl.y,
      z: cl.z + (iz / ilen) * inset,
    };
  }

  function placeSphereInside(body, ring) {
    const placed = spawnInside(ring, body.radius);
    body.pos.x = placed.x;
    body.pos.y = placed.y;
    body.pos.z = placed.z;
    body.vel.x = 0;
    body.vel.y = 0;
    body.vel.z = 0;
  }

  /**
   * Collide a sphere against a solid glass torus.
   * The sphere stays outside the tube volume and can stand on the upper side.
   */
  function collideSphereWithRing(body, ring, planetUp, dot3) {
    if ((ring.collisionMode || 'solid') === 'interior') {
      const cl = centerlinePoint(ring, body.pos);
      const ox = body.pos.x - cl.x;
      const oy = body.pos.y - cl.y;
      const oz = body.pos.z - cl.z;
      const dist = Math.hypot(ox, oy, oz);
      const maxDist = Math.max(ring.tubeRadius - body.radius, 0.05);
      if (dist <= maxDist || dist < 1e-8) {
        const gap = maxDist - dist;
        const grounded = gap < 0.12 && dist > 1e-6 && dot3(
          { x: -ox / dist, y: -oy / dist, z: -oz / dist },
          planetUp
        ) > 0.35;
        return { hit: false, grounded };
      }

      const inv = 1 / dist;
      const nx = ox * inv;
      const ny = oy * inv;
      const nz = oz * inv;
      body.pos.x = cl.x + nx * maxDist;
      body.pos.y = cl.y + ny * maxDist;
      body.pos.z = cl.z + nz * maxDist;

      const pushX = -nx;
      const pushY = -ny;
      const pushZ = -nz;
      const vn = body.vel.x * pushX + body.vel.y * pushY + body.vel.z * pushZ;
      if (vn < 0) {
        body.vel.x -= pushX * vn;
        body.vel.y -= pushY * vn;
        body.vel.z -= pushZ * vn;
      }

      const grounded = dot3({ x: pushX, y: pushY, z: pushZ }, planetUp) > 0.35;
      return { hit: true, grounded, normal: { x: pushX, y: pushY, z: pushZ } };
    }

    const cl = centerlinePoint(ring, body.pos);
    const ox = body.pos.x - cl.x;
    const oy = body.pos.y - cl.y;
    const oz = body.pos.z - cl.z;
    const dist = Math.hypot(ox, oy, oz);
    const minDist = ring.tubeRadius + body.radius;
    if (dist >= minDist) {
      return { hit: false, grounded: false };
    }

    let nx = ox;
    let ny = oy;
    let nz = oz;
    if (dist < 1e-8) {
      nx = body.pos.x - ring.center.x;
      ny = body.pos.y - ring.center.y;
      nz = body.pos.z - ring.center.z;
    }
    const inv = 1 / Math.max(1e-8, Math.hypot(nx, ny, nz));
    nx *= inv;
    ny *= inv;
    nz *= inv;
    body.pos.x = cl.x + nx * minDist;
    body.pos.y = cl.y + ny * minDist;
    body.pos.z = cl.z + nz * minDist;

    const vn = body.vel.x * nx + body.vel.y * ny + body.vel.z * nz;
    if (vn < 0) {
      body.vel.x -= nx * vn;
      body.vel.y -= ny * vn;
      body.vel.z -= nz * vn;
    }

    const grounded = dot3({ x: nx, y: ny, z: nz }, planetUp) > 0.35;
    return { hit: true, grounded, normal: { x: nx, y: ny, z: nz } };
  }

  function isNearRing(pos, ring, margin = 200) {
    const cl = centerlinePoint(ring, pos);
    const dist = Math.hypot(pos.x - cl.x, pos.y - cl.y, pos.z - cl.z);
    return dist < ring.tubeRadius + margin;
  }

  function constrainInteriorCamera(ring, anchor, desired, clearance = 0.12) {
    const dx = desired.x - anchor.x, dy = desired.y - anchor.y, dz = desired.z - anchor.z;
    const length = Math.hypot(dx, dy, dz);
    if (length < 1e-10) return { ...anchor };
    let travel = 0;
    // Distance to the centerline is 1-Lipschitz. Advancing by at most the
    // remaining interior clearance cannot jump through the tube boundary.
    for (let i = 0; i < 96; i++) {
      const t = travel / length;
      const p = { x: anchor.x + dx*t, y: anchor.y + dy*t, z: anchor.z + dz*t };
      const rho = Math.hypot(p.x - ring.center.x, p.z - ring.center.z);
      const gap = ring.tubeRadius - clearance - Math.hypot(rho - ring.majorRadius, p.y - ring.center.y);
      if (gap <= 1e-5) return p;
      if (length - travel <= gap) return { ...desired };
      travel += gap * 0.9;
    }
    const t = travel / length;
    return { x: anchor.x + dx*t, y: anchor.y + dy*t, z: anchor.z + dz*t };
  }

  window.EngineRing = {
    ORBITAL_RING_ALTITUDE,
    TUBE_RADIUS,
    LOCAL_PROP_RENDER_DIST,
    createOrbitalRing,
    centerlinePoint,
    spawnInside,
    placeSphereInside,
    collideSphereWithRing,
    isNearRing,
    constrainInteriorCamera,
    stepRingRotation,
    coRotateBodyY,
  };
})();
