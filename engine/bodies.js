(function () {
  const GRAVITATIONAL_CONSTANT = 6.67430e-11;

  function surfaceGravity(body) {
    return GRAVITATIONAL_CONSTANT * body.mass / (body.radius * body.radius);
  }

  function createBodyContext(body) {
    const center = body.center;
    const radius = body.radius;
    return {
      id: body.id,
      kind: body.kind,
      center,
      radius,
      mass: body.mass,
      g: surfaceGravity(body),
      gravitySource: !!body.gravitySource,
      textures: body.textures || null,
      atmosphere: body.atmosphere || null,
      acoustics: body.acoustics || null,
      clouds: body.clouds || null,
      spawn: body.spawn || null,
      getUp(pos) {
        return window.EngineWorld.getUpAt(pos, center);
      },
    };
  }

  /** Default scene: one large sphere with gravity, atmosphere, and surface textures. */
  function createDefaultWorld({ spawn } = {}) {
    let start = { latDeg: 23.0, lonDeg: 0.0 };
    if (spawn != null) {
      if (typeof spawn !== 'object' || !Number.isFinite(spawn.latDeg)
        || !Number.isFinite(spawn.lonDeg) || Math.abs(spawn.latDeg) > 90) {
        throw new RangeError('World spawn requires finite latitude/longitude in degrees');
      }
      start = { latDeg: spawn.latDeg,
        lonDeg: window.EngineWorld.normalizeLongitude(spawn.lonDeg) };
    }
    const radius = 6_371_000;
    const mass = 5.9722e24;
    const bodies = [
      {
        id: 'world',
        kind: 'sphere',
        center: { x: 0, y: -radius, z: 0 },
        radius,
        mass,
        acoustics: { surfacePressurePa: 101325, scaleHeightM: 8500, topHeightM: 100000 },
        gravitySource: true,
        textures: {
          day: 'assets/earth_bmng_august_16384.jpg',
          night: 'assets/earth_black_marble_8192.jpg',
        },
        atmosphere: {
          thickness: 100_000,
          scaleHeight: 8500,
        },
        clouds: {
          bottom: 1800,
          top: 12_000,
        },
        spawn: start,
      },
    ];
    const primary = bodies.find((b) => b.gravitySource) || bodies[0];
    return {
      bodies,
      primary,
      primaryContext: createBodyContext(primary),
      sun: {
        radius: 696_340_000,
        distance: 149_597_870_700,
        angularRadius: Math.asin(696_340_000 / 149_597_870_700),
      },
    };
  }

  /** Empty lab room: flat Y-up gravity, no planet render. */
  function createLabRoomWorld() {
    const primary = {
      id: 'lab-room',
      kind: 'flat',
      flatGravity: true,
      center: { x: 0, y: 0, z: 0 },
      radius: 0,
      mass: 1,
      gravitySource: false,
      g: 9.81,
      acoustics: { pressurePa: 101325 },
      getUp() {
        return { x: 0, y: 1, z: 0 };
      },
    };
    return {
      bodies: [primary],
      primary,
      primaryContext: primary,
      sun: {
        radius: 696_340_000,
        distance: 149_597_870_700,
        angularRadius: 0.0046,
      },
    };
  }

  function createEnvironmentLayers({ body, atmosphere, cloudLayer, terrainProvider }) {
    const bodyAtmosphere = body?.atmosphere || {};
    return [
      {
        type: 'atmosphere',
        bodyId: body?.id,
        get enabled() { return atmosphere.enabled(); },
        get density() { return atmosphere.density(); },
        get thickness() { return atmosphere.thickness(); },
        get color() { return atmosphere.color(); },
        defaultThickness: bodyAtmosphere.thickness ?? 100_000,
      },
      {
        type: 'cloudLayer',
        bodyId: body?.id,
        enabled: cloudLayer.enabled,
        bottom: cloudLayer.bottom ?? body?.clouds?.bottom ?? 1800,
        top: cloudLayer.top ?? body?.clouds?.top ?? 12_000,
        density: cloudLayer.density,
      },
      {
        type: 'terrainProvider',
        bodyId: body?.id,
        provider: 'nextzen-terrain-tiles',
        enabled: terrainProvider.enabled,
        apiKey: terrainProvider.apiKey,
        zoom: terrainProvider.zoom,
        status: 'off',
        lastSample: null,
      },
    ];
  }

  // Authored isothermal approximation, independent of optical density settings.
  function getAcousticPressureAt(body, position) {
    const medium = body.acoustics;
    if (!medium) return 0;
    if (medium.pressurePa !== undefined) return medium.pressurePa;
    const height = Math.hypot(position.x - body.center.x,
      position.y - body.center.y, position.z - body.center.z) - body.radius;
    if (height >= medium.topHeightM) return 0;
    return medium.surfacePressurePa * Math.exp(-Math.max(0, height) / medium.scaleHeightM);
  }

  window.EngineBodies = {
    getAcousticPressureAt,
    GRAVITATIONAL_CONSTANT,
    surfaceGravity,
    createBodyContext,
    createDefaultWorld,
    createLabRoomWorld,
    createEnvironmentLayers,
  };
})();
