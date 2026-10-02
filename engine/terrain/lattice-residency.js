(function () {
  'use strict';

  // Exact vertical sphere clearance against nearby finite heightfield triangles.
  // Center-plane height + radius is wrong on slopes; extending every plane
  // infinitely would instead lift actors above unrelated neighboring faces.
  function sphereSupportHeight(terrain, x, z, radius) {
    if (![x, z, radius].every(Number.isFinite) || radius < 0) throw new Error('finite sphere support query required');
    const entries = terrain.entries || [{ patch: terrain, offsetEast: 0, offsetSouth: 0 }];
    let height = -Infinity;
    let visited = 0;
    for (const entry of entries) {
      const { mesh, grid } = entry.patch;
      const cx = x - entry.offsetEast, cz = z - entry.offsetSouth;
      if (cx + radius < grid.minX || cx - radius > grid.maxX
        || cz + radius < grid.minZ || cz - radius > grid.maxZ) continue;
      const i0 = Math.min(grid.cells - 1, Math.max(0, Math.floor((cx - radius - grid.minX) / grid.spacing)));
      const i1 = Math.min(grid.cells - 1, Math.floor((cx + radius - grid.minX) / grid.spacing));
      const j0 = Math.min(grid.cells - 1, Math.max(0, Math.floor((cz - radius - grid.minZ) / grid.spacing)));
      const j1 = Math.min(grid.cells - 1, Math.floor((cz + radius - grid.minZ) / grid.spacing));
      visited += (i1 - i0 + 1) * (j1 - j0 + 1) * 2;
      if (visited > 32768) throw new Error('terrain sphere support budget exceeded');
      const p = mesh.positions;
      function vertex(index) { return [p[index * 3], p[index * 3 + 1], p[index * 3 + 2]]; }
      function edge(a, b) {
        const dx = b[0] - a[0], dz = b[2] - a[2], dy = b[1] - a[1];
        const length2 = dx * dx + dz * dz;
        const t0 = ((cx - a[0]) * dx + (cz - a[2]) * dz) / length2;
        const ex = a[0] + t0 * dx - cx, ez = a[2] + t0 * dz - cz;
        const available = radius * radius - ex * ex - ez * ez;
        if (available < 0) return;
        const span = Math.sqrt(available / length2);
        const lo = Math.max(0, t0 - span), hi = Math.min(1, t0 + span);
        if (lo > hi) return;
        const optimum = t0 + dy * Math.sqrt(available / (length2 * (length2 + dy * dy)));
        const t = Math.max(lo, Math.min(hi, optimum));
        const qx = a[0] + t * dx - cx, qz = a[2] + t * dz - cz;
        height = Math.max(height, a[1] + t * dy + Math.sqrt(Math.max(0, radius * radius - qx * qx - qz * qz)));
      }
      function triangle(a, b, c) {
        const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
        const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        const length = Math.hypot(nx, ny, nz);
        const tx = cx - radius * nx / length, tz = cz - radius * nz / length;
        const det = ux * vz - uz * vx;
        const u = ((tx - a[0]) * vz - (tz - a[2]) * vx) / det;
        const v = (ux * (tz - a[2]) - uz * (tx - a[0])) / det;
        if (u >= 0 && v >= 0 && u + v <= 1) {
          const plane = a[1] - (nx * (cx - a[0]) + nz * (cz - a[2])) / ny;
          height = Math.max(height, plane + radius * length / ny);
        }
        edge(a, b); edge(b, c); edge(c, a);
      }
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const n = j * grid.count + i;
        const a = vertex(n), b = vertex(n + 1), c = vertex(n + grid.count), d = vertex(n + grid.count + 1);
        triangle(a, c, b); triangle(b, c, d);
      }
    }
    return height;
  }

  function constrainMotion(terrain, from, to, radius) {
    if (!Number.isFinite(radius) || radius < 0) throw new Error('finite terrain motion radius required');
    const a = terrain.worldToLocal(from), b = terrain.worldToLocal(to);
    if (![a.x, a.z, b.x, b.y, b.z].every(Number.isFinite)) throw new Error('finite terrain motion required');
    const entries = terrain.entries || [{ patch: terrain, offsetEast: 0, offsetSouth: 0 }];
    for (const entry of entries) {
      const g = entry.patch.grid;
      if (Math.min(a.x, b.x) - radius >= g.minX + entry.offsetEast
        && Math.max(a.x, b.x) + radius <= g.maxX + entry.offsetEast
        && Math.min(a.z, b.z) - radius >= g.minZ + entry.offsetSouth
        && Math.max(a.z, b.z) + radius <= g.maxZ + entry.offsetSouth) {
        return { fraction: 1, point: to };
      }
    }
    let fraction = 1;
    const halfExtent = entries[0].patch.grid.halfExtent;
    const divisions = Math.max(1, Math.ceil(2 * radius / halfExtent));
    if (divisions > 32) throw new Error('terrain swept footprint budget exceeded');
    const offsets = Array.from({ length: divisions + 1 }, (_, i) => -radius + 2 * radius * i / divisions);
    // Probe spacing is smaller than an unloaded lattice cell, so large
    // footprints cannot bridge a missing interior chunk using only their corners.
    const probes = [[0, 0]];
    for (const x of offsets) for (const z of offsets) probes.push([x, z]);
    for (const [ox, oz] of probes) {
      const intervals = [];
      for (const entry of entries) {
        const grid = entry.patch.grid;
        let lo = 0, hi = 1;
        for (const [start, delta, min, max] of [
          [a.x + ox, b.x - a.x, grid.minX + entry.offsetEast, grid.maxX + entry.offsetEast],
          [a.z + oz, b.z - a.z, grid.minZ + entry.offsetSouth, grid.maxZ + entry.offsetSouth],
        ]) {
          if (delta === 0) { if (start < min || start > max) { hi = -1; break; } }
          else {
            const t0 = (min - start) / delta, t1 = (max - start) / delta;
            lo = Math.max(lo, Math.min(t0, t1));
            hi = Math.min(hi, Math.max(t0, t1));
          }
        }
        if (hi >= lo) intervals.push([lo, hi]);
      }
      intervals.sort((x, y) => x[0] - y[0]);
      let end = 0;
      for (const [lo, hi] of intervals) {
        if (lo > end + 1e-12) break;
        end = Math.max(end, hi);
      }
      fraction = Math.min(fraction, end);
    }
    if (fraction >= 1) return { fraction: 1, point: to };
    // Stop on the resident side and recheck support there: the distant physics
    // endpoint may have descended below this terrain's higher elevation.
    const distance = Math.hypot(b.x - a.x, b.z - a.z);
    fraction = Math.max(0, fraction - 0.001 / Math.max(0.001, distance));
    const x = a.x + (b.x - a.x) * fraction, z = a.z + (b.z - a.z) * fraction;
    const support = sphereSupportHeight(terrain, x, z, radius);
    const y = Math.max(b.y, support + 0.001);
    return { fraction, lifted: y > b.y, point: terrain.localToWorld({ x, y, z }) };
  }

  // Hosts publish a ready collection at their physics/render safepoint.
  // Only one mesher may remain unsettled, even when cancellation is advisory.
  function create({ initialPatch, collection, makePatch, maxPatches = 16 }) {
    if (!initialPatch?.grid || typeof makePatch !== 'function'
      || typeof collection?.create !== 'function'
      || !Number.isInteger(maxPatches) || maxPatches < 9 || maxPatches > 16) {
      throw new Error('invalid lattice residency configuration');
    }
    const halfExtent = initialPatch.grid.halfExtent;
    if (!Number.isFinite(halfExtent) || halfExtent <= 0 || halfExtent > 4096
      || !Number.isFinite(initialPatch.grid.spacing) || initialPatch.grid.spacing <= 0
      || typeof initialPatch.worldToLocal !== 'function' || typeof initialPatch.queryLocal !== 'function'
      || !initialPatch.frame) throw new Error('valid initial runtime lattice patch required');
    const stride = 2 * halfExtent;
    const frame = initialPatch.frame;
    let active = new Map([['0,0', { patch: initialPatch, offsetEast: 0, offsetSouth: 0 }]]);
    const available = new Map(active);
    let desired = new Map();
    let required = [];
    let requiredKeys = new Set(['0,0']);
    let ready = null;
    let loading = null;
    let disposed = false;
    let generation = 0;
    let published = 0;
    const failures = new Map();
    let error = null;
    let requestError = null;

    function point(value) {
      if (!value || !['x', 'y', 'z'].every(k => Number.isFinite(value[k]))) {
        throw new Error('finite residency point required');
      }
      return { x: value.x, y: value.y, z: value.z };
    }
    function add(target, i, j) {
      if (Math.max(Math.abs(i * stride), Math.abs(j * stride)) + halfExtent > 4096) {
        throw new Error('terrain focus exceeds regional lattice coverage');
      }
      target.set(`${i},${j}`, { offsetEast: i * stride, offsetSouth: j * stride });
    }
    function chunkOf(p) {
      const v = initialPatch.worldToLocal(p);
      return [Math.floor((v.x + halfExtent) / stride), Math.floor((v.z + halfExtent) / stride)];
    }
    function occupiedKeys(points) {
      const keys = new Map();
      for (const p of points) {
        const [i, j] = chunkOf(p);
        add(keys, i, j);
      }
      return keys;
    }
    function candidate() {
      const entries = new Map();
      // Keep every currently occupied member, including distant props/house.
      for (const [key, entry] of available) {
        if (desired.has(key)) entries.set(key, entry);
      }
      if (!entries.size || entries.size > maxPatches) throw new Error('terrain membership budget exceeded');
      if ([...requiredKeys].some(key => !entries.has(key))) return null;
      if (entries.size === active.size && [...entries.keys()].every(key => active.has(key))) return null;
      for (const p of required) {
        const local = initialPatch.worldToLocal(p);
        if (![...entries.values()].some(entry => entry.patch.queryLocal(
          local.x - entry.offsetEast, local.z - entry.offsetSouth))) return null;
      }
      const patch = collection.create({ entries: [...entries.values()], referenceFrame: frame });
      // Unloaded requested members are allowed, but existing actors must stay covered.
      if (!required.every(p => patch.queryWorld(p))) return null;
      return { token: ++generation, patch, entries };
    }
    function pump() {
      if (disposed || loading || ready || requestError) return;
      const missing = [...desired.keys()].find(key => !available.has(key) && !failures.has(key));
      if (!missing) {
        const trimmed = candidate();
        if (trimmed && (trimmed.entries.size !== active.size
          || [...active.keys()].some(key => !trimmed.entries.has(key)))) ready = trimmed;
        return;
      }
      const offsets = desired.get(missing);
      const job = { key: missing, controller: new AbortController() };
      loading = job;
      Promise.resolve().then(() => makePatch({ ...offsets, signal: job.controller.signal }))
        .then(patch => {
          if (disposed || job.controller.signal.aborted || !desired.has(job.key)) return;
          available.set(job.key, { patch, ...offsets });
          ready = candidate();
        }).catch(failure => {
          if (disposed || job.controller.signal.aborted) return;
          if (!active.has(job.key)) available.delete(job.key);
          error = String(failure?.message || failure);
          failures.set(job.key, error);
        }).finally(() => {
          if (loading === job) loading = null;
          try { pump(); } catch (failure) { requestError = String(failure.message || failure); }
        });
    }
    function request({ focus, requiredPoints = [], requiredFootprints = [] }) {
      if (disposed) throw new Error('terrain residency disposed');
      if (!Array.isArray(requiredPoints) || requiredPoints.length > 8192) throw new Error('terrain coverage point budget exceeded');
      const nextRequired = requiredPoints.map(point);
      const target = new Map();
      let nextRequiredKeys;
      try {
        const [i, j] = chunkOf(point(focus));
        // Load the focus first, then nearest neighbors; occupied chunks have priority.
        add(target, i, j);
        for (const [key, entry] of occupiedKeys(nextRequired)) target.set(key, entry);
        if (!Array.isArray(requiredFootprints) || requiredFootprints.length > 1024) throw new Error('terrain footprint budget exceeded');
        for (const bounds of requiredFootprints) {
          if (!bounds || !['minX', 'minZ', 'maxX', 'maxZ'].every(k => Number.isFinite(bounds[k]))
            || bounds.minX > bounds.maxX || bounds.minZ > bounds.maxZ
            || Math.max(Math.abs(bounds.minX), Math.abs(bounds.minZ), Math.abs(bounds.maxX), Math.abs(bounds.maxZ)) > 4096) {
            throw new Error('invalid regional terrain footprint');
          }
          const i0 = Math.floor((bounds.minX + halfExtent) / stride), i1 = Math.floor((bounds.maxX + halfExtent) / stride);
          const j0 = Math.floor((bounds.minZ + halfExtent) / stride), j1 = Math.floor((bounds.maxZ + halfExtent) / stride);
          for (let x = i0; x <= i1; x++) for (let z = j0; z <= j1; z++) {
            add(target, x, z);
            if (target.size > maxPatches) throw new Error('occupied terrain exceeds residency budget');
          }
        }
        nextRequiredKeys = new Set(target.keys());
        for (const [di, dj] of [[0, -1], [-1, 0], [1, 0], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]]) {
          add(target, i + di, j + dj);
        }
        if (target.size > maxPatches) throw new Error('occupied terrain plus neighbors exceeds residency budget');
      } catch (failure) {
        requestError = String(failure.message || failure);
        return { status: 'failed', error: requestError };
      }
      required = nextRequired;
      requiredKeys = nextRequiredKeys;
      requestError = null;
      const changed = target.size !== desired.size || [...target.keys()].some(k => !desired.has(k));
      desired = target;
      if (changed) {
        ready = null;
        for (const key of failures.keys()) if (!desired.has(key)) failures.delete(key);
        error = failures.values().next().value || null;
        for (const key of available.keys()) if (!desired.has(key) && !active.has(key)) available.delete(key);
        if (loading && !desired.has(loading.key)) loading.controller.abort();
      } else if (ready && ([...requiredKeys].some(key => !ready.entries.has(key))
        || !required.every(p => ready.patch.queryWorld(p)))) {
        ready = null;
      }
      try { pump(); } catch (failure) { requestError = String(failure.message || failure); }
      if (requestError) return { status: 'failed', error: requestError };
      return { status: ready ? 'ready' : loading ? 'loading' : error ? 'failed' : 'resident', error };
    }
    return {
      request,
      retryFailed() {
        failures.clear(); error = null;
        try { pump(); } catch (failure) { requestError = String(failure.message || failure); }
      },
      peekReady: () => requestError ? null : ready,
      consumeReady(token) {
        if (requestError || !ready || ready.token !== token) throw new Error('stale terrain residency token');
        active = ready.entries;
        ready = null;
        published++;
        for (const key of available.keys()) if (!desired.has(key) && !active.has(key)) available.delete(key);
        try { pump(); } catch (failure) { requestError = String(failure.message || failure); }
      },
      stats: () => ({ disposed, halfExtent, spacing: initialPatch.grid.spacing,
        residentCount: active.size, cachedCount: available.size, desiredCount: desired.size, published,
        loadingKey: loading?.key || null, unsettledJobs: loading ? 1 : 0,
        failedKey: failures.keys().next().value || null,
        failedCount: failures.size, error: requestError || error, hasReady: !requestError && !!ready }),
      dispose() { disposed = true; ready = null; desired.clear(); loading?.controller.abort(); },
    };
  }
  const api = { create, constrainMotion, sphereSupportHeight };
  if (typeof window !== 'undefined') window.EngineTerrainLatticeResidency = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
