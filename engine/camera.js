(function () {
  function orbitFrameDt(elapsed) {
    // Drop suspended-tab/compiler stalls, but retain ordinary slow-frame time.
    return Number.isFinite(elapsed) && elapsed > 0 && elapsed <= 0.25 ? elapsed : 0;
  }

  function stepOrbitAxis(velocity, input, dt, acceleration = 480, damping = 6, limit = 140) {
    if (!(dt > 0)) return { velocity, angle: 0 };
    if (input === 0) {
      const decay = Math.exp(-damping * dt);
      return { velocity: velocity * decay, angle: velocity * -Math.expm1(-damping * dt) / damping };
    }
    const a = input * acceleration;
    const target = Math.sign(input) * limit;
    const ramp = Math.min(dt, Math.max(0, (target - velocity) / a));
    // Integrate the ramp and capped portion separately, including direction reversals.
    return {
      velocity: velocity + a * ramp,
      angle: velocity * ramp + 0.5 * a * ramp * ramp + target * (dt - ramp),
    };
  }

  function stepOrbitPitch(position, velocity, input, dt) {
    position = Math.max(-89, Math.min(89, position));
    if ((position === 89 && velocity > 0) || (position === -89 && velocity < 0)) velocity = 0;
    if (!(dt > 0)) return { position, velocity };
    if (input === 0) {
      const step = stepOrbitAxis(velocity, input, dt);
      const next = position + step.angle;
      return { position: Math.max(-89, Math.min(89, next)),
        velocity: next >= 89 || next <= -89 ? 0 : step.velocity };
    }
    const target = Math.sign(input) * 140;
    let remaining = dt;
    while (remaining > 0) {
      if (velocity === 0 && ((position === 89 && input > 0) || (position === -89 && input < 0))) {
        return { position, velocity: 0 };
      }
      const a = velocity === target ? 0 : input * 480;
      const capTime = a === 0 ? Infinity : (target - velocity) / a;
      const turnTime = velocity * a < 0 ? -velocity / a : Infinity;
      const duration = Math.min(remaining, capTime, turnTime);
      const delta = velocity * duration + 0.5 * a * duration * duration;
      const next = position + delta;
      if (next > 89 || next < -89) {
        const bound = next > 89 ? 89 : -89;
        const distance = bound - position;
        // Stable first contact root on this monotonic (pre-turn/pre-cap) segment.
        const hit = a === 0 ? distance / velocity : 2 * distance /
          (velocity + Math.sign(distance) * Math.sqrt(velocity * velocity + 2 * a * distance));
        remaining -= hit;
        position = bound;
        velocity = 0;
      } else {
        position = next;
        velocity += a * duration;
        remaining -= duration;
        // Snap event velocities so roundoff cannot create a zero-length segment.
        if (duration === capTime) velocity = target;
        if (duration === turnTime) velocity = 0;
      }
    }
    if ((position === 89 && velocity > 0) || (position === -89 && velocity < 0)) velocity = 0;
    return { position, velocity };
  }

  function createCameraTools({ math, world }) {
    const { normalize3, cross3, dot3 } = math;
    const { getBodyUp, gravityBody } = world;

    function rotateAroundAxis(v, axis, angleRad) {
      const a = normalize3(axis);
      const c = Math.cos(angleRad);
      const s = Math.sin(angleRad);
      const k = dot3(v, a) * (1 - c);
      return {
        x: v.x * c + (a.y * v.z - a.z * v.y) * s + a.x * k,
        y: v.y * c + (a.z * v.x - a.x * v.z) * s + a.y * k,
        z: v.z * c + (a.x * v.y - a.y * v.x) * s + a.z * k,
      };
    }

    function getCameraBasis(yawDeg, pitchDeg, rollDeg) {
      const yaw = yawDeg * Math.PI / 180;
      const pitch = pitchDeg * Math.PI / 180;
      const roll = rollDeg * Math.PI / 180;
      const forward = normalize3({
        x: Math.cos(pitch) * Math.sin(yaw),
        y: Math.sin(pitch),
        z: Math.cos(pitch) * Math.cos(yaw),
      });
      const right = normalize3({ x: forward.z, y: 0, z: -forward.x });
      const up = normalize3(cross3(forward, right));
      const cr = Math.cos(roll);
      const sr = Math.sin(roll);
      const rolledRight = normalize3({
        x: right.x * cr + up.x * sr,
        y: right.y * cr + up.y * sr,
        z: right.z * cr + up.z * sr,
      });
      const rolledUp = normalize3(cross3(forward, rolledRight));
      return { forward, right: rolledRight, up: rolledUp };
    }

    function getTangentBasis(up) {
      let east = cross3({ x: 0, y: 1, z: 0 }, up);
      if (Math.hypot(east.x, east.y, east.z) < 1e-5) {
        east = cross3({ x: 0, y: 0, z: 1 }, up);
      }
      east = normalize3(east);
      const north = normalize3(cross3(up, east));
      return { east, north };
    }

    function getBallCameraBasis(pos, yawDeg, pitchDeg, rollDeg = 0) {
      const bodyUp = getBodyUp(pos);
      const { east, north } = getTangentBasis(bodyUp);
      const yaw = yawDeg * Math.PI / 180;
      const pitch = pitchDeg * Math.PI / 180;
      const roll = rollDeg * Math.PI / 180;
      const flatForward = normalize3({
        x: east.x * Math.sin(yaw) + north.x * Math.cos(yaw),
        y: east.y * Math.sin(yaw) + north.y * Math.cos(yaw),
        z: east.z * Math.sin(yaw) + north.z * Math.cos(yaw),
      });
      let right = normalize3(cross3(bodyUp, flatForward));
      const forward = normalize3(rotateAroundAxis(flatForward, right, -pitch));
      let up = normalize3(cross3(forward, right));
      if (Math.abs(roll) > 1e-8) {
        right = normalize3(rotateAroundAxis(right, forward, roll));
        up = normalize3(cross3(forward, right));
      }
      return { forward, right, up };
    }

    function setFreeCameraBasisFromAngles(state, yawDeg, pitchDeg, rollDeg = 0) {
      const basis = getCameraBasis(yawDeg, pitchDeg, rollDeg);
      state.forward = basis.forward;
      state.right = basis.right;
      state.up = basis.up;
      return syncFreeCameraAngles(state);
    }

    function orthonormalizeFreeCamera(state) {
      state.forward = normalize3(state.forward);
      state.right = normalize3(cross3(state.up, state.forward));
      state.up = normalize3(cross3(state.forward, state.right));
    }

    function rotateFreeCamera(state, yawRad, pitchRad, rollRad) {
      if (Math.abs(yawRad) > 1e-8) {
        state.forward = rotateAroundAxis(state.forward, state.up, yawRad);
        state.right = rotateAroundAxis(state.right, state.up, yawRad);
      }
      if (Math.abs(pitchRad) > 1e-8) {
        state.forward = rotateAroundAxis(state.forward, state.right, pitchRad);
        state.up = rotateAroundAxis(state.up, state.right, pitchRad);
      }
      if (Math.abs(rollRad) > 1e-8) {
        state.right = rotateAroundAxis(state.right, state.forward, rollRad);
        state.up = rotateAroundAxis(state.up, state.forward, rollRad);
      }
      orthonormalizeFreeCamera(state);
    }

    function getFreeCameraAngles(state) {
      const f = normalize3(state.forward);
      const yaw = Math.atan2(f.x, f.z);
      const pitch = Math.asin(Math.max(-1, Math.min(1, f.y)));
      const baseRight = normalize3({ x: f.z, y: 0, z: -f.x });
      const baseUp = normalize3(cross3(f, baseRight));
      const roll = Math.atan2(dot3(state.right, baseUp), dot3(state.right, baseRight));
      return {
        yaw: yaw * 180 / Math.PI,
        pitch: pitch * 180 / Math.PI,
        roll: roll * 180 / Math.PI,
      };
    }

    function syncFreeCameraAngles(state) {
      const angles = getFreeCameraAngles(state);
      state.yaw = angles.yaw;
      state.pitch = angles.pitch;
      state.roll = angles.roll;
      return angles;
    }

    function keepAboveBodySurface(pos, clearance = 0.2) {
      const up = getBodyUp(pos);
      const minDist = gravityBody.radius + clearance;
      const dist = Math.hypot(pos.x - gravityBody.center.x, pos.y - gravityBody.center.y, pos.z - gravityBody.center.z);
      if (dist < minDist) {
        pos.x = gravityBody.center.x + up.x * minDist;
        pos.y = gravityBody.center.y + up.y * minDist;
        pos.z = gravityBody.center.z + up.z * minDist;
      }
      return pos;
    }

    return {
      getCameraBasis,
      getTangentBasis,
      getBallCameraBasis,
      rotateAroundAxis,
      setFreeCameraBasisFromAngles,
      orthonormalizeFreeCamera,
      rotateFreeCamera,
      getFreeCameraAngles,
      syncFreeCameraAngles,
      keepAboveBodySurface,
    };
  }

  window.EngineCamera = { createCameraTools, stepOrbitAxis, stepOrbitPitch, orbitFrameDt };
})();
