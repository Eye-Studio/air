(function () {
  'use strict';
  const ROOT = '/assets/world/terrain/regions/earth-spawn';

  function requiredPoints({ spheres, sceneObjects, physicsInterest }) {
    const result = [];
    function corners(center, half, axes) {
      for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) {
        const point = {};
        for (const k of ['x', 'y', 'z']) {
          point[k] = center[k] + x * half.x * axes[0][k]
            + y * half.y * axes[1][k] + z * half.z * axes[2][k];
          if (!Number.isFinite(point[k])) throw new Error('non-finite terrain coverage point');
        }
        result.push(point);
      }
    }
    const axes = [{ x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 }];
    for (const index of physicsInterest?.sphereIndices || spheres.keys()) {
      const sphere = spheres[index];
      const r = sphere.radius;
      corners(sphere.pos, { x: r, y: r, z: r }, axes);
    }
    for (const index of physicsInterest?.objectIndices || sceneObjects.keys()) {
      const object = sceneObjects[index];
      if (object.type === 'box') corners(object.center, object.half, [object.axisX, object.axisY, object.axisZ]);
    }
    return result;
  }

  function requiredFootprints(args, reference) {
    const footprints = [];
    for (const index of args.physicsInterest?.sphereIndices || args.spheres.keys()) {
      const sphere = args.spheres[index];
      const local = reference.worldToLocal(sphere.pos);
      footprints.push({ minX: local.x - sphere.radius, maxX: local.x + sphere.radius,
        minZ: local.z - sphere.radius, maxZ: local.z + sphere.radius });
    }
    for (const index of args.physicsInterest?.objectIndices || args.sceneObjects.keys()) {
      const object = args.sceneObjects[index];
      if (object.type !== 'box') continue;
      const points = requiredPoints({ spheres: [], sceneObjects: [object] }).map(p => reference.worldToLocal(p));
      footprints.push({ minX: Math.min(...points.map(p => p.x)), maxX: Math.max(...points.map(p => p.x)),
        minZ: Math.min(...points.map(p => p.z)), maxZ: Math.max(...points.map(p => p.z)) });
    }
    return footprints;
  }

  function constrainMotion(apis, spheres, before, terrain, physicsInterest) {
    let blocked = 0;
    for (let i = 0; i < spheres.length; i++) {
      if (physicsInterest && !physicsInterest.sphereIndices.includes(i)) continue;
      const sphere = spheres[i];
      const result = apis.EngineTerrainLatticeResidency.constrainMotion(terrain, before[i], sphere.pos, sphere.radius);
      if (result.fraction >= 1) continue;
      Object.assign(sphere.pos, result.point);
      const up = terrain.frame.up;
      let vertical = sphere.vel.x * up.x + sphere.vel.y * up.y + sphere.vel.z * up.z;
      if (result.lifted) vertical = Math.max(0, vertical);
      for (const k of ['x', 'y', 'z']) sphere.vel[k] = up[k] * vertical;
      blocked++;
    }
    return blocked;
  }

  async function loadRegion(fetchPort, signal) {
    const response = await fetchPort(`${ROOT}/region.json`, { signal, cache: 'force-cache' });
    if (!response.ok) throw new Error(`terrain region HTTP ${response.status}`);
    const reader = response.body.getReader();
    const chunks = [];
    let bytes = 0;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > 65536 || chunks.length >= 1024) throw new Error('terrain region manifest budget exceeded');
        chunks.push(value);
      }
    } catch (error) {
      reader.cancel(error).catch(() => {});
      throw error;
    } finally {
      reader.releaseLock();
    }
    const data = new Uint8Array(bytes);
    let offset = 0;
    for (const chunk of chunks) { data.set(chunk, offset); offset += chunk.byteLength; }
    const manifest = JSON.parse(new TextDecoder().decode(data));
    if (manifest.version !== 1 || manifest.status !== 'complete'
      || manifest.format !== 'terrarium-png' || !manifest.tiles
      || manifest.region?.zoom !== 14) throw new Error('unsupported terrain region manifest');
    return manifest;
  }

  async function create({ apis, body, initialPatch, fetch: fetchPort, crypto, globalRelief }) {
    let tiles = null;
    let stream;
    if (globalRelief) {
      if (initialPatch.verticalDatum.input !== 'egm2008-orthometric') {
        throw new Error('global terrain requires an EGM2008 initial surface');
      }
      stream = apis.EngineTerrainRegionalStream.create({
        world: apis.EngineWorld, heightGrid: apis.EngineTerrainHeightGrid,
        runtime: apis.EngineTerrainRuntimePatch, body, initialPatch,
        halfExtent: initialPatch.grid.halfExtent, spacing: initialPatch.grid.spacing,
        verticalDatum: apis.EngineTerrainHeightGrid.EGM2008_VERTICAL_DATUM,
        cellAddressing: 'cube-sphere', terrainCell: apis.EngineTerrainCell,
        sampleHeight: (lat, lon) => globalRelief.sampleHeight(lat, lon),
      });
    } else {
      const abort = new AbortController();
      const timer = setTimeout(() => abort.abort(new Error('terrain region timeout')), 20000);
      let manifest;
      try { manifest = await loadRegion(fetchPort, abort.signal); }
      finally { clearTimeout(timer); }
      const port = apis.EngineTerrainBrowserTilePort.create({
        rootUrl: ROOT, fetch: fetchPort, crypto,
        decode: apis.EngineTerrainNumericPng.decode,
        expectedSha: ({ z, x, y }) => manifest.tiles[`${z}/${x}/${y}.png`]?.sha256,
      });
      tiles = apis.EngineTerrainTileResidency.create({ loadTile: port.loadTile, maxBytes: 4 * 1024 * 1024, concurrency: 2 });
      const sampler = apis.EngineTerrariumSampler.create({ getTile: tiles.get, zoom: manifest.region.zoom });
      stream = apis.EngineTerrainLatticeResidency.create({
        initialPatch, collection: apis.EngineTerrainPatchCollection,
        async makePatch({ offsetEast, offsetSouth, signal }) {
          const heightGrid = apis.EngineTerrainHeightGrid;
          const factory = await heightGrid.createGeographicPatchAsync({
            world: apis.EngineWorld, body,
            lat: initialPatch.anchor.lat, lon: initialPatch.anchor.lon,
            halfExtent: initialPatch.grid.halfExtent, spacing: initialPatch.grid.spacing,
            lattice: { frame: initialPatch.frame, anchorHeight: initialPatch.anchor.height,
              offsetEast, offsetSouth },
            sampleHeight: (lat, lon, sampleSignal) => sampler.sample({ lat, lon, signal: sampleSignal }),
            signal,
          });
          const encoded = heightGrid.encodeMeshBinary(factory.mesh);
          const descriptor = apis.EngineTerrainRegionalStream.buildManifest(factory, encoded, body, heightGrid);
          return apis.EngineTerrainRuntimePatch.load(descriptor, encoded.buffer, { heightGrid });
        },
      });
    }
    let published = 0;
    let rejectedToken = null;
    let error = null;
    let requestFailure = null;
    let retryToken = null;
    let retryAttempts = 0;
    let retryWait = 0;
    let deferredRebase = false;
    let boundaryWaits = 0;

    function publish({ physicsArgs, requiredPoints, renderOrigin, adapter, onPublish }) {
      const candidate = stream.peekReady();
      if (!candidate || candidate.token === rejectedToken) return false;
      if (candidate.token !== retryToken) {
        retryToken = candidate.token;
        retryAttempts = 0;
        retryWait = 0;
      }
      if (retryWait > 0) { retryWait--; return false; }
      const anchor = adapter.getAnchor?.();
      const player = physicsArgs.player || physicsArgs.spheres?.[physicsArgs.playerIndex];
      deferredRebase = !!(anchor && player && Number.isFinite(adapter.rebaseLimit)
        && Math.hypot(player.pos.x - anchor.x, player.pos.y - anchor.y,
          player.pos.z - anchor.z) > adapter.rebaseLimit);
      // Let the ordinary step rebase first; do not publish into an obsolete world.
      if (deferredRebase) return false;
      // Async coverage is only a snapshot. Recheck the live actors at the safepoint.
      let transaction;
      let committed = false;
      let validated = false;
      const previousPatch = physicsArgs.terrainPatch;
      try {
        for (const point of requiredPoints) {
          if (!candidate.patch.queryWorld(point)) throw new Error('live actor outside next terrain patch');
        }
        apis.EngineTerrainGpuPacket.packCollection(candidate.patch.patches || [candidate.patch], renderOrigin);
        validated = true;
        transaction = adapter.prepareTerrainPatch({ ...physicsArgs, terrainPatch: candidate.patch });
        transaction.commit();
        committed = true;
        onPublish(candidate.patch);
        stream.consumeReady(candidate.token);
      } catch (failure) {
        if (committed) {
          transaction.rollback();
          onPublish(previousPatch);
        }
        if (!validated) {
          rejectedToken = candidate.token;
        } else {
          // Synchronous failed transactions release resources before retry.
          // Back off to at most one attempt per 240 render calls, without
          // permanently blacklisting a temporarily unavailable physics world.
          retryWait = Math.min(240, 30 * 2 ** Math.min(3, retryAttempts));
          retryAttempts++;
        }
        error = String(failure?.message || failure);
        return false;
      } finally {
        transaction?.dispose();
      }
      published++;
      error = null;
      return true;
    }

    return {
      request(args) {
        const result = stream.request(globalRelief ? args : { ...args,
          requiredFootprints: args.occupants ? requiredFootprints(args.occupants, initialPatch) : args.requiredFootprints });
        requestFailure = result.status === 'failed' ? String(result.error?.message || result.error) : null;
        return result;
      },
      publish,
      retryFailed() { error = null; requestFailure = null; rejectedToken = null; stream.retryFailed(); },
      captureMotion(spheres) { return spheres.map(sphere => ({ ...sphere.pos })); },
      constrainMotion(spheres, before, terrain, physicsInterest) {
        const blocked = constrainMotion(apis, spheres, before, terrain, physicsInterest);
        boundaryWaits += blocked;
        return blocked;
      },
      stats: () => ({ ...stream.stats(), tiles: tiles?.stats() || null,
        source: globalRelief ? 'global-egm2008' : 'regional-terrarium',
        ...(globalRelief ? { residentCount: 1, desiredCount: 1 } : {}),
        published, error: error || requestFailure || stream.stats().error,
        retryAttempts, deferredRebase, boundaryWaits }),
      dispose() { stream.dispose(); tiles?.dispose(); },
    };
  }

  const api = { create, requiredPoints, requiredFootprints, constrainMotion };
  if (typeof window !== 'undefined') window.EngineBrowserTerrainStream = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
