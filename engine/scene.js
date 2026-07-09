(function () {
  const START_LAT_DEG = 23.0;
  const START_LON_DEG = 0.0;

  function createSurfaceTools({ bodyCenter, bodyRadius, normalize3, spawnLatDeg, spawnLonDeg }) {
    function makeSurfaceFrame(latDeg, lonDeg) {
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
      const tangent = {
        x: startFrame.origin.x + startFrame.east.x * eastMeters + startFrame.north.x * northMeters,
        y: startFrame.origin.y + startFrame.east.y * eastMeters + startFrame.north.y * northMeters,
        z: startFrame.origin.z + startFrame.east.z * eastMeters + startFrame.north.z * northMeters,
      };
      return window.EngineWorld.placeAboveSurface(tangent, heightMeters, bodyCenter, bodyRadius);
    }

    return { startFrame, localSurfacePoint, bodyCenter, bodyRadius };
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
      axisZ: north,
      half: { x: halfEast, y: halfUp, z: halfNorth },
      color: color || { r: 0.62, g: 0.56, b: 0.48 },
      reflectivity: 0.0,
      roughness: 0.85,
      restitution: 0.35,
      friction: 0.28,
    };
  }

  const PLAYER_SPAWN_EAST = 5.5;
  const PLAYER_SPAWN_NORTH = -6.0;

  function addHouseObject(sceneObjects, tools) {
    const wall = 0.22;
    const width = 6.0;
    const depth = 5.0;
    const height = 3.0;
    const centerE = PLAYER_SPAWN_EAST;
    const centerN = PLAYER_SPAWN_NORTH;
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
    const add = (...args) => sceneObjects.push(createLocalBox(tools, ...args));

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

  function randColor() {
    return {
      r: 0.1 + Math.random() * 0.9,
      g: 0.1 + Math.random() * 0.9,
      b: 0.1 + Math.random() * 0.9,
    };
  }

  function createDefaultScene({
    sceneMode = 'earth',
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
  }) {
    const tools = createSurfaceTools({
      bodyCenter,
      bodyRadius,
      normalize3,
      spawnLatDeg,
      spawnLonDeg,
    });
    const spheres = [];
    const sceneObjects = [];
    if (spawnMode !== 'ring') {
      addHouseObject(sceneObjects, tools);
    }

    for (let i = 0; i < maxSpheres; i++) {
      const radius = 0.4 + Math.random() * 0.8;
      const x = (Math.random() - 0.5) * 6.0;
      const z = -3.0 + (Math.random() - 0.5) * 4.0;
      const height = radius;
      spheres.push({
        pos: tools.localSurfacePoint(x, height, z),
        vel: { x: 0.0, y: 0.0, z: 0.0 },
        radius,
        mass: radius * radius * radius * 2.0,
        restitution: 0.1 + Math.random() * 0.8,
        friction: 0.1,
        color: randColor(),
        reflectivity: Math.random() * 0.3,
        roughness: 0.2 + Math.random() * 0.8,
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

    return { spheres, sceneObjects, playerSphere, orbitalRing, sceneMode, ...tools };
  }

  window.EngineScene = {
    START_LAT_DEG,
    START_LON_DEG,
    PLAYER_SPAWN_EAST,
    PLAYER_SPAWN_NORTH,
    createDefaultScene,
    createSurfaceTools,
    createLocalBox,
  };
})();
