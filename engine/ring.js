(function () {
  /** Orbital tube: default major = Earth × 1.04; thick tubes auto-lift so inner wall clears the planet. */
  const MAJOR_SCALE = 1.04;
  const TUBE_CLEARANCE = 1.05;
  /** Tube Ø 1000 km — thick enough to see from orbit. */
  const TUBE_RADIUS = 500000;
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
    const tubeRadius = TUBE_RADIUS;
    const majorRadius = Math.max(
      body.radius * MAJOR_SCALE,
      body.radius + tubeRadius * TUBE_CLEARANCE
    );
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
      altitude: majorRadius - body.radius,
    };
  }

  function centerlinePoint(ring, pos) {
    const px = pos.x - ring.center.x;
    const pz = pos.z - ring.center.z;
    const theta = Math.atan2(pz, px) - (ring.rotation || 0);
    const c = Math.cos(theta);
    const s = Math.sin(theta);
    return {
      x: ring.center.x + c * ring.majorRadius,
      y: ring.center.y,
      z: ring.center.z + s * ring.majorRadius,
    };
  }

  function spawnInside(ring, playerRadius) {
    const rot = ring.rotation || 0;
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
   * Keep a sphere inside the hollow tube. Returns contact info for grounding.
   * Floor is the planet-facing wall (gravity pulls there).
   */
  function collideSphereWithRing(body, ring, planetUp, dot3) {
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

    // Push normal points into the cavity (toward centerline).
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

  function isNearRing(pos, ring, margin = 200) {
    const cl = centerlinePoint(ring, pos);
    const dist = Math.hypot(pos.x - cl.x, pos.y - cl.y, pos.z - cl.z);
    return dist < ring.tubeRadius + margin;
  }

  window.EngineRing = {
    MAJOR_SCALE,
    TUBE_RADIUS,
    LOCAL_PROP_RENDER_DIST,
    createOrbitalRing,
    centerlinePoint,
    spawnInside,
    placeSphereInside,
    collideSphereWithRing,
    isNearRing,
    stepRingRotation,
    coRotateBodyY,
  };
})();
