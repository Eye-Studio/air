(function () {
  'use strict';

  /**
   * Shared world terrain regional stream controller.
   * Pure CPU: no DOM, Jolt, RHI, or network. Hosts own atomic publication.
   *
   * Async completion never mutates the active patch; only consumeReady() after a
   * successful peek promotes a validated candidate. Binding/game activation remain
   * outside this module.
   */

  const F32_MAX = 3.4028234663852886e+38;
  const INNER_RADIUS_FRACTION = 0.5;

  function fail(message) {
    const err = new Error(`EngineTerrainRegionalStream: ${message}`);
    err.name = 'TerrainRegionalStreamError';
    return err;
  }

  function finiteNumber(value, label) {
    const n = +value;
    if (!Number.isFinite(n)) throw fail(`${label} must be finite`);
    return n;
  }

  function vec3(value, label) {
    if (!value || typeof value !== 'object') throw fail(`${label} required`);
    return {
      x: finiteNumber(value.x, `${label}.x`),
      y: finiteNumber(value.y, `${label}.y`),
      z: finiteNumber(value.z, `${label}.z`),
    };
  }

  function copyVec3(v) {
    return { x: v.x, y: v.y, z: v.z };
  }

  function isF32Safe(n) {
    if (!Number.isFinite(n) || Math.abs(n) > F32_MAX) return false;
    const f = Math.fround(n);
    return Number.isFinite(f);
  }

  function assertF32SafeMesh(positions, label) {
    for (let i = 0; i < positions.length; i++) {
      if (!isF32Safe(positions[i])) {
        throw fail(`${label} coordinate not f32-safe at ${i}`);
      }
    }
  }

  function requireApis(opts) {
    if (!opts || typeof opts !== 'object') throw fail('create options required');
    const world = opts.world;
    if (!world || typeof world.worldToGeodetic !== 'function'
      || typeof world.geographicFrame !== 'function'
      || typeof world.normalizeLongitude !== 'function') {
      throw fail('EngineWorld geographic API required');
    }
    const heightGrid = opts.heightGrid;
    if (!heightGrid || typeof heightGrid.createGeographicPatchAsync !== 'function'
      || typeof heightGrid.encodeMeshBinary !== 'function'
      || !heightGrid.VERTICAL_DATUM) {
      throw fail('heightGrid async mesh + encodeMeshBinary + VERTICAL_DATUM required');
    }
    const runtime = opts.runtime;
    if (!runtime || typeof runtime.load !== 'function'
      || !Number.isInteger(runtime.MAX_CELLS)
      || !Number.isInteger(runtime.MAX_VERTICES)
      || !Number.isFinite(runtime.MAX_LOCAL_METERS)) {
      throw fail('runtime.load and MAX_* budgets required');
    }
    if (typeof opts.sampleHeight !== 'function') throw fail('sampleHeight callback required');
    if (!opts.body || !Number.isFinite(+opts.body.radius) || !(+opts.body.radius > 0)) {
      throw fail('body with positive radius required');
    }
    return { world, heightGrid, runtime, sampleHeight: opts.sampleHeight, body: opts.body };
  }

  function validatePatchBudget(heightGrid, runtime, halfExtent, spacing) {
    const cellsInfo = heightGrid.integerCells
      ? heightGrid.integerCells(halfExtent, spacing)
      : null;
    let cells;
    if (cellsInfo && Number.isInteger(cellsInfo.cells)) {
      cells = cellsInfo.cells;
    } else {
      const raw = (2 * halfExtent) / spacing;
      cells = Math.round(raw);
      if (Math.abs(raw - cells) > 1e-9 || cells < 1) {
        throw fail('halfExtent/spacing must yield an integer cell count');
      }
    }
    if (cells > runtime.MAX_CELLS) throw fail(`cells ${cells} exceed runtime.MAX_CELLS`);
    const count = cells + 1;
    const vertices = count * count;
    if (vertices > runtime.MAX_VERTICES) throw fail('vertex count exceeds runtime.MAX_VERTICES');
    if (!(halfExtent > 0) || halfExtent > runtime.MAX_LOCAL_METERS) {
      throw fail('halfExtent exceeds runtime.MAX_LOCAL_METERS');
    }
    // Mesh, render packet, and collider all consume the same local-meter grid; require
    // count/extent pairs that remain f32-representable for those three consumers.
    if (!isF32Safe(halfExtent) || !isF32Safe(spacing) || !isF32Safe(count)) {
      throw fail('grid metrics not mesh/render/collider f32-safe');
    }
    return { cells, count, vertices };
  }

  function makeKey(geo, halfExtent) {
    const mLat = 111320;
    const latRad = geo.lat * Math.PI / 180;
    const mLon = Math.max(1e-3, mLat * Math.cos(latRad));
    const cell = halfExtent * INNER_RADIUS_FRACTION;
    const i = Math.round((geo.lat * mLat) / cell);
    const j = Math.round((geo.lon * mLon) / cell);
    return `${i}:${j}`;
  }

  function innerRadius(patch) {
    const grid = patch && patch.grid;
    if (!grid) return 0;
    const extent = Math.min(-grid.minX, -grid.minZ, grid.maxX, grid.maxZ);
    return Number.isFinite(extent) && extent > 0 ? extent * INNER_RADIUS_FRACTION : 0;
  }

  function covers(patch, points) {
    return points.every((point) => {
      // An ENU footprint also projects onto the antipode: reject the far hemisphere.
      if (patch.body && patch.frame && patch.frame.up) {
        const c = patch.body.center;
        const u = patch.frame.up;
        if ((point.x - c.x) * u.x + (point.y - c.y) * u.y
          + (point.z - c.z) * u.z <= 0) return false;
      }
      return patch.queryWorld(point) != null;
    });
  }

  function validateSignal(signal) {
    if (signal != null && (typeof signal.aborted !== 'boolean'
      || typeof signal.addEventListener !== 'function'
      || typeof signal.removeEventListener !== 'function')) {
      throw fail('signal must be an AbortSignal');
    }
  }

  function buildManifest(factory, encoded, body, heightGrid) {
    const datum = factory.verticalDatum || factory.descriptor.verticalDatum || heightGrid.VERTICAL_DATUM;
    if (!datum || !['terrarium-orthometric-mixed', 'egm2008-orthometric'].includes(datum.input)
      || datum.application !== 'authored-sphere-radial-offset') {
      throw fail('unsupported source vertical datum');
    }
    const globalDatum = datum.input === 'egm2008-orthometric';
    return {
      version: 1,
      name: `regional-${factory.descriptor.lat.toFixed(6)}-${factory.descriptor.lon.toFixed(6)}`,
      algorithm: datum.algorithm,
      verticalDatum: {
        input: datum.input,
        inputNote: datum.inputNote,
        application: datum.application,
        applicationNote: datum.applicationNote,
        algorithm: datum.algorithm,
      },
      projection: globalDatum ? {
        name: 'geographic-source',
        note: 'Geographic EGM2008 source includes poles; local mesh uses east/up/south',
      } : {
        name: 'web-mercator-source',
        mercatorMaxLat: heightGrid.MERCATOR_MAX_LAT,
        note: 'Source tiles are Web Mercator; poles are not silently extrapolated',
      },
      axes: factory.frame.axes,
      frame: {
        origin: copyVec3(factory.frame.origin),
        east: copyVec3(factory.frame.east),
        north: copyVec3(factory.frame.north),
        up: copyVec3(factory.frame.up),
      },
      body: {
        center: copyVec3(body.center || factory.descriptor.body.center),
        radius: +body.radius,
        geodeticModel: body.geodeticModel || 'sphere',
      },
      // DEM-sampled anchor height from the shared mesher — never forced to 0.
      anchor: {
        lat: factory.descriptor.lat,
        lon: factory.descriptor.lon,
        height: factory.descriptor.anchorHeight,
      },
      bounds: {
        min: copyVec3(factory.mesh.bounds.min),
        max: copyVec3(factory.mesh.bounds.max),
      },
      grid: {
        halfExtent: factory.descriptor.halfExtent,
        spacing: factory.descriptor.spacing,
        cells: factory.descriptor.cells,
        count: factory.grid.count,
      },
      mesh: {
        endian: 'little',
        vertexCount: factory.mesh.vertexCount,
        triangleCount: factory.mesh.triangleCount,
        positions: encoded.layout.positions,
        normals: encoded.layout.normals,
        indices: encoded.layout.indices,
        note: 'positions float64 xyz (east,up,south); normals float32; indices uint32',
      },
      source: {
        format: globalDatum ? 'egm2008-stream-controller' : 'terrarium-stream-controller',
        note: 'Runtime regional stream; host supplies sampleHeight (no network in this module)',
      },
      limits: {
        maxLocalMeters: heightGrid.MAX_LOCAL_METERS,
        maxCells: heightGrid.MAX_CELLS,
      },
    };
  }

  function assertCoverage(runtimePatch, requiredPoints) {
    if (requiredPoints == null) return;
    if (!Array.isArray(requiredPoints)) throw fail('requiredPoints must be an array');
    for (let i = 0; i < requiredPoints.length; i++) {
      const p = vec3(requiredPoints[i], `requiredPoints[${i}]`);
      if (!covers(runtimePatch, [p])) {
        const err = fail(`requiredPoints[${i}] outside candidate footprint`);
        err.code = 'coverage';
        throw err;
      }
    }
  }

  function create(opts) {
    const { world, heightGrid, runtime, sampleHeight, body } = requireApis(opts);
    const halfExtent = finiteNumber(opts.halfExtent != null ? opts.halfExtent : 512, 'halfExtent');
    const spacing = finiteNumber(opts.spacing != null ? opts.spacing : 8, 'spacing');
    validatePatchBudget(heightGrid, runtime, halfExtent, spacing);
    const rawDatum = opts.verticalDatum || heightGrid.VERTICAL_DATUM;
    if (!rawDatum || !['terrarium-orthometric-mixed', 'egm2008-orthometric'].includes(rawDatum.input)
      || rawDatum.application !== 'authored-sphere-radial-offset') {
      throw fail('unsupported source vertical datum');
    }
    const verticalDatum = Object.freeze({ ...rawDatum });
    const cellAddressing = opts.cellAddressing || 'regional';
    if (cellAddressing !== 'regional' && cellAddressing !== 'cube-sphere') {
      throw fail('unknown cellAddressing');
    }
    const terrainCell = opts.terrainCell;
    if (cellAddressing === 'cube-sphere' && (!terrainCell || typeof terrainCell.at !== 'function')) {
      throw fail('cube-sphere addressing requires terrainCell.at');
    }
    function address(geo) {
      if (cellAddressing === 'regional') {
        return { key: makeKey(geo, halfExtent), anchor: geo };
      }
      return terrainCell.at(geo.lat, geo.lon, {
        radius: +body.radius, cellMeters: halfExtent * 0.25,
      });
    }

    let disposed = false;
    let generation = 0;
    let active = null;
    let loading = null;
    let pending = null;
    let ready = null;
    let peekedToken = null;
    let failedKey = null;
    let failedError = null;

    if (opts.initialPatch) {
      const patch = opts.initialPatch;
      if (typeof patch.queryWorld !== 'function' || typeof patch.worldToLocal !== 'function') {
        throw fail('initialPatch must be a runtime patch with queryWorld/worldToLocal');
      }
      const focus = patch.frame && patch.frame.origin
        ? copyVec3(patch.frame.origin)
        : (opts.initialFocus ? vec3(opts.initialFocus, 'initialFocus') : null);
      if (!focus) throw fail('initialPatch requires frame.origin or initialFocus');
      const geo = world.worldToGeodetic(focus, body);
      active = {
        patch,
        focus,
        key: address(geo).key,
      };
    }

    function stats() {
      return {
        disposed,
        generation,
        halfExtent,
        spacing,
        cellAddressing,
        innerRadius: active ? innerRadius(active.patch) : halfExtent * INNER_RADIUS_FRACTION,
        activeKey: active ? active.key : null,
        loadingKey: loading ? loading.key : null,
        pendingKey: pending ? pending.key : null,
        readyKey: ready ? ready.key : null,
        failedKey,
        unsettledJobs: loading ? 1 : 0,
        hasReady: !!ready,
        peekedToken: peekedToken,
      };
    }

    function clearFailedIfFocusMoved(key) {
      if (failedKey != null && key !== failedKey) {
        failedKey = null;
        failedError = null;
      }
    }

    function abortLoading(reason) {
      if (!loading) return;
      const job = loading;
      try {
        job.controller.abort(reason || fail('superseded'));
      } catch (_e) { /* ignore */ }
    }

    function linkSignals(external, controller) {
      if (external == null) return () => {};
      const onAbort = () => {
        try {
          controller.abort(external.reason || fail('aborted'));
        } catch (_e) { /* ignore */ }
      };
      const unlink = () => {
        try { external.removeEventListener('abort', onAbort); } catch (_e) { /* best effort */ }
      };
      try {
        if (external.aborted) onAbort();
        else external.addEventListener('abort', onAbort, { once: true });
      } catch (error) {
        unlink();
        throw error;
      }
      return unlink;
    }

    function publishReady(job, candidate) {
      if (disposed || job.generation !== generation || loading !== job
        || job.controller.signal.aborted || job.superseded) return;
      ready = candidate;
      // A newer ready invalidates a prior peek of a different candidate.
      if (peekedToken != null && peekedToken !== candidate.token) peekedToken = null;
    }

    function failJob(job, error) {
      if (disposed || job.generation !== generation || job.superseded) return;
      if (!job.controller.signal.aborted) {
        failedKey = job.key;
        failedError = error;
      }
    }

    async function runJob(job) {
      const unlink = job.unlink;
      try {
        if (job.controller.signal.aborted) throw job.controller.signal.reason || fail('aborted');
        const factory = await heightGrid.createGeographicPatchAsync({
          lat: job.geo.lat,
          lon: job.geo.lon,
          halfExtent,
          spacing,
          body,
          world,
          sampleHeight,
          verticalDatum,
          signal: job.controller.signal,
        });
        if (job.generation !== generation || disposed || job.controller.signal.aborted
          || job.superseded) return;

        const he = factory.descriptor.halfExtent;
        const sp = factory.descriptor.spacing;
        const cells = factory.descriptor.cells;
        const count = factory.grid.count;
        if (cells > runtime.MAX_CELLS || count * count > runtime.MAX_VERTICES) {
          throw fail('generated patch exceeds runtime MAX budget');
        }
        if (he > runtime.MAX_LOCAL_METERS) throw fail('generated halfExtent exceeds MAX_LOCAL_METERS');

        // Shared local mesh is the sole geometry for mesh / render packet / collider.
        assertF32SafeMesh(factory.mesh.positions, 'mesh');
        assertF32SafeMesh(
          [he, sp, -he, factory.mesh.bounds.min.y, factory.mesh.bounds.max.y],
          'render'
        );
        assertF32SafeMesh(factory.mesh.positions, 'collider');

        const encoded = heightGrid.encodeMeshBinary(factory.mesh);
        const manifest = buildManifest(factory, encoded, body, heightGrid);
        if (manifest.verticalDatum.input !== verticalDatum.input
          || manifest.verticalDatum.application !== verticalDatum.application
          || manifest.verticalDatum.algorithm !== verticalDatum.algorithm) {
          throw fail('generated patch disagrees with declared source vertical datum');
        }
        if (!(Number.isFinite(manifest.anchor.height))) {
          throw fail('DEM anchor height missing');
        }

        const runtimePatch = runtime.load(manifest, encoded.buffer, { heightGrid });
        assertCoverage(runtimePatch, job.requiredPoints);

        const token = `g${job.generation}:${job.key}:${Date.now()}:${Math.random().toString(16).slice(2)}`;
        publishReady(job, {
          token,
          key: job.key,
          focus: copyVec3(job.focus),
          geo: { lat: job.geo.lat, lon: job.geo.lon, height: factory.descriptor.anchorHeight },
          patch: runtimePatch,
          manifest,
          generation: job.generation,
        });
      } catch (error) {
        failJob(job, error);
      } finally {
        unlink();
        if (loading === job) loading = null;
        if (!disposed && pending) {
          const next = pending;
          pending = null;
          startJob(next);
        }
      }
    }

    function startJob(job) {
      loading = job;
      job.promise = Promise.resolve().then(() => runJob(job));
    }

    function discardPending() {
      if (!pending) return;
      pending.controller.abort(fail('superseded'));
      pending.unlink();
      pending = null;
    }

    function invalidateWork() {
      ready = null;
      peekedToken = null;
      discardPending();
      if (loading) {
        loading.superseded = true;
        abortLoading(fail('superseded'));
      }
    }

    function request(args) {
      if (disposed) throw fail('disposed');
      if (!args || typeof args !== 'object') throw fail('request options required');
      const focus = vec3(args.focus, 'focus');
      if (args.requiredPoints != null && !Array.isArray(args.requiredPoints)) {
        throw fail('requiredPoints must be an array when provided');
      }
      const requiredPoints = Array.from(args.requiredPoints || [],
        (point, i) => vec3(point, `requiredPoints[${i}]`));
      requiredPoints.unshift(focus);
      validateSignal(args.signal);

      const geo = world.worldToGeodetic(focus, body);
      const cell = address(geo);
      const key = cell.key;
      // Register before mutating state, so malformed host signals cannot cancel work.
      const controller = new AbortController();
      const unlink = linkSignals(args.signal, controller);
      if (controller.signal.aborted) {
        unlink();
        return { status: 'aborted', key };
      }
      clearFailedIfFocusMoved(key);

      const local = active ? active.patch.worldToLocal(focus) : null;
      if (active && innerRadius(active.patch) > 0
        && Math.hypot(local.x, local.z) <= innerRadius(active.patch)
        && covers(active.patch, requiredPoints)) {
        unlink();
        invalidateWork();
        return { status: 'noop', reason: 'within-inner-radius', key: active.key };
      }

      if (ready && ready.key === key && covers(ready.patch, requiredPoints)) {
        unlink();
        return { status: 'ready', key, token: ready.token };
      }

      if (pending && pending.key === key && !pending.controller.signal.aborted) {
        unlink();
        pending.requiredPoints = requiredPoints;
        return { status: 'loading', key, generation: pending.generation };
      }
      if (loading && loading.key === key && !loading.superseded
        && !loading.controller.signal.aborted) {
        unlink();
        loading.requiredPoints = requiredPoints;
        return { status: 'loading', key, generation: loading.generation };
      }

      if (failedKey != null && key === failedKey) {
        unlink();
        invalidateWork();
        return {
          status: 'failed',
          key,
          error: failedError,
          reason: 'failed-request-key',
        };
      }

      invalidateWork();

      generation += 1;
      const job = {
        key,
        focus: copyVec3(focus),
        geo: { lat: cell.anchor.lat, lon: cell.anchor.lon, height: geo.height },
        generation,
        controller,
        unlink,
        requiredPoints,
        superseded: false,
      };
      // Abort is advisory: retain the actual builder until its promise settles.
      if (loading) pending = job;
      else startJob(job);
      return { status: 'loading', key, generation };
    }

    function peekReady() {
      if (disposed || !ready) return null;
      peekedToken = ready.token;
      return {
        token: ready.token,
        key: ready.key,
        focus: copyVec3(ready.focus),
        geo: { ...ready.geo },
        patch: ready.patch,
        manifest: ready.manifest,
        generation: ready.generation,
      };
    }

    function consumeReady(token) {
      if (disposed) throw fail('disposed');
      if (!ready) return null;
      const expected = token != null ? token : peekedToken;
      if (expected == null || expected !== ready.token) {
        throw fail('consumeReady requires matching peeked token');
      }
      const candidate = ready;
      ready = null;
      peekedToken = null;
      active = {
        patch: candidate.patch,
        focus: copyVec3(candidate.focus),
        key: candidate.key,
      };
      return {
        token: candidate.token,
        key: candidate.key,
        focus: copyVec3(candidate.focus),
        patch: candidate.patch,
        manifest: candidate.manifest,
      };
    }

    function dispose() {
      if (disposed) return;
      disposed = true;
      if (loading) {
        loading.superseded = true;
        abortLoading(fail('disposed'));
      }
      discardPending();
      ready = null;
      peekedToken = null;
      active = null;
      failedKey = null;
      failedError = null;
      generation += 1;
    }

    return {
      request,
      peekReady,
      consumeReady,
      retryFailed() { failedKey = null; failedError = null; },
      dispose,
      stats,
    };
  }

  const api = {
    create,
    buildManifest,
    INNER_RADIUS_FRACTION,
  };

  if (typeof window !== 'undefined') window.EngineTerrainRegionalStream = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
