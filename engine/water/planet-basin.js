(function () {
  function createPlanetBasin({ body, anchor = { lat: 23, lon: 0, height: 0 }, basin = {} }) {
    if (!body || (body.geodeticModel && body.geodeticModel !== 'sphere')) {
      throw new RangeError('EnginePlanetWaterBasin: spherical body required');
    }
    const world = window.EngineWorld;
    const runtime = window.EngineTerrainRuntimePatch;
    const basinApi = window.EngineWaterBasin;
    if (!world || !runtime?.createAuthored || !basinApi) {
      throw new Error('EnginePlanetWaterBasin: world, authored terrain runtime and basin APIs required');
    }
    const coordinates = { lat: anchor.lat, lon: world.normalizeLongitude(anchor.lon), height: anchor.height };
    const frame = world.geographicFrame(coordinates, body);
    // The planet anchor is global f64. Basin vertices always remain local meters.
    if (basin.frame != null) {
      throw new RangeError('EnginePlanetWaterBasin: basin.frame is local-only; use body/anchor for placement');
    }
    const shape = basinApi.createBasin(basin);
    const terrainPatch = runtime.createAuthored({
      body, anchor: coordinates, frame,
      grid: { halfExtent: shape.descriptor.halfExtent, spacing: shape.descriptor.spacing,
        cells: shape.grid.cells },
      mesh: shape.mesh,
    });
    const water = Object.freeze({
      mode: 'surface-waves',
      baseLevel: shape.waterLevel,
      depthAxis: 'local-up',
      transform: terrainPatch.transform,
      islandCenter: Object.freeze({ ...shape.islandCenter }),
      lakeRadius: shape.descriptor.lakeRadius,
      medium: Object.freeze({ ior: 1.333, absorptionPerMeter: Object.freeze([0.35, 0.07, 0.025]) }),
    });
    function queryWaterLocal(x, z) {
      const sample = terrainPatch.queryLocal(x, z);
      if (!sample) return null;
      return { depth: Math.max(0, water.baseLevel - sample.height),
        bottomHeight: sample.height, waterLevel: water.baseLevel };
    }
    function queryWaterWorld(point) {
      const local = terrainPatch.worldToLocal(point);
      return queryWaterLocal(local.x, local.z);
    }
    return { terrainPatch, water, queryWaterLocal, queryWaterWorld };
  }
  window.EnginePlanetWaterBasin = { createPlanetBasin };
})();
