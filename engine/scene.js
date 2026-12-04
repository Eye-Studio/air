(function () {
  const START_LAT_DEG = 23.0;
  const START_LON_DEG = 0.0;
  const BODY_FIT_EPS = 1e-3;
  const ANCHOR_LATLON_EPS_DEG = 1e-7;

  function near3(a, b, eps) {
    return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) <= eps;
  }

  function validateTerrainPatchFit(terrainPatch, bodyCenter, bodyRadius, spawnLatDeg, spawnLonDeg) {
    if (!terrainPatch) return null;
    if (typeof terrainPatch.queryLocal !== 'function' || typeof terrainPatch.localToWorld !== 'function') {
      throw new Error('EngineScene: terrainPatch missing queryLocal/localToWorld');
    }
    if (!terrainPatch.body || !terrainPatch.frame || !terrainPatch.anchor) {
      throw new Error('EngineScene: terrainPatch missing body/frame/anchor');
    }
    const br = terrainPatch.body.radius;
    if (!(Math.abs(br - bodyRadius) <= BODY_FIT_EPS)) {
      throw new RangeError('EngineScene: terrainPatch.body.radius does not fit scene body');
    }
    if (!near3(terrainPatch.body.center, bodyCenter, BODY_FIT_EPS)) {
      throw new RangeError('EngineScene: terrainPatch.body.center does not fit scene body');
    }
    const lat = spawnLatDeg ?? START_LAT_DEG;
    const lon = spawnLonDeg ?? START_LON_DEG;
    const lonDelta = ((terrainPatch.anchor.lon - lon + 540) % 360 + 360) % 360 - 180;
    if (!Number.isFinite(lat) || !Number.isFinite(lon)
      || Math.abs(terrainPatch.anchor.lat - lat) > ANCHOR_LATLON_EPS_DEG
      || Math.abs(lonDelta) > ANCHOR_LATLON_EPS_DEG) {
      throw new RangeError('EngineScene: terrainPatch.anchor does not fit spawn lat/lon');
    }
    if (!(Number.isFinite(terrainPatch.anchor.height))) {
      throw new RangeError('EngineScene: terrainPatch.anchor.height must be finite');
    }
    return terrainPatch;
  }

  function createSurfaceTools({
    bodyCenter,
    bodyRadius,
    normalize3,
    spawnLatDeg,
    spawnLonDeg,
    terrainPatch = null,
  }) {
    const patch = validateTerrainPatchFit(
      terrainPatch,
      bodyCenter,
      bodyRadius,
      spawnLatDeg,
      spawnLonDeg
    );

    function makeSurfaceFrame(latDeg, lonDeg) {
      if (patch) {
        const origin = {
          x: patch.frame.origin.x,
          y: patch.frame.origin.y,
          z: patch.frame.origin.z,
        };
        const q0 = patch.queryLocal(0, 0);
        if (!q0 || !Number.isFinite(q0.height)) {
          throw new Error('EngineScene: terrainPatch missing sample at anchor (0,0)');
        }
        // Frame origin is already height-anchored; keep DEM up/east/north.
        return {
          origin,
          up: { x: patch.frame.up.x, y: patch.frame.up.y, z: patch.frame.up.z },
          east: { x: patch.frame.east.x, y: patch.frame.east.y, z: patch.frame.east.z },
          north: { x: patch.frame.north.x, y: patch.frame.north.y, z: patch.frame.north.z },
          terrainHeight: q0.height,
        };
      }
      const lat = latDeg * Math.PI / 180;
      const lon = lonDeg * Math.PI / 180;
      const cosLat = Math.cos(lat);
      const sinLat = Math.sin(lat);
      const cosLon = Math.cos(lon);
      const sinLon = Math.sin(lon);
      const up = normalize3({ x: cosLat * sinLon, y: sinLat, z: cosLat * cosLon });
      const east = normalize3({ x: cosLon, y: 0, z: -sinLon });
      const north = normalize3({ x: -sinLat * sinLon, y: cosLat, z: -sinLat * cosLon });
      const origin = {
        x: bodyCenter.x + up.x * bodyRadius,
        y: bodyCenter.y + up.y * bodyRadius,
        z: bodyCenter.z + up.z * bodyRadius,
      };
      return { origin, up, east, north };
    }

    const lat = spawnLatDeg ?? START_LAT_DEG;
    const lon = spawnLonDeg ?? START_LON_DEG;
    const startFrame = makeSurfaceFrame(lat, lon);

    function localSurfacePoint(eastMeters, heightMeters, northMeters) {
      if (patch) {
        // Patch local axes: x=east, z=south ⇒ z = -north.
        const localX = eastMeters;
        const localZ = -northMeters;
        const sample = patch.queryLocal(localX, localZ);
        if (!sample || !Number.isFinite(sample.height)) {
          throw new Error(
            `EngineScene: terrain sample missing/outside at east=${eastMeters} north=${northMeters}`
          );
        }
        const surface = patch.localToWorld({ x: localX, y: sample.height, z: localZ });
        return {
          x: surface.x + startFrame.up.x * heightMeters,
          y: surface.y + startFrame.up.y * heightMeters,
          z: surface.z + startFrame.up.z * heightMeters,
        };
      }
      const tangent = {
        x: startFrame.origin.x + startFrame.east.x * eastMeters + startFrame.north.x * northMeters,
        y: startFrame.origin.y + startFrame.east.y * eastMeters + startFrame.north.y * northMeters,
        z: startFrame.origin.z + startFrame.east.z * eastMeters + startFrame.north.z * northMeters,
      };
      return window.EngineWorld.placeAboveSurface(tangent, heightMeters, bodyCenter, bodyRadius);
    }

    return {
      startFrame,
      localSurfacePoint,
      bodyCenter,
      bodyRadius,
      terrainPatch: patch,
    };
  }

  function createLocalBox(tools, name, eastMeters, heightMeters, northMeters, halfEast, halfUp, halfNorth, color) {
    const { startFrame, localSurfacePoint, bodyCenter, bodyRadius } = tools;
    const center = localSurfacePoint(eastMeters, heightMeters, northMeters);
    const up = window.EngineWorld.getUpAt(center, bodyCenter);
    const east = window.EngineWorld.projectOnTangent(startFrame.east, up);
    const north = window.EngineWorld.normalize3(window.EngineWorld.cross3(up, east));
    const eastFinal = window.EngineWorld.normalize3(window.EngineWorld.cross3(north, up));
    return {
      type: 'box',
      name,
      center,
      axisX: eastFinal,
      axisY: up,
      // A box is symmetric under axis sign changes, but a quaternion cannot
      // represent the mirrored east/up/north basis. Use east/up/south for Jolt.
      axisZ: { x: -north.x, y: -north.y, z: -north.z },
      half: { x: halfEast, y: halfUp, z: halfNorth },
      color: color || { r: 0.62, g: 0.56, b: 0.48 },
      reflectivity: 0.0,
      roughness: 0.85,
      restitution: 0.35,
      friction: 0.28,
    };
  }

  const HOUSE_CENTER_EAST = 5.5;
  const HOUSE_CENTER_NORTH = -6.0;
  const PLAYER_SPAWN_EAST = HOUSE_CENTER_EAST;
  // Start beyond the front doorway, with room for the ordinary follow camera.
  const PLAYER_SPAWN_NORTH = HOUSE_CENTER_NORTH + 4.0;

  function addHouseObject(sceneObjects, tools) {
    const wall = 0.22;
    const width = 6.0;
    const depth = 5.0;
    const height = 3.0;
    const centerE = HOUSE_CENTER_EAST;
    const centerN = HOUSE_CENTER_NORTH;
    const wallColor = { r: 0.58, g: 0.53, b: 0.46 };
    const roofColor = { r: 0.38, g: 0.31, b: 0.25 };
    const trimColor = wallColor;
    const frontN = centerN + depth * 0.5;
    const backN = centerN - depth * 0.5;
    const leftE = centerE - width * 0.5;
    const rightE = centerE + width * 0.5;
    const doorW = 2.0;
    const doorH = 2.05;
    const winW = 1.0;
    const winH = 0.8;
    const winY = 1.55;
    const surfaceAnchor = tools.localSurfacePoint(centerE, 0, centerN);
    const add = (...args) => sceneObjects.push({ ...createLocalBox(tools, ...args), surfaceAnchor });

    add('house.front.left', centerE - (width + doorW) * 0.25, height * 0.5, frontN, (width - doorW) * 0.25, height * 0.5, wall * 0.5, wallColor);
    add('house.front.right', centerE + (width + doorW) * 0.25, height * 0.5, frontN, (width - doorW) * 0.25, height * 0.5, wall * 0.5, wallColor);
    add('house.front.header', centerE, doorH + (height - doorH) * 0.5, frontN, doorW * 0.5, (height - doorH) * 0.5, wall * 0.5, trimColor);

    const leftWinE = centerE - 1.55;
    const rightWinE = centerE + 1.55;
    const leftWinL = leftWinE - winW * 0.5;
    const leftWinR = leftWinE + winW * 0.5;
    const rightWinL = rightWinE - winW * 0.5;
    const rightWinR = rightWinE + winW * 0.5;
    const addBackSegment = (name, e0, e1, color = wallColor) => {
      add(name, (e0 + e1) * 0.5, height * 0.5, backN, (e1 - e0) * 0.5, height * 0.5, wall * 0.5, color);
    };
    addBackSegment('house.back.left.post', leftE, leftWinL);
    addBackSegment('house.back.center.post', leftWinR, rightWinL, trimColor);
    addBackSegment('house.back.right.post', rightWinR, rightE);
    for (const [name, winE] of [['left', leftWinE], ['right', rightWinE]]) {
      add(`house.back.${name}.below`, winE, (winY - winH * 0.5) * 0.5, backN, winW * 0.5, (winY - winH * 0.5) * 0.5, wall * 0.5, wallColor);
      add(`house.back.${name}.above`, winE, winY + winH * 0.5 + (height - winY - winH * 0.5) * 0.5, backN, winW * 0.5, (height - winY - winH * 0.5) * 0.5, wall * 0.5, wallColor);
    }

    add('house.left.wall', leftE, height * 0.5, centerN, wall * 0.5, height * 0.5, depth * 0.5, wallColor);
    add('house.right.wall', rightE, height * 0.5, centerN, wall * 0.5, height * 0.5, depth * 0.5, wallColor);
    add('house.roof', centerE, height + wall * 0.5, centerN, width * 0.55, wall * 0.5, depth * 0.55, roofColor);
  }

  function randColor(random) {
    return {
      r: 0.1 + random() * 0.9,
      g: 0.1 + random() * 0.9,
      b: 0.1 + random() * 0.9,
    };
  }

  const SCENE_CONTENT_PROFILE = Object.freeze({
    ROCKET_PAD: 'rocket-pad',
  });
  const ROCKET_PAD_SENTINEL_EAST = 0;
  const ROCKET_PAD_SENTINEL_NORTH = -40;

  function createRocketPadScene({
    sceneMode = 'earth',
    maxSpheres,
    playerIndex,
    bodyCenter,
    bodyRadius,
    normalize3,
    spawnLatDeg,
    spawnLonDeg,
    playerCollisionRadius = 0.36,
    playerGroundOffset = 0.89,
    terrainPatch = null,
  }) {
    if (sceneMode !== 'earth') {
      throw new RangeError('Rocket pad scene admission keeps sceneMode earth for surface tools and DEM');
    }
    if (playerIndex !== 0 || !Number.isInteger(maxSpheres) || maxSpheres < 1 || maxSpheres > 32) {
      throw new RangeError('Rocket pad requires player slot0 and sphere capacity 1..32');
    }
    const tools = createSurfaceTools({
      bodyCenter,
      bodyRadius,
      normalize3,
      spawnLatDeg,
      spawnLonDeg,
      terrainPatch,
    });
    const playerSphere = {
      pos: tools.localSurfacePoint(
        ROCKET_PAD_SENTINEL_EAST,
        playerGroundOffset,
        ROCKET_PAD_SENTINEL_NORTH
      ),
      vel: { x: 0.0, y: 0.0, z: 0.0 },
      radius: playerCollisionRadius,
      mass: playerCollisionRadius * playerCollisionRadius * playerCollisionRadius * 2.0,
      restitution: 0,
      friction: 0.85,
      color: { r: 0.0, g: 0.0, b: 0.0 },
      reflectivity: 0.1,
      roughness: 0,
      lifecycleSentinel: true,
    };
    return {
      contentProfile: SCENE_CONTENT_PROFILE.ROCKET_PAD,
      sceneMode,
      spheres: [playerSphere],
      sceneObjects: [],
      playerSphere,
      orbitalRing: null,
      terrainPatch: tools.terrainPatch,
      ...tools,
    };
  }

  function createDefaultScene({
    sceneMode = 'earth',
    contentProfile,
    spawnMode = 'surface',
    maxSpheres,
    playerIndex,
    bodyCenter,
    bodyRadius,
    normalize3,
    spawnLatDeg,
    spawnLonDeg,
    playerCollisionRadius = 0.36,
    playerGroundOffset = 0.89,
    terrainPatch = null,
    sceneSeed,
  }) {
    if (contentProfile === SCENE_CONTENT_PROFILE.ROCKET_PAD) {
      return createRocketPadScene({
        sceneMode,
        maxSpheres,
        playerIndex,
        bodyCenter,
        bodyRadius,
        normalize3,
        spawnLatDeg,
        spawnLonDeg,
        playerCollisionRadius,
        playerGroundOffset,
        terrainPatch,
      });
    }
    if (sceneSeed !== undefined && (!Number.isInteger(sceneSeed) || sceneSeed < 0 || sceneSeed > 0xffffffff)) {
      throw new RangeError('Scene sceneSeed must be an unsigned 32-bit integer');
    }
    let randomState = sceneSeed;
    const random = sceneSeed === undefined ? Math.random : () => {
      randomState = (Math.imul(randomState, 1664525) + 1013904223) >>> 0;
      return randomState / 4294967296;
    };
    const tools = createSurfaceTools({
      bodyCenter,
      bodyRadius,
      normalize3,
      spawnLatDeg,
      spawnLonDeg,
      terrainPatch,
    });
    const spheres = [];
    const sceneObjects = [];
    if (spawnMode !== 'ring') {
      addHouseObject(sceneObjects, tools);
    }

    for (let i = 0; i < maxSpheres; i++) {
      const radius = 0.4 + random() * 0.8;
      const x = (random() - 0.5) * 6.0;
      const z = -3.0 + (random() - 0.5) * 4.0;
      const height = radius;
      spheres.push({
        pos: tools.localSurfacePoint(x, height, z),
        vel: { x: 0.0, y: 0.0, z: 0.0 },
        radius,
        mass: radius * radius * radius * 2.0,
        restitution: 0.1 + random() * 0.8,
        friction: 0.1,
        color: randColor(random),
        reflectivity: random() * 0.3,
        roughness: 0.2 + random() * 0.8,
      });
    }

    const playerSphere = spheres[playerIndex];
    playerSphere.radius = playerCollisionRadius;
    playerSphere.restitution = 0;
    playerSphere.friction = 0.85;
    playerSphere.mass = playerSphere.radius * playerSphere.radius * playerSphere.radius * 2.0;
    const orbitalRing = window.EngineRing?.createOrbitalRing?.({
      center: bodyCenter,
      radius: bodyRadius,
      mass: 5.9722e24,
    });
    if (orbitalRing) {
      orbitalRing.collisionMode = spawnMode === 'ring' ? 'interior' : 'solid';
    }
    if (spawnMode === 'ring' && orbitalRing) {
      window.EngineRing.placeSphereInside(playerSphere, orbitalRing);
    } else {
      playerSphere.pos = tools.localSurfacePoint(PLAYER_SPAWN_EAST, playerGroundOffset, PLAYER_SPAWN_NORTH);
    }
    playerSphere.color = { r: 0.0, g: 0.0, b: 0.0 };
    playerSphere.reflectivity = 0.1;
    playerSphere.roughness = 0;

    return {
      spheres,
      sceneObjects,
      playerSphere,
      orbitalRing,
      sceneMode,
      terrainPatch: tools.terrainPatch,
      ...tools,
    };
  }

  window.EngineScene = {
    START_LAT_DEG,
    START_LON_DEG,
    PLAYER_SPAWN_EAST,
    PLAYER_SPAWN_NORTH,
    SCENE_CONTENT_PROFILE,
    ROCKET_PAD_SENTINEL_EAST,
    ROCKET_PAD_SENTINEL_NORTH,
    createRocketPadScene,
    createDefaultScene,
    createSurfaceTools,
    createLocalBox,
  };
})();
