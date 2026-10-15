(function () {
  const FLOATS_PER_SPHERE = 10;
  const SLEEP_SPEED = 0.02;

  /**
   * Fixed spawn surface anchor — stable WASM local frame (not tied to bouncing player).
   */
  function makeSurfaceFrameAnchor(surfaceFrameAnchor) {
    return {
      x: surfaceFrameAnchor.origin.x,
      y: surfaceFrameAnchor.origin.y,
      z: surfaceFrameAnchor.origin.z,
      up: surfaceFrameAnchor.up,
    };
  }

  function makeSurfaceAnchor(pos, bodyCenter, bodyRadius, getBodyUp) {
    const up = getBodyUp(pos);
    const surface = window.EngineWorld.projectToSurface(pos, bodyCenter, bodyRadius);
    return { x: surface.x, y: surface.y, z: surface.z, up };
  }

  function toLocalPos(worldPos, anchor) {
    return {
      x: worldPos.x - anchor.x,
      y: worldPos.y - anchor.y,
      z: worldPos.z - anchor.z,
    };
  }

  function toWorldPos(localPos, anchor) {
    return {
      x: localPos.x + anchor.x,
      y: localPos.y + anchor.y,
      z: localPos.z + anchor.z,
    };
  }

  function applyBodySurfaceContact({
    body,
    bodyCenter,
    bodyRadius,
    surfaceOffset,
    getBodyUp,
    dot3,
    g,
    floorBounceGlobal,
    objBounceGlobal,
    dt,
    zeroBounce = false,
    skipFriction = false,
  }) {
    const up = getBodyUp(body.pos);
    const gap = window.EngineWorld.surfaceContactGap(body.pos, surfaceOffset, bodyCenter, bodyRadius);
    if (gap >= 0) return false;

    const placed = window.EngineWorld.placeAboveSurface(body.pos, surfaceOffset, bodyCenter, bodyRadius);
    body.pos.x = placed.x;
    body.pos.y = placed.y;
    body.pos.z = placed.z;

    const radialSpeed = dot3(body.vel, up);
    if (radialSpeed < 0) {
      const bounceMul = zeroBounce
        ? 0
        : (1 + floorBounceGlobal * body.restitution * objBounceGlobal);
      body.vel.x -= up.x * radialSpeed * bounceMul;
      body.vel.y -= up.y * radialSpeed * bounceMul;
      body.vel.z -= up.z * radialSpeed * bounceMul;
    }

    if (!skipFriction && dt > 0) {
      const newRadial = dot3(body.vel, up);
      const tx = body.vel.x - up.x * newRadial;
      const ty = body.vel.y - up.y * newRadial;
      const tz = body.vel.z - up.z * newRadial;
      const tangentSpeed = Math.hypot(tx, ty, tz);
      if (tangentSpeed > 0) {
        const factor = Math.max(0, 1 - body.friction * g * dt);
        body.vel.x = tx * factor + up.x * newRadial;
        body.vel.y = ty * factor + up.y * newRadial;
        body.vel.z = tz * factor + up.z * newRadial;
      }
    }

    const speed = Math.hypot(body.vel.x, body.vel.y, body.vel.z);
    if (speed < SLEEP_SPEED) {
      body.vel.x = 0;
      body.vel.y = 0;
      body.vel.z = 0;
    }
    return true;
  }

  function writeSpheresToBuffer(bufferView, spheres, anchor, playerIndex = -1, getSurfaceOffset = null) {
    for (let i = 0; i < spheres.length; i++) {
      const s = spheres[i];
      const off = i * FLOATS_PER_SPHERE;
      s.prevPos = { x: s.pos.x, y: s.pos.y, z: s.pos.z };
      const local = toLocalPos(s.pos, anchor);
      bufferView[off + 0] = local.x;
      bufferView[off + 1] = local.y;
      bufferView[off + 2] = local.z;
      bufferView[off + 3] = s.vel.x;
      bufferView[off + 4] = s.vel.y;
      bufferView[off + 5] = s.vel.z;
      bufferView[off + 6] = s.radius;
      bufferView[off + 7] = s.mass;
      bufferView[off + 8] = s.restitution;
      bufferView[off + 9] = s.friction;
    }
  }

  function readSpheresFromBuffer(bufferView, spheres, playerIndex, playerSphere, characterReady, anchor) {
    for (let i = 0; i < spheres.length; i++) {
      const s = spheres[i];
      const off = i * FLOATS_PER_SPHERE;
      const local = {
        x: bufferView[off + 0],
        y: bufferView[off + 1],
        z: bufferView[off + 2],
      };
      const world = toWorldPos(local, anchor);
      s.pos.x = world.x;
      s.pos.y = world.y;
      s.pos.z = world.z;
      s.vel.x = bufferView[off + 3];
      s.vel.y = bufferView[off + 4];
      s.vel.z = bufferView[off + 5];
      if (i === playerIndex && characterReady) {
        s.radius = playerSphere.radius;
      }
    }
  }

  function settleDecorativeSpheresOnBody({
    spheres,
    playerIndex,
    bodyCenter,
    bodyRadius,
    getBodyUp,
    dot3,
    g,
    floorBounceGlobal,
    objBounceGlobal,
    dt,
    queueCollisionAudio,
  }) {
    for (let i = 0; i < spheres.length; i++) {
      if (i === playerIndex) continue;
      applyBodySurfaceContact({
        body: spheres[i],
        bodyCenter,
        bodyRadius,
        surfaceOffset: spheres[i].radius,
        getBodyUp,
        dot3,
        g,
        floorBounceGlobal,
        objBounceGlobal,
        dt,
      });
    }
    resolveSpherePairs({
      spheres,
      playerIndex,
      objBounceGlobal,
      queueCollisionAudio,
    });
    for (let i = 0; i < spheres.length; i++) {
      if (i === playerIndex) continue;
      applyBodySurfaceContact({
        body: spheres[i],
        bodyCenter,
        bodyRadius,
        surfaceOffset: spheres[i].radius,
        getBodyUp,
        dot3,
        g,
        floorBounceGlobal,
        objBounceGlobal,
        dt,
      });
    }
  }

  function runWasmBodyStep({
    physicsWasm,
    spheres,
    playerIndex,
    player,
    sphereFloats,
    dt,
    g,
    bodyCenter,
    bodyRadius,
    floorBounceGlobal,
    objBounceGlobal,
    locoDelta,
    damping,
    surfaceFrameAnchor,
    getBodyUp,
    getFeetOffset,
    characterReady = false,
    playerHasMoveInput = false,
    dot3,
    queueCollisionAudio,
  }) {
    let bufferView = physicsWasm.refreshView?.() ?? physicsWasm.bufferView;
    if (!physicsWasm.stepBodyLocal) {
      throw new Error('physics_step_planet_local is required for WASM body physics');
    }

    const anchor = surfaceFrameAnchor
      ? makeSurfaceFrameAnchor(surfaceFrameAnchor)
      : makeSurfaceAnchor(player.pos, bodyCenter, bodyRadius, getBodyUp);

    writeSpheresToBuffer(bufferView, spheres, anchor, playerIndex, getFeetOffset);
    physicsWasm.stepBodyLocal(
      dt,
      g,
      bodyRadius,
      anchor.up.x,
      anchor.up.y,
      anchor.up.z,
      floorBounceGlobal,
      objBounceGlobal,
      locoDelta.deltaVx,
      locoDelta.deltaVy,
      locoDelta.deltaVz,
      true,
      Number.POSITIVE_INFINITY,
      damping,
      playerIndex
    );
    bufferView = physicsWasm.refreshView?.() ?? physicsWasm.bufferView;
    readSpheresFromBuffer(bufferView, spheres, playerIndex, player, characterReady, anchor);

    applyBodySurfaceContact({
      body: player,
      bodyCenter,
      bodyRadius,
      surfaceOffset: getFeetOffset(),
      getBodyUp,
      dot3,
      g,
      floorBounceGlobal,
      objBounceGlobal,
      dt,
      zeroBounce: true,
      skipFriction: playerHasMoveInput,
    });

    settleDecorativeSpheresOnBody({
      spheres,
      playerIndex,
      bodyCenter,
      bodyRadius,
      getBodyUp,
      dot3,
      g,
      floorBounceGlobal,
      objBounceGlobal,
      dt,
      queueCollisionAudio,
    });

    return {
      impact: bufferView[sphereFloats],
      playerHit: bufferView[sphereFloats + 1],
      cx: bufferView[sphereFloats + 2] + anchor.x,
      cy: bufferView[sphereFloats + 3] + anchor.y,
      cz: bufferView[sphereFloats + 4] + anchor.z,
      anchor,
    };
  }

  function resolveSpherePairs({
    spheres,
    playerIndex,
    playerUp,
    dot3,
    objBounceGlobal,
    queueCollisionAudio,
  }) {
    let playerSupported = false;
    for (let i = 0; i < spheres.length; i++) {
      for (let j = i + 1; j < spheres.length; j++) {
        const a = spheres[i];
        const b = spheres[j];
        const dx = b.pos.x - a.pos.x;
        const dy = b.pos.y - a.pos.y;
        const dz = b.pos.z - a.pos.z;
        const dist = Math.hypot(dx, dy, dz);
        const minDist = a.radius + b.radius;
        if (dist <= 1e-4 || dist >= minDist) continue;
        const nx = dx / dist;
        const ny = dy / dist;
        const nz = dz / dist;
        const penetration = minDist - dist;
        const invA = 1 / a.mass;
        const invB = 1 / b.mass;
        const invSum = invA + invB;
        const moveA = penetration * (invA / invSum);
        const moveB = penetration * (invB / invSum);
        a.pos.x -= nx * moveA;
        a.pos.y -= ny * moveA;
        a.pos.z -= nz * moveA;
        b.pos.x += nx * moveB;
        b.pos.y += ny * moveB;
        b.pos.z += nz * moveB;
        if (i === playerIndex || j === playerIndex) {
          const playerNormal = i === playerIndex
            ? { x: -nx, y: -ny, z: -nz }
            : { x: nx, y: ny, z: nz };
          if (playerUp && dot3 && dot3(playerNormal, playerUp) > 0.45) {
            playerSupported = true;
          }
        }
        const rvx = b.vel.x - a.vel.x;
        const rvy = b.vel.y - a.vel.y;
        const rvz = b.vel.z - a.vel.z;
        const relVel = rvx * nx + rvy * ny + rvz * nz;
        if (relVel >= 0) continue;
        const e = objBounceGlobal * 0.5 * (a.restitution + b.restitution);
        const impulse = -(1 + e) * relVel / invSum;
        const jx = impulse * nx;
        const jy = impulse * ny;
        const jz = impulse * nz;
        a.vel.x -= jx * invA;
        a.vel.y -= jy * invA;
        a.vel.z -= jz * invA;
        b.vel.x += jx * invB;
        b.vel.y += jy * invB;
        b.vel.z += jz * invB;
        const relSpeed = Math.abs(relVel);
        const reducedMass = (a.mass * b.mass) / (a.mass + b.mass);
        const energy = 0.5 * reducedMass * relSpeed * relSpeed;
        let impact = energy / (energy + 50);
        impact = Math.max(0, Math.min(1, impact));
        queueCollisionAudio({
          x: (a.pos.x + b.pos.x) * 0.5,
          y: (a.pos.y + b.pos.y) * 0.5,
          z: (a.pos.z + b.pos.z) * 0.5,
        }, impact);
      }
    }
    return playerSupported;
  }

  function runJsBodyStep({
    spheres,
    playerIndex,
    player,
    dt,
    g,
    bodyCenter,
    bodyRadius,
    floorBounceGlobal,
    objBounceGlobal,
    getPlayerFeetOffset,
    isPlayerOnBody,
    playerHasMoveInput,
    getBodyUp,
    dot3,
    queueCollisionAudio,
    flatGravity = false,
  }) {
    let isGrounded = false;
    for (let i = 0; i < spheres.length; i++) {
      const s = spheres[i];
      const prevPos = { x: s.pos.x, y: s.pos.y, z: s.pos.z };
      if (dt > 0) {
        if (flatGravity) {
          s.vel.y -= g * dt;
        } else {
          const up = getBodyUp(s.pos);
          const distFromCenter = Math.max(1e-4, Math.hypot(
            s.pos.x - bodyCenter.x,
            s.pos.y - bodyCenter.y,
            s.pos.z - bodyCenter.z
          ));
          const gLocal = g * (bodyRadius * bodyRadius) / (distFromCenter * distFromCenter);
          s.vel.x -= up.x * gLocal * dt;
          s.vel.y -= up.y * gLocal * dt;
          s.vel.z -= up.z * gLocal * dt;
        }
        s.pos.x += s.vel.x * dt;
        s.pos.y += s.vel.y * dt;
        s.pos.z += s.vel.z * dt;
      }
      s.prevPos = prevPos;
      if (!flatGravity) {
        applyBodySurfaceContact({
          body: s,
          bodyCenter,
          bodyRadius,
          surfaceOffset: i === playerIndex ? getPlayerFeetOffset() : s.radius,
          getBodyUp,
          dot3,
          g,
          floorBounceGlobal,
          objBounceGlobal,
          dt,
          zeroBounce: i === playerIndex,
          skipFriction: i === playerIndex && playerHasMoveInput,
        });
      }
      if (i === playerIndex) isGrounded = isPlayerOnBody(player);
    }

    if (resolveSpherePairs({
      spheres,
      playerIndex,
      playerUp: flatGravity ? { x: 0, y: 1, z: 0 } : getBodyUp(player.pos),
      dot3,
      objBounceGlobal,
      queueCollisionAudio,
    })) {
      isGrounded = true;
    }

    return { isGrounded };
  }

  function snapSphereToBodySurface(body, bodyCenter, bodyRadius, surfaceOffset, getBodyUp) {
    const placed = window.EngineWorld.placeAboveSurface(body.pos, surfaceOffset, bodyCenter, bodyRadius);
    body.pos.x = placed.x;
    body.pos.y = placed.y;
    body.pos.z = placed.z;
  }

  function snapAllSpheresToBody({
    spheres,
    playerIndex,
    bodyCenter,
    bodyRadius,
    getBodyUp,
    getPlayerFeetOffset,
    skip = false,
  }) {
    if (skip) return;
    for (let i = 0; i < spheres.length; i++) {
      const offset = i === playerIndex ? getPlayerFeetOffset() : spheres[i].radius;
      snapSphereToBodySurface(spheres[i], bodyCenter, bodyRadius, offset, getBodyUp);
      spheres[i].vel.x = 0;
      spheres[i].vel.y = 0;
      spheres[i].vel.z = 0;
    }
  }

  window.EngineBodyPhysics = {
    FLOATS_PER_SPHERE,
    SLEEP_SPEED,
    makeSurfaceFrameAnchor,
    makeSurfaceAnchor,
    toLocalPos,
    toWorldPos,
    applyBodySurfaceContact,
    snapSphereToBodySurface,
    snapAllSpheresToBody,
    writeSpheresToBuffer,
    readSpheresFromBuffer,
    runWasmBodyStep,
    runJsBodyStep,
    resolveSpherePairs,
    settleDecorativeSpheresOnBody,
  };
})();
