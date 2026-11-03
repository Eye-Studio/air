(function () {
  const COLLISION_RADIUS = 0.36;
  const HEIGHT = 1.76;
  const GROUND_OFFSET = COLLISION_RADIUS;
  const HITBOX_RADIUS = COLLISION_RADIUS;
  const SPEED_WALK = 10 / 3.6;
  const SPEED_SPRINT = 16 / 3.6;
  const SPEED_RAMP = 0.4;
  const JUMP_HEIGHT = 0.45;
  const SURFACE_CONTACT_THRESHOLD = 0.2;
  const SPHERE_STICK_SLOPE = 0.62;
  const HEADLAMP_DIAMETER = 0.10;
  const HEADLAMP_RADIUS = HEADLAMP_DIAMETER * 0.5;
  const HEADLAMP_OUTER_COS = Math.cos((18 * Math.PI) / 180);
  const HEADLAMP_INTENSITY = 3.2;
  const HEADLAMP_FORWARD_OFFSET = 0.07;

  function createPlayerController({
    playerIndex,
    playerSphere,
    spheres,
    world,
    math,
    camera,
  }) {
    const { gravityBody, getBodyUp, surfaceContactGap, placeAboveSurface } = world;
    const { dot3, projectOnTangent } = math;
    const { getBallCameraBasis } = camera;

    let moveSpeed = 0;
    let isGrounded = false;
    let jumpAnimBoost = false;
    let facingForward = null;
    let characterLayer = null;

    function setCharacterLayer(layer) {
      characterLayer = layer;
    }

    function getFeetOffset() {
      return playerSphere.radius;
    }

    function getSurfaceGap(body) {
      if (gravityBody.flatGravity) {
        return body.pos.y - body.radius;
      }
      return surfaceContactGap(body.pos, body.radius, gravityBody.center, gravityBody.radius);
    }

    function isOnBodySurface(body) {
      if (gravityBody.flatGravity) {
        return getSurfaceGap(body) <= SURFACE_CONTACT_THRESHOLD;
      }
      return getSurfaceGap(body) <= SURFACE_CONTACT_THRESHOLD;
    }

    function getFeetPosition(playerPos, playerUp) {
      return {
        x: playerPos.x - playerUp.x * getFeetOffset(),
        y: playerPos.y - playerUp.y * getFeetOffset(),
        z: playerPos.z - playerUp.z * getFeetOffset(),
      };
    }

    function applyPhysicsProfile() {
      const body = playerSphere;
      const targetRadius = COLLISION_RADIUS;
      characterLayer?.syncHitboxRadius?.(targetRadius);
      body.radius = targetRadius;
      console.info('Player hitbox applied', { radius: targetRadius, height: HEIGHT });
      body.restitution = 0;
      body.friction = 0.85;
      body.mass = body.radius * body.radius * body.radius * 2.0;
      // Asset readiness changes the hitbox, not an airborne/orbital spawn.
      if (getSurfaceGap(body) >= 0) return;
      if (gravityBody.flatGravity) {
        body.pos.y = Math.max(body.radius, body.pos.y);
        body.vel.x = 0;
        body.vel.y = 0;
        body.vel.z = 0;
      } else {
        const placed = placeAboveSurface(body.pos, body.radius, gravityBody.center, gravityBody.radius);
        body.pos.x = placed.x;
        body.pos.y = placed.y;
        body.pos.z = placed.z;
        body.vel.x = 0;
        body.vel.y = 0;
        body.vel.z = 0;
      }
    }

    function snapToGround(body, playerUp) {
      const gap = getSurfaceGap(body);
      const radial = dot3(body.vel, playerUp);

      // In air — body surface contact handles landing; only fix tiny penetration here.
      if (gap > 0.015) return;
      if (radial > 0.45 && gap > -0.04) return;

      if (gravityBody.flatGravity) {
        if (body.pos.y < body.radius) body.pos.y = body.radius;
        const radial = body.vel.y;
        if (radial < 0) body.vel.y = 0;
        else if (gap <= 0.05 && radial > 0 && radial <= 1.25) body.vel.y = 0;
        return;
      }

      if (gap < -1e-4 || Math.abs(gap) < 1e-4) {
        const placed = placeAboveSurface(body.pos, body.radius, gravityBody.center, gravityBody.radius);
        body.pos.x = placed.x;
        body.pos.y = placed.y;
        body.pos.z = placed.z;
      }

      if (radial < 0) {
        body.vel.x -= playerUp.x * radial;
        body.vel.y -= playerUp.y * radial;
        body.vel.z -= playerUp.z * radial;
      } else if (gap <= 0.05 && radial > 0 && radial <= 1.25) {
        body.vel.x -= playerUp.x * radial;
        body.vel.y -= playerUp.y * radial;
        body.vel.z -= playerUp.z * radial;
      }
    }

    function applyLocomotion(dt, body, up, dirX, dirY, dirZ, dirLen, hasInput, isSprinting, applyVelocity = true, updateMoveSpeed = true) {
      const maxSpeed = isSprinting ? SPEED_SPRINT : SPEED_WALK;
      const rampRate = maxSpeed / SPEED_RAMP;
      if (updateMoveSpeed) {
        if (hasInput) {
          moveSpeed = Math.min(maxSpeed, moveSpeed + rampRate * dt);
        } else {
          moveSpeed = Math.max(0, moveSpeed - rampRate * dt);
        }
        if (!isSprinting && moveSpeed > SPEED_WALK) {
          moveSpeed = Math.max(SPEED_WALK, moveSpeed - rampRate * dt);
        }
      }

      const radialSpeed = dot3(body.vel, up);
      const curTan = {
        x: body.vel.x - up.x * radialSpeed,
        y: body.vel.y - up.y * radialSpeed,
        z: body.vel.z - up.z * radialSpeed,
      };
      let desTan = { x: 0, y: 0, z: 0 };
      if (moveSpeed > 1e-5) {
        if (hasInput && dirLen > 0.0001) {
          const inv = 1 / dirLen;
          desTan = {
            x: dirX * inv * moveSpeed,
            y: dirY * inv * moveSpeed,
            z: dirZ * inv * moveSpeed,
          };
        } else {
          const curSpeed = Math.hypot(curTan.x, curTan.y, curTan.z);
          if (curSpeed > 1e-6) {
            const scale = moveSpeed / curSpeed;
            desTan = { x: curTan.x * scale, y: curTan.y * scale, z: curTan.z * scale };
          }
        }
      }

      if (applyVelocity) {
        body.vel.x = desTan.x + up.x * radialSpeed;
        body.vel.y = desTan.y + up.y * radialSpeed;
        body.vel.z = desTan.z + up.z * radialSpeed;
      }

      return {
        deltaVx: desTan.x - curTan.x,
        deltaVy: desTan.y - curTan.y,
        deltaVz: desTan.z - curTan.z,
      };
    }

    function collectMoveInput({ keys, cameraMode, camYaw, playerPos }) {
      const playerUp = getBodyUp(playerPos);
      const ballMoveBasis = getBallCameraBasis(playerPos, camYaw, 0);
      const moveForward = projectOnTangent(ballMoveBasis.forward, playerUp);
      const moveRight = projectOnTangent(ballMoveBasis.right, playerUp);
      let dirX = 0;
      let dirY = 0;
      let dirZ = 0;
      if (cameraMode === 'ball' && keys['KeyW']) { dirX += moveForward.x; dirY += moveForward.y; dirZ += moveForward.z; }
      if (cameraMode === 'ball' && keys['KeyS']) { dirX -= moveForward.x; dirY -= moveForward.y; dirZ -= moveForward.z; }
      if (cameraMode === 'ball' && keys['KeyA']) { dirX -= moveRight.x; dirY -= moveRight.y; dirZ -= moveRight.z; }
      if (cameraMode === 'ball' && keys['KeyD']) { dirX += moveRight.x; dirY += moveRight.y; dirZ += moveRight.z; }
      const dirLen = Math.hypot(dirX, dirY, dirZ);
      return {
        playerUp,
        moveForward,
        moveRight,
        dirX,
        dirY,
        dirZ,
        dirLen,
        hasMoveInput: dirLen > 0.0001,
        isSprinting: !!(keys['ShiftLeft'] || keys['ShiftRight']),
      };
    }

    function tryJump(gravityK) {
      if (!isGrounded) return false;
      const up = getBodyUp(playerSphere.pos);
      const jumpV = Math.sqrt(2 * gravityBody.g * gravityK * JUMP_HEIGHT);
      playerSphere.vel.x += up.x * jumpV;
      playerSphere.vel.y += up.y * jumpV;
      playerSphere.vel.z += up.z * jumpV;
      isGrounded = false;
      jumpAnimBoost = true;
      return true;
    }

    function pushOffDecorativeSpheres() {
      const body = playerSphere;
      for (let i = 0; i < spheres.length; i++) {
        if (i === playerIndex) continue;
        const other = spheres[i];
        const dx = body.pos.x - other.pos.x;
        const dy = body.pos.y - other.pos.y;
        const dz = body.pos.z - other.pos.z;
        const dist = Math.hypot(dx, dy, dz);
        const minDist = body.radius + other.radius;
        if (dist > minDist + 0.02 || dist <= 1e-4) continue;
        const nx = dx / dist;
        const ny = dy / dist;
        const nz = dz / dist;
        if (!isOnBodySurface(body)) continue;
        const push = (minDist - dist) * 0.85;
        body.pos.x += nx * push;
        body.pos.y += ny * push;
        body.pos.z += nz * push;
      }
    }

    function finalizeGroundContact(playerUp) {
      snapToGround(playerSphere, playerUp);
      if (isOnBodySurface(playerSphere)) isGrounded = true;
    }

    function updateFacing({ playerVel, playerUp, hasMoveInput, dirX, dirY, dirZ, dirLen, moveForward }) {
      const tangentVel = {
        x: playerVel.x - playerUp.x * dot3(playerVel, playerUp),
        y: playerVel.y - playerUp.y * dot3(playerVel, playerUp),
        z: playerVel.z - playerUp.z * dot3(playerVel, playerUp),
      };
      const tangentSpeed = Math.hypot(tangentVel.x, tangentVel.y, tangentVel.z);
      // Turn toward current intent without waiting for velocity to reverse.
      if (hasMoveInput && dirLen > 0.0001) {
        facingForward = { x: dirX / dirLen, y: dirY / dirLen, z: dirZ / dirLen };
      } else if (tangentSpeed > 0.35) {
        facingForward = tangentVel;
      } else if (!facingForward) {
        facingForward = moveForward;
      }
      return facingForward;
    }

    function buildCharacterUpdateState({
      dt,
      playerPos,
      playerVel,
      playerUp,
      renderOrigin,
      hasMoveInput,
      isSprinting,
      gravityBody,
      playerGrounded,
      hitboxRadius,
    }) {
      const justJumped = jumpAnimBoost;
      jumpAnimBoost = false;
      const feetPos = getFeetPosition(playerPos, playerUp);
      return {
        playerPos: feetPos,
        playerBodyPos: playerPos,
        playerVel,
        playerUp,
        supportNormal: playerUp,
        renderOrigin,
        facingForward,
        isGrounded: playerGrounded ?? isGrounded,
        hasMoveInput,
        isSprinting,
        moveSpeed,
        maxMoveSpeed: isSprinting ? SPEED_SPRINT : SPEED_WALK,
        justJumped,
        gravityBody,
        hitboxRadius: hitboxRadius ?? playerSphere.radius,
      };
    }

    function getThirdPersonRig(playerPos, playerUp) {
      const characterReady = !!characterLayer?.ready;
      const charHeight = characterReady
        ? (characterLayer.getPhysicsProfile?.()?.height ?? playerSphere.radius * 2)
        : playerSphere.radius * 2;
      const feetPos = getFeetPosition(playerPos, playerUp);
      const headOffset = charHeight * 0.82;
      const distBack = characterReady ? Math.max(charHeight * 1.7, 2.45) : playerSphere.radius * 1.6 + 1.0;
      return {
        characterReady,
        charHeight,
        distBack,
        // The caller adds this to the body centre, not the feet position.
        heightOffset: characterReady ? charHeight * 0.5 - getFeetOffset() : playerSphere.radius * 0.5,
        minCamDist: characterReady ? charHeight * 1.05 : 0.9,
        cameraAnchor: {
          x: feetPos.x + playerUp.x * headOffset,
          y: feetPos.y + playerUp.y * headOffset,
          z: feetPos.z + playerUp.z * headOffset,
        },
      };
    }

    function getHitboxDebugState() {
      return null;
    }

    function getHeadlampState(playerPos, playerUp, renderBasis, enabled) {
      if (!enabled) {
        return {
          enabled: false,
          pos: playerPos,
          dir: renderBasis?.forward || { x: 0, y: 0, z: 1 },
          intensity: 0,
          cosOuter: HEADLAMP_OUTER_COS,
          lampRadius: HEADLAMP_RADIUS,
        };
      }
      const rig = getThirdPersonRig(playerPos, playerUp);
      const beamDir = renderBasis.forward;
      const beamLen = Math.hypot(beamDir.x, beamDir.y, beamDir.z) || 1;
      const dir = {
        x: beamDir.x / beamLen,
        y: beamDir.y / beamLen,
        z: beamDir.z / beamLen,
      };
      const head = rig.cameraAnchor;
      return {
        enabled: true,
        pos: {
          x: head.x + dir.x * HEADLAMP_FORWARD_OFFSET,
          y: head.y + dir.y * HEADLAMP_FORWARD_OFFSET,
          z: head.z + dir.z * HEADLAMP_FORWARD_OFFSET,
        },
        dir,
        intensity: HEADLAMP_INTENSITY,
        cosOuter: HEADLAMP_OUTER_COS,
        lampRadius: HEADLAMP_RADIUS,
      };
    }

    function getVisibilityFlags({ cameraMode, thirdPerson, enableStereo }) {
      const characterReady = !!(characterLayer && characterLayer.ready);
      const showCharacterLayer = characterReady
        && cameraMode === 'ball'
        && thirdPerson;
      return {
        characterReady,
        showCharacterLayer,
        hidePlayerSphere: characterReady,
      };
    }

    return {
      playerIndex,
      playerSphere,
      HEIGHT,
      HITBOX_RADIUS,
      GROUND_OFFSET,
      COLLISION_RADIUS,
      SPEED_WALK,
      SPEED_SPRINT,
      JUMP_HEIGHT,
      SPHERE_STICK_SLOPE,
      get isGrounded() { return isGrounded; },
      set isGrounded(value) { isGrounded = value; },
      get jumpAnimBoost() { return jumpAnimBoost; },
      get moveSpeed() { return moveSpeed; },
      get facingForward() { return facingForward; },
      get characterLayer() { return characterLayer; },
      setCharacterLayer,
      getFeetOffset,
      getSurfaceGap,
      isOnBodySurface,
      getFeetPosition,
      applyPhysicsProfile,
      snapToGround,
      applyLocomotion,
      collectMoveInput,
      tryJump,
      pushOffDecorativeSpheres,
      finalizeGroundContact,
      updateFacing,
      buildCharacterUpdateState,
      getThirdPersonRig,
      getHeadlampState,
      getHitboxDebugState,
      getVisibilityFlags,
    };
  }

  window.EnginePlayer = {
    HEIGHT,
    HITBOX_RADIUS,
    GROUND_OFFSET,
    COLLISION_RADIUS,
    SPEED_WALK,
    SPEED_SPRINT,
    JUMP_HEIGHT,
    HEADLAMP_DIAMETER,
    HEADLAMP_RADIUS,
    HEADLAMP_OUTER_COS,
    HEADLAMP_INTENSITY,
    createPlayerController,
  };
})();
