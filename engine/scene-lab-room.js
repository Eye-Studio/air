(function () {
  const ROOM_HALF = 50;
  const ROOM_HEIGHT = 12.5;
  const WALL_T = 0.1;
  const RENDER_DIST = 280;
  const LAB_GRAVITY = 9.81;

  function createWorldBox(name, cx, cy, cz, hx, hy, hz, color, opts = {}) {
    return {
      type: 'box',
      name,
      center: { x: cx, y: cy, z: cz },
      axisX: { x: 1, y: 0, z: 0 },
      axisY: { x: 0, y: 1, z: 0 },
      axisZ: { x: 0, y: 0, z: 1 },
      half: { x: hx, y: hy, z: hz },
      color,
      reflectivity: opts.reflectivity ?? 0.05,
      roughness: opts.roughness ?? 0.85,
      materialType: opts.materialType ?? 0,
      restitution: opts.restitution ?? 0.25,
      friction: opts.friction ?? 0.4,
      // Explicit solver role — never inferred from dimensions.
      physicsRole: opts.physicsRole ?? 'static-wall',
    };
  }

  function createLineLight(name, p0, p1, radius, color, emission) {
    return {
      type: 'lineLight',
      name,
      p0,
      p1,
      radius,
      color,
      emission,
    };
  }

  function createLampFixture(name, centerZ, halfLen, color, emission) {
    const lampY = ROOM_HEIGHT - 0.18;
    const lampHalfY = 0.12;
    const lampHalfZ = 0.18;
    const emitterY = lampY - lampHalfY - 0.01;
    const emitterRadius = 0.025;
    return [
      {
        type: 'box',
        name: `${name}.body`,
        center: { x: 0, y: lampY, z: centerZ },
        axisX: { x: 1, y: 0, z: 0 },
        axisY: { x: 0, y: 1, z: 0 },
        axisZ: { x: 0, y: 0, z: 1 },
        half: { x: halfLen, y: lampHalfY, z: lampHalfZ },
        color,
        emission,
        reflectivity: 0,
        roughness: 0.04,
        materialType: 0,
        restitution: 0.25,
        friction: 0.4,
        physicsRole: 'static-wall',
      },
      createLineLight(
        name,
        { x: -halfLen, y: emitterY, z: centerZ },
        { x: halfLen, y: emitterY, z: centerZ },
        emitterRadius,
        color,
        emission
      ),
    ];
  }

  function randColor(random) {
    return {
      r: 0.15 + random() * 0.85,
      g: 0.15 + random() * 0.85,
      b: 0.15 + random() * 0.85,
    };
  }

  function createLabRoomScene({
    maxSpheres,
    playerIndex,
    playerCollisionRadius = 0.36,
    sceneSeed,
  }) {
    if (sceneSeed !== undefined && (!Number.isInteger(sceneSeed) || sceneSeed < 0 || sceneSeed > 0xffffffff)) {
      throw new RangeError('Lab sceneSeed must be an unsigned 32-bit integer');
    }
    let randomState = sceneSeed;
    const random = sceneSeed === undefined ? Math.random : () => {
      randomState = (Math.imul(randomState, 1664525) + 1013904223) >>> 0;
      return randomState / 4294967296;
    };
    const sceneObjects = [];
    const ht = WALL_T * 0.5;
    const midY = ROOM_HEIGHT * 0.5;
    const wallColor = { r: 0.54, g: 0.58, b: 0.66 };
    const floorColor = { r: 0.36, g: 0.35, b: 0.33 };

    sceneObjects.push(createWorldBox('lab.floor', 0, -ht, 0, ROOM_HALF, ht, ROOM_HALF, floorColor, {
      reflectivity: 0.025,
      roughness: 0.82,
      materialType: 1,
      physicsRole: 'ground',
    }));
    sceneObjects.push(createWorldBox('lab.ceiling', 0, ROOM_HEIGHT + ht, 0, ROOM_HALF, ht, ROOM_HALF, { r: 0.96, g: 0.97, b: 0.98 }, {
      reflectivity: 0.0,
      roughness: 0.88,
      materialType: 3,
      physicsRole: 'static-wall',
    }));
    sceneObjects.push(createWorldBox('lab.wall.n', 0, midY, ROOM_HALF + ht, ROOM_HALF, midY, ht, wallColor, {
      reflectivity: 0,
      roughness: 0.96,
      materialType: 2,
      physicsRole: 'static-wall',
    }));
    sceneObjects.push(createWorldBox('lab.wall.s', 0, midY, -ROOM_HALF - ht, ROOM_HALF, midY, ht, wallColor, {
      reflectivity: 0,
      roughness: 0.96,
      materialType: 2,
      physicsRole: 'static-wall',
    }));
    sceneObjects.push(createWorldBox('lab.wall.e', ROOM_HALF + ht, midY, 0, ht, midY, ROOM_HALF, wallColor, {
      reflectivity: 0,
      roughness: 0.96,
      materialType: 2,
      physicsRole: 'static-wall',
    }));
    sceneObjects.push(createWorldBox('lab.wall.w', -ROOM_HALF - ht, midY, 0, ht, midY, ROOM_HALF, wallColor, {
      reflectivity: 0,
      roughness: 0.96,
      materialType: 2,
      physicsRole: 'static-wall',
    }));

    const lampColor = { r: 1.0, g: 0.98, b: 0.9 };
    const lampHalfLen = 12;
    // Scene-linear source radiance: old line-strength 4 * 1.15 * pi / (2 * 0.025m).
    // Keeps distant diffuse illumination while making the visible emitter agree.
    const lampEmission = 289.026524130261;
    sceneObjects.push(...createLampFixture(
      'lab.lamp.a',
      -ROOM_HALF * 0.32,
      lampHalfLen,
      lampColor,
      lampEmission
    ));
    sceneObjects.push(...createLampFixture(
      'lab.lamp.b',
      ROOM_HALF * 0.32,
      lampHalfLen,
      lampColor,
      lampEmission
    ));

    const playerSphere = {
      pos: { x: 0, y: playerCollisionRadius, z: -20 },
      vel: { x: 0, y: 0, z: 0 },
      radius: playerCollisionRadius,
      mass: playerCollisionRadius ** 3 * 2,
      restitution: 0,
      friction: 0.85,
      color: { r: 0, g: 0, b: 0 },
      reflectivity: 0.1,
      roughness: 0,
    };

    const spheres = [];
    const decorativeTarget = Math.min(14, maxSpheres - 1);
    let decorative = 0;
    for (let i = 0; i < maxSpheres; i++) {
      if (i === playerIndex) {
        spheres.push(playerSphere);
        continue;
      }
      if (decorative < decorativeTarget) {
        const radius = 0.22 + random() * 0.42;
        spheres.push({
          pos: {
            x: (random() - 0.5) * ROOM_HALF * 1.6,
            y: radius,
            z: (random() - 0.5) * ROOM_HALF * 1.6,
          },
          vel: { x: 0, y: 0, z: 0 },
          radius,
          mass: radius ** 3 * 2,
          restitution: 0.15 + random() * 0.65,
          friction: 0.12,
          color: randColor(random),
          reflectivity: random() * 0.3,
          roughness: 0.15 + random() * 0.7,
        });
        decorative++;
      } else {
        spheres.push({
          pos: { x: 0, y: -1000, z: 0 },
          vel: { x: 0, y: 0, z: 0 },
          radius: 0.01,
          mass: 0.01,
          restitution: 0,
          friction: 0,
          color: { r: 0, g: 0, b: 0 },
          reflectivity: 0,
          roughness: 1,
        });
      }
    }

    const startFrame = {
      origin: { x: 0, y: 0, z: 0 },
      up: { x: 0, y: 1, z: 0 },
      east: { x: 1, y: 0, z: 0 },
      north: { x: 0, y: 0, z: 1 },
    };

    return {
      sceneMode: 'lab-room',
      spheres,
      sceneObjects,
      playerSphere,
      orbitalRing: null,
      startFrame,
      bodyCenter: { x: 0, y: 0, z: 0 },
      bodyRadius: 0,
      localSurfacePoint(eastMeters, heightMeters, northMeters) {
        return { x: eastMeters, y: heightMeters, z: northMeters };
      },
    };
  }

  window.EngineSceneLabRoom = {
    ROOM_HALF,
    ROOM_HEIGHT,
    RENDER_DIST,
    LAB_GRAVITY,
    createLabRoomScene,
  };
})();
