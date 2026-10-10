(function () {
  const model = window.EngineWaterWaveModel;
  if (!model) {
    throw new Error('EngineWaterWaveModel required before engine/game/lake-scene.js');
  }
  const GROUND_CLEARANCE = 0.36;

  function highestWaveCrest() {
    return model.highestWaveCrest();
  }

  function overlapsScene(east, north, scene) {
    const position = scene.localSurfacePoint(east, scene.playerSphere.radius, north);
    const pad = scene.playerSphere.radius + 0.5;
    for (const object of scene.sceneObjects) {
      if (object.type !== 'box' || !object.name?.startsWith('house.')) continue;
      const delta = { x: position.x - object.center.x, y: position.y - object.center.y, z: position.z - object.center.z };
      const project = axis => delta.x * axis.x + delta.y * axis.y + delta.z * axis.z;
      // Include the roof footprint: a point inside the room must not pass just
      // because it is separated from the thin wall colliders.
      if (Math.abs(project(object.axisX)) <= object.half.x + pad
        && Math.abs(project(object.axisZ)) <= object.half.z + pad) return true;
    }
    return scene.spheres.some(sphere => sphere !== scene.playerSphere
      && Math.hypot(position.x - sphere.pos.x, position.y - sphere.pos.y, position.z - sphere.pos.z)
        < scene.playerSphere.radius + sphere.radius + 0.05);
  }

  function spawnCandidates(desc) {
    const cx = desc.islandCenter.x;
    const cz = desc.islandCenter.z;
    const islandR = desc.islandRadius;
    const beach = islandR * 0.4;
    // Prefer dry plateau, then upper beach; stay north of center so yaw0 looks over water.
    const plateau = islandR - beach;
    const radials = [
      Math.max(plateau, islandR * 0.55),
      Math.max(plateau * 0.9, islandR * 0.5),
      Math.max(islandR * 0.45, Math.min(islandR - beach * 0.55, islandR * 0.7)),
    ];
    const out = [];
    const seen = new Set();
    for (const radial of radials) {
      if (!(radial > 0) || radial >= islandR) continue;
      // Primary: due north (yaw0). Then NE/NW arcs if house blocks.
      for (const bearingDeg of [0, -18, 18, -36, 36, -54, 54, -72, 72]) {
        const rad = bearingDeg * Math.PI / 180;
        const east = cx + Math.sin(rad) * radial;
        const north = -cz + Math.cos(rad) * radial;
        const key = `${east.toFixed(4)}:${north.toFixed(4)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ east, north, radial, bearingDeg });
      }
    }
    return out;
  }

  function validateDryShoreSpawn({ lake, scene, east, north, playerRadius, crest }) {
    const localX = east;
    const localZ = -north;
    if (![east, north, localX, localZ, playerRadius, crest].every(Number.isFinite)) {
      throw new RangeError('EngineLakeScene: spawn coordinates must be finite');
    }
    const terrain = lake.terrainPatch.queryLocal(localX, localZ);
    if (!terrain || !Number.isFinite(terrain.height)) {
      throw new RangeError(
        `EngineLakeScene: spawn lacks terrain coverage at east=${east} north=${north}`
      );
    }
    const water = lake.queryWaterLocal(localX, localZ);
    if (!water || !Number.isFinite(water.depth) || !(water.depth === 0)) {
      throw new RangeError(
        `EngineLakeScene: spawn must be dry (depth=0) at east=${east} north=${north}`
      );
    }
    const clearance = terrain.height - (lake.water.baseLevel + crest);
    if (!(clearance > 0) || !Number.isFinite(clearance)) {
      throw new RangeError(
        `EngineLakeScene: spawn needs positive dry clearance above highest wave crest (${clearance})`
      );
    }
    if (overlapsScene(east, north, scene)) {
      throw new RangeError(
        `EngineLakeScene: spawn overlaps scene geometry at east=${east} north=${north}`
      );
    }
    return { east, north, localX, localZ, height: terrain.height, clearance };
  }

  function resolveShoreSpawn({ lake, scene, basin, playerRadius }) {
    const Basin = window.EngineWaterBasin;
    if (!Basin?.createDescriptor) {
      throw new Error('EngineLakeScene: EngineWaterBasin.createDescriptor required');
    }
    const desc = Basin.createDescriptor(basin || {});
    const crest = highestWaveCrest();
    const candidates = spawnCandidates(desc);
    const errors = [];
    for (const candidate of candidates) {
      try {
        return {
          ...validateDryShoreSpawn({
            lake,
            scene,
            east: candidate.east,
            north: candidate.north,
            playerRadius,
            crest,
          }),
          crest,
          descriptor: desc,
        };
      } catch (error) {
        errors.push(error?.message || String(error));
      }
    }
    throw new RangeError(
      'EngineLakeScene: no safe dry island spawn outside house toward shore '
      + `(islandRadius=${desc.islandRadius}); ${errors[0] || 'no candidates'}`
    );
  }

  function createLakeScene({ body, anchor, basin, maxSpheres = 32, playerIndex = 0, sceneSeed }) {
    const lake = window.EnginePlanetWaterBasin.createPlanetBasin({ body, anchor, basin });
    const patch = lake.terrainPatch;
    const scene = window.EngineScene.createDefaultScene({
      sceneMode: 'lake', spawnMode: 'surface', maxSpheres, playerIndex,
      bodyCenter: patch.body.center, bodyRadius: patch.body.radius,
      spawnLatDeg: patch.anchor.lat, spawnLonDeg: patch.anchor.lon,
      normalize3: window.EngineWorld.normalize3, terrainPatch: patch,
      playerGroundOffset: GROUND_CLEARANCE,
      sceneSeed,
    });
    const playerRadius = scene.playerSphere.radius;
    const spawn = resolveShoreSpawn({ lake, scene, basin, playerRadius });
    // Grounded placement via terrain query — not an ungrounded world teleport.
    scene.playerSphere.pos = scene.localSurfacePoint(spawn.east, playerRadius, spawn.north);
    // Water is an optical/simulation medium, never a rigid floor collider.
    return {
      ...scene,
      waterBodies: [lake.water],
      lake,
      initialView: Object.freeze({ yawDeg: 0, pitchDeg: -12, rollDeg: 0 }),
      lakeSpawn: Object.freeze({
        east: spawn.east,
        north: spawn.north,
        groundClearance: GROUND_CLEARANCE,
        waveCrest: spawn.crest,
        dryClearance: spawn.clearance,
      }),
    };
  }

  window.EngineLakeScene = {
    createLakeScene,
    highestWaveCrest,
    GROUND_CLEARANCE,
  };
})();
