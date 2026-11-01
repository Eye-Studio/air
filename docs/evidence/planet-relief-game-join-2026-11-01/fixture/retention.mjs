// engine/geometry/cube-sphere.mjs
var CUBE_FACES = Object.freeze(["px", "nx", "py", "ny", "pz", "nz"]);

// engine/terrain/planet-mesh-scene-residency.mjs
function createPlanetMeshSceneResidency({ snapshot, cook, prepareGpu, invalidate } = {}) {
  if (![snapshot, cook, prepareGpu, invalidate].every((fn) => typeof fn === "function")) throw TypeError("Planet mesh scene ports");
  let closed = false, desired = null, pending = null, running = null, ready = null, preparing = null;
  let active = null, sequence = 0, failed = false, error = null, disposal = null;
  let sourceSnapshot = null, sourceLease = null;
  let sourceRevision = 0, snapshotCount = 0, cookCount = 0;
  const jobs = /* @__PURE__ */ new Set(), cleanupErrors = [];
  const current = (demand) => !closed && desired === demand;
  function track(promise) {
    const job = Promise.resolve(promise).catch((failure) => {
      cleanupErrors.push(failure);
    }).finally(() => jobs.delete(job));
    jobs.add(job);
    return job;
  }
  function release(job) {
    if (!job.transaction) return;
    const transaction = job.transaction;
    job.transaction = null;
    try {
      track(transaction.dispose());
    } catch (failure) {
      cleanupErrors.push(failure);
    }
  }
  function retirePreparation() {
    const job = preparing;
    preparing = null;
    if (job) {
      job.controller.abort();
      release(job);
    }
  }
  function fail(demand, failure) {
    if (current(demand)) {
      failed = true;
      error = failure;
      ready = null;
    }
  }
  function start() {
    if (closed || running || !pending) return;
    const demand = pending;
    pending = null;
    const controller = new AbortController(), job = { demand, controller, promise: null };
    running = job;
    job.promise = Promise.resolve().then(async () => {
      if (!current(demand) || controller.signal.aborted) return;
      let source;
      if (sourceSnapshot?.source === demand.source && sourceSnapshot.radius === demand.radius) source = sourceSnapshot.value;
      else {
        snapshotCount++;
        source = await snapshot(demand.source, { radius: demand.radius, signal: controller.signal });
        if (!closed && desired?.source === demand.source && desired.radius === demand.radius) {
          sourceSnapshot = { source: demand.source, radius: demand.radius, value: source };
        }
      }
      if (!current(demand) || controller.signal.aborted) return;
      cookCount++;
      const scene = await cook({
        source,
        radius: demand.radius,
        generation: demand.generation,
        refine: demand.refine,
        cells: demand.cells,
        maxLeaves: demand.maxLeaves
      }, { signal: controller.signal });
      if (!current(demand) || controller.signal.aborted) return;
      if (!scene || scene.generation !== demand.generation || scene.radius !== demand.radius || typeof scene.frame !== "function") throw TypeError("Planet mesh cooked scene identity");
      ready = { demand, scene };
    }).catch((failure) => {
      if (!controller.signal.aborted) fail(demand, failure);
    }).finally(() => {
      if (running === job) running = null;
      start();
    });
  }
  function describe({ source, radius, refine = [], cells = 16, maxLeaves = 512 } = {}) {
    if (!source || typeof source !== "object" || !Number.isFinite(radius) || radius < 1e5 || !Array.isArray(refine) || refine.length > 4 || !Number.isInteger(cells) || cells < 2 || cells > 128 || cells & cells - 1 || !Number.isInteger(maxLeaves) || maxLeaves < 6 || maxLeaves > 512) throw TypeError("Planet mesh scene demand");
    const addresses = refine.map((cell) => {
      const result = Object.fromEntries(["face", "level", "x", "y"].map((key2) => [key2, cell?.[key2]]));
      if (!CUBE_FACES.includes(result.face) || !Number.isInteger(result.level) || result.level < 0 || result.level > 23 || ![result.x, result.y].every((n) => Number.isInteger(n) && n >= 0 && n < 2 ** result.level)) {
        throw RangeError("Planet mesh scene refinement");
      }
      return Object.freeze(result);
    });
    const key = JSON.stringify([radius, cells, maxLeaves, addresses]);
    return { source, radius, refine: Object.freeze(addresses), cells, maxLeaves, key };
  }
  function request(input) {
    if (closed) throw Error("Planet mesh scene residency closed");
    const description = describe(input), { source, radius, key } = description;
    if (sourceLease) return false;
    if (desired?.source === source && desired.key === key) return false;
    if (sequence >= Number.MAX_SAFE_INTEGER) throw RangeError("Planet mesh scene demand exhausted");
    const sourceChanged = desired?.source !== source || desired.radius !== radius;
    if (sourceChanged) {
      invalidate();
      active = null;
    }
    const demand = Object.freeze({
      ...description,
      generation: "planet-mesh-" + ++sequence
    });
    if (sourceChanged) {
      sourceSnapshot = null;
      sourceRevision++;
    }
    desired = demand;
    pending = demand;
    ready = null;
    failed = false;
    error = null;
    running?.controller.abort();
    retirePreparation();
    start();
    return true;
  }
  function publish() {
    if (closed || sourceLease || failed || !ready || !current(ready.demand)) return false;
    if (preparing) {
      const job2 = preparing;
      if (!job2.transaction || !job2.ready) return false;
      try {
        if (job2.transaction.isReady) {
          const available = job2.transaction.isReady();
          if (typeof available !== "boolean") throw TypeError("Planet mesh GPU readiness");
          if (!available) return false;
        }
        job2.transaction.commit();
        active = job2.demand;
        ready = null;
        preparing = null;
        release(job2);
        return true;
      } catch (failure) {
        try {
          job2.transaction.rollback();
        } catch (rollback) {
          const failures = [failure, rollback];
          active = null;
          try {
            invalidate();
          } catch (invalidation) {
            failures.push(invalidation);
          }
          failure = new AggregateError(failures, "Planet mesh publication rollback");
        }
        fail(job2.demand, failure);
        preparing = null;
        release(job2);
        return false;
      }
    }
    if (jobs.size) return false;
    const job = { demand: ready.demand, transaction: null, ready: false, controller: new AbortController() };
    preparing = job;
    try {
      const result = prepareGpu(ready.scene, { signal: job.controller.signal });
      track(Promise.resolve(result).then(async (transaction) => {
        if (!transaction || !["commit", "rollback", "dispose"].every((key) => typeof transaction[key] === "function") || !["isReady", "whenReady"].every((key) => transaction[key] === void 0 || typeof transaction[key] === "function")) {
          if (typeof transaction?.dispose === "function") {
            job.transaction = transaction;
            release(job);
          }
          throw TypeError("Planet mesh GPU transaction");
        }
        job.transaction = transaction;
        if (!current(job.demand) || preparing !== job || job.controller.signal.aborted) {
          release(job);
          return;
        }
        await transaction.whenReady?.();
        if (!current(job.demand) || preparing !== job || job.controller.signal.aborted) {
          release(job);
          return;
        }
        job.ready = true;
      }).catch((failure) => {
        if (!job.controller.signal.aborted) fail(job.demand, failure);
        if (preparing === job) preparing = null;
        release(job);
      }));
    } catch (failure) {
      fail(job.demand, failure);
      preparing = null;
    }
    return false;
  }
  async function whenIdle() {
    while (running || jobs.size) await Promise.all([...running ? [running.promise] : [], ...jobs]);
  }
  function acquireSource() {
    if (closed) throw Error("Planet mesh scene residency closed");
    if (sourceLease) return null;
    const controller = new AbortController();
    let retired = false, drain = null;
    const check = () => {
      if (closed || retired || sourceLease !== lease) throw Error("Planet mesh source lease retired");
    };
    const lease = Object.freeze({
      signal: controller.signal,
      whenIdle() {
        return drain ??= whenIdle().then(() => {
          sourceSnapshot = null;
        });
      },
      prepareAdoption(input, scene, snapshotValue) {
        check();
        if (running || jobs.size || preparing) throw Error("Planet mesh source lease must drain before adoption");
        const description = describe(input);
        if (!scene || scene.radius !== description.radius || typeof scene.frame !== "function" || typeof scene.generation !== "string" || !scene.generation || !snapshotValue) throw TypeError("Planet mesh source adoption");
        const next = Object.freeze({ ...description, generation: scene.generation });
        const previous = { active, desired, sourceSnapshot, sourceRevision };
        let committed = false;
        return Object.freeze({
          commit() {
            check();
            if (committed) return;
            if (active !== previous.active || desired !== previous.desired) throw Error("Stale planet mesh source adoption");
            if (active?.source !== next.source || active.radius !== next.radius) sourceRevision++;
            active = desired = next;
            sourceSnapshot = { source: next.source, radius: next.radius, value: snapshotValue };
            failed = false;
            error = null;
            committed = true;
          },
          rollback() {
            check();
            if (!committed) return;
            if (active !== next || desired !== next) throw Error("Stale planet mesh source adoption rollback");
            ({ active, desired, sourceSnapshot, sourceRevision } = previous);
            committed = false;
          }
        });
      },
      invalidate() {
        check();
        active = desired = null;
        sourceSnapshot = null;
        invalidate();
      },
      dispose() {
        if (retired) return;
        retired = true;
        controller.abort();
        if (sourceLease === lease) sourceLease = null;
      }
    });
    sourceLease = lease;
    pending = ready = null;
    desired = active;
    failed = false;
    error = null;
    running?.controller.abort();
    retirePreparation();
    return lease;
  }
  return Object.freeze({
    request,
    publish,
    whenIdle,
    acquireSource,
    retry() {
      if (closed || sourceLease || !failed || !desired || running || preparing) return false;
      failed = false;
      error = null;
      sourceSnapshot = null;
      pending = desired;
      start();
      return true;
    },
    getStatus: () => Object.freeze({
      state: closed ? "closed" : sourceLease ? "source-preparing" : failed ? "error" : active === desired && active ? "active" : ready && !preparing ? "ready" : running || pending || preparing ? "preparing" : "idle",
      generation: desired?.generation ?? null,
      activeGeneration: active?.generation ?? null,
      serving: active !== null,
      sourceRevision,
      lodKey: desired?.key ?? null,
      snapshotCount,
      cookCount,
      error
    }),
    dispose() {
      if (disposal) return disposal;
      if (active) {
        try {
          invalidate();
        } catch (failure) {
          cleanupErrors.push(failure);
        }
      }
      sourceLease?.dispose();
      closed = true;
      desired = pending = ready = active = sourceSnapshot = null;
      running?.controller.abort();
      retirePreparation();
      disposal = whenIdle().then(() => {
        if (cleanupErrors.length) throw new AggregateError(cleanupErrors, "Planet mesh scene retirement");
      });
      return disposal;
    }
  });
}

// engine/geometry/triangle-bvh.mjs
var MAX_TRIANGLE_BVH_TRIS = 131072;
var BOUNDS_PAD = 1e-4;
var MAX_F32_INDEX = 1 << 24;
var ownedTopology = /* @__PURE__ */ new WeakMap();
function requireIndices(indices) {
  if (!(indices instanceof Uint16Array) && !(indices instanceof Uint32Array)) {
    throw new TypeError("indices must be Uint16Array or Uint32Array");
  }
  if (indices.length === 0 || indices.length % 3 !== 0) {
    throw new RangeError("indices must contain complete triangles");
  }
  const triCount = indices.length / 3;
  if (triCount > MAX_TRIANGLE_BVH_TRIS) {
    throw new RangeError(`triangle count ${triCount} exceeds max ${MAX_TRIANGLE_BVH_TRIS}`);
  }
  for (let i = 0; i < indices.length; i++) {
    const idx = indices[i];
    if (!Number.isInteger(idx) || idx < 0) {
      throw new RangeError("indices contain invalid values");
    }
  }
  return triCount;
}
function cmpAxis(centers, axis, a, b) {
  const av = centers[a * 3 + axis];
  const bv = centers[b * 3 + axis];
  return av < bv ? -1 : av > bv ? 1 : 0;
}
function selectNth(order, begin, end, nth, centers, axis) {
  let left = begin;
  let right = end - 1;
  while (left < right) {
    let i = left;
    let j = right;
    const pivot = order[left + right >> 1];
    while (i <= j) {
      while (cmpAxis(centers, axis, order[i], pivot) < 0) i++;
      while (cmpAxis(centers, axis, order[j], pivot) > 0) j--;
      if (i <= j) {
        const tmp = order[i];
        order[i] = order[j];
        order[j] = tmp;
        i++;
        j--;
      }
    }
    if (nth <= j) right = j;
    else if (nth >= i) left = i;
    else return;
  }
}
function createTriangleBvh(positions, indices) {
  if (!(positions instanceof Float32Array)) {
    throw new TypeError("positions must be Float32Array");
  }
  if (positions.length === 0 || positions.length % 3 !== 0) {
    throw new RangeError("positions length must be a non-empty multiple of 3");
  }
  for (let i = 0; i < positions.length; i++) {
    if (!Number.isFinite(positions[i])) throw new RangeError("positions contains non-finite values");
  }
  const triCount = requireIndices(indices);
  const vertexCount = positions.length / 3;
  const indexSnapshot = indices instanceof Uint32Array ? new Uint32Array(indices) : Uint32Array.from(indices);
  let maxIndex = 0;
  for (let i = 0; i < indexSnapshot.length; i++) {
    const idx = indexSnapshot[i];
    if (idx >= vertexCount) {
      throw new RangeError(`index ${idx} out of range for ${vertexCount} vertices`);
    }
    if (idx > maxIndex) maxIndex = idx;
  }
  const posSnapshot = new Float32Array(positions);
  const centers = new Float32Array(triCount * 3);
  for (let t = 0; t < triCount; t++) {
    const i0 = indexSnapshot[t * 3];
    const i1 = indexSnapshot[t * 3 + 1];
    const i2 = indexSnapshot[t * 3 + 2];
    centers[t * 3] = (posSnapshot[i0 * 3] + posSnapshot[i1 * 3] + posSnapshot[i2 * 3]) / 3;
    centers[t * 3 + 1] = (posSnapshot[i0 * 3 + 1] + posSnapshot[i1 * 3 + 1] + posSnapshot[i2 * 3 + 1]) / 3;
    centers[t * 3 + 2] = (posSnapshot[i0 * 3 + 2] + posSnapshot[i1 * 3 + 2] + posSnapshot[i2 * 3 + 2]) / 3;
  }
  const order = new Uint32Array(triCount);
  for (let i = 0; i < triCount; i++) order[i] = i;
  const nodes = [];
  function build(begin, end) {
    const index = nodes.length;
    nodes.push({ escape: 0, triangle: -1 });
    const count = end - begin;
    if (count === 1) {
      nodes[index].triangle = order[begin];
    } else {
      const extent = [0, 0, 0];
      for (let k = 0; k < 3; k++) {
        let lo = Infinity;
        let hi = -Infinity;
        for (let i = begin; i < end; i++) {
          const v = centers[order[i] * 3 + k];
          if (v < lo) lo = v;
          if (v > hi) hi = v;
        }
        extent[k] = hi - lo;
      }
      let axis = 0;
      if (extent[1] >= extent[axis]) axis = 1;
      if (extent[2] >= extent[axis]) axis = 2;
      const mid = begin + (end - begin >> 1);
      selectNth(order, begin, end, mid, centers, axis);
      build(begin, mid);
      build(mid, end);
    }
    nodes[index].escape = nodes.length;
  }
  build(0, triCount);
  if (nodes.length >= MAX_F32_INDEX) {
    throw new RangeError("BVH integer encoding exceeds f32 precision");
  }
  if (triCount >= MAX_F32_INDEX) {
    throw new RangeError("triangle index encoding exceeds f32 precision");
  }
  const nodeCount = nodes.length;
  const triangleOffset = nodeCount * 8;
  const dataLen = triangleOffset + triCount * 16;
  const data = new Float32Array(dataLen);
  const transformed = new Float32Array(positions.length);
  let aliasedLeafBounds = null;
  const triangleLeafOff = new Int32Array(triCount);
  const internalOff = new Int32Array(triCount - 1);
  let internalCount = 0;
  const rightOff = new Int32Array(nodeCount);
  for (let i = 0; i < nodeCount; i++) {
    const escape = nodes[i].escape;
    const tri = nodes[i].triangle;
    data[i * 8 + 3] = escape;
    data[i * 8 + 7] = tri;
    if (tri < 0) {
      internalOff[internalCount++] = i * 8;
      rightOff[i] = nodes[i + 1].escape * 8;
    } else {
      triangleLeafOff[tri] = i * 8;
    }
  }
  const packet = {
    nodeCount,
    triangleOffset,
    triCount,
    data,
    refit(nextPositions, uvs, modelMatrix) {
      if (!(nextPositions instanceof Float32Array)) {
        throw new TypeError("positions must be Float32Array");
      }
      if (!(uvs instanceof Float32Array)) {
        throw new TypeError("uvs must be Float32Array");
      }
      if (nextPositions.length < (maxIndex + 1) * 3 || nextPositions.length % 3 !== 0) {
        throw new RangeError("refit positions length invalid");
      }
      if (uvs.length < (maxIndex + 1) * 2 || uvs.length % 2 !== 0) {
        throw new RangeError("refit uvs length invalid");
      }
      const model = modelMatrix instanceof Float32Array ? modelMatrix : Float32Array.from(modelMatrix);
      if (model.length !== 16) throw new RangeError("modelMatrix must have 16 elements");
      for (let i = 0; i < 16; i++) {
        if (!Number.isFinite(model[i])) throw new RangeError("modelMatrix contains non-finite values");
      }
      if (nextPositions.length !== transformed.length) throw new RangeError("refit topology vertex count changed");
      const m0 = model[0], m1 = model[1], m2 = model[2];
      const m4 = model[4], m5 = model[5], m6 = model[6];
      const m8 = model[8], m9 = model[9], m10 = model[10];
      const m12 = model[12], m13 = model[13], m14 = model[14];
      for (let i = 0; i < nextPositions.length; i += 3) {
        const px = nextPositions[i], py = nextPositions[i + 1], pz = nextPositions[i + 2];
        if (!Number.isFinite(px) || !Number.isFinite(py) || !Number.isFinite(pz)) {
          throw new RangeError("positions contains non-finite values");
        }
        transformed[i] = m12 + m0 * px + m4 * py + m8 * pz;
        transformed[i + 1] = m13 + m1 * px + m5 * py + m9 * pz;
        transformed[i + 2] = m14 + m2 * px + m6 * py + m10 * pz;
        if (!Number.isFinite(transformed[i]) || !Number.isFinite(transformed[i + 1]) || !Number.isFinite(transformed[i + 2])) {
          throw new RangeError("transformed positions overflow f32");
        }
      }
      for (let i = 0; i < uvs.length; i++) {
        if (!Number.isFinite(uvs[i])) throw new RangeError("uvs contains non-finite values");
      }
      const boundsOutput = uvs.buffer === data.buffer ? aliasedLeafBounds ??= new Float32Array(nodeCount * 8) : data;
      const base = triangleOffset;
      for (let t = 0; t < triCount; t++) {
        const o = base + t * 16;
        const i0 = indexSnapshot[t * 3];
        const i1 = indexSnapshot[t * 3 + 1];
        const i2 = indexSnapshot[t * 3 + 2];
        const p0 = i0 * 3;
        const p1 = i1 * 3;
        const p2 = i2 * 3;
        const x0 = transformed[p0], y0 = transformed[p0 + 1], z0 = transformed[p0 + 2];
        const x1 = transformed[p1], y1 = transformed[p1 + 1], z1 = transformed[p1 + 2];
        const x2 = transformed[p2], y2 = transformed[p2 + 1], z2 = transformed[p2 + 2];
        data[o] = x0;
        data[o + 1] = y0;
        data[o + 2] = z0;
        data[o + 3] = x1;
        data[o + 4] = y1;
        data[o + 5] = z1;
        data[o + 6] = x2;
        data[o + 7] = y2;
        data[o + 8] = z2;
        const u0 = i0 * 2;
        const u1 = i1 * 2;
        const u2 = i2 * 2;
        data[o + 9] = uvs[u0];
        data[o + 10] = uvs[u0 + 1];
        data[o + 11] = uvs[u1];
        data[o + 12] = uvs[u1 + 1];
        data[o + 13] = uvs[u2];
        data[o + 14] = uvs[u2 + 1];
        let minx = x0 < x1 ? x0 : x1;
        if (x2 < minx) minx = x2;
        let maxx = x0 > x1 ? x0 : x1;
        if (x2 > maxx) maxx = x2;
        let miny = y0 < y1 ? y0 : y1;
        if (y2 < miny) miny = y2;
        let maxy = y0 > y1 ? y0 : y1;
        if (y2 > maxy) maxy = y2;
        let minz = z0 < z1 ? z0 : z1;
        if (z2 < minz) minz = z2;
        let maxz = z0 > z1 ? z0 : z1;
        if (z2 > maxz) maxz = z2;
        const lb = triangleLeafOff[t];
        boundsOutput[lb] = minx - BOUNDS_PAD;
        boundsOutput[lb + 1] = miny - BOUNDS_PAD;
        boundsOutput[lb + 2] = minz - BOUNDS_PAD;
        boundsOutput[lb + 4] = maxx + BOUNDS_PAD;
        boundsOutput[lb + 5] = maxy + BOUNDS_PAD;
        boundsOutput[lb + 6] = maxz + BOUNDS_PAD;
      }
      if (boundsOutput !== data) {
        for (let t = 0; t < triCount; t++) {
          const b = triangleLeafOff[t];
          data[b] = boundsOutput[b];
          data[b + 1] = boundsOutput[b + 1];
          data[b + 2] = boundsOutput[b + 2];
          data[b + 4] = boundsOutput[b + 4];
          data[b + 5] = boundsOutput[b + 5];
          data[b + 6] = boundsOutput[b + 6];
        }
      }
      for (let k = internalCount - 1; k >= 0; k--) {
        const b = internalOff[k];
        const left = b + 8;
        const right = rightOff[b >> 3];
        const lx = data[left], rx = data[right];
        data[b] = lx < rx ? lx : rx;
        const ly = data[left + 1], ry = data[right + 1];
        data[b + 1] = ly < ry ? ly : ry;
        const lz = data[left + 2], rz = data[right + 2];
        data[b + 2] = lz < rz ? lz : rz;
        const hx = data[left + 4], hxr = data[right + 4];
        data[b + 4] = hx > hxr ? hx : hxr;
        const hy = data[left + 5], hyr = data[right + 5];
        data[b + 5] = hy > hyr ? hy : hyr;
        const hz = data[left + 6], hzr = data[right + 6];
        data[b + 6] = hz > hzr ? hz : hzr;
      }
      return packet;
    }
  };
  const leafTri = Int32Array.from(nodes, (node) => node.triangle);
  ownedTopology.set(packet, { vertexCount, indices: indexSnapshot, leafTri, rightOff });
  return packet;
}

// engine/terrain/planet-mesh-ray-packet.mjs
var IDENTITY = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
function createPlanetMeshRayPacket(mesh) {
  if (typeof mesh?.generation !== "string" || !mesh.generation.trim()) {
    throw TypeError("Planet ray mesh generation required");
  }
  const anchor = mesh.anchor;
  if (!anchor || !["x", "y", "z"].every((axis) => typeof anchor[axis] === "number" && Number.isFinite(anchor[axis]))) {
    throw TypeError("Planet ray mesh finite anchor required");
  }
  if (!(mesh.positions instanceof Float32Array) || !(mesh.indices instanceof Uint32Array)) {
    throw TypeError("Planet ray mesh F32 positions/U32 indices required");
  }
  if (mesh.positions.length > 3 * 257 * 257) throw RangeError("Planet ray mesh vertex budget");
  for (const array of [mesh.positions, mesh.indices]) {
    if (!(array.buffer instanceof ArrayBuffer)) throw TypeError("Planet ray mesh shared buffers forbidden");
  }
  const bvh = createTriangleBvh(mesh.positions, mesh.indices);
  const uv = new Float32Array(mesh.positions.length / 3 * 2);
  if (mesh.sourceCoordinates !== void 0) {
    const source = mesh.sourceCoordinates;
    if (!(source instanceof Float64Array) || !(source.buffer instanceof ArrayBuffer) || source.length !== uv.length) {
      throw TypeError("Planet ray mesh source coordinate shape");
    }
    for (let i = 0; i < source.length; i++) {
      uv[i] = source[i];
      if (!Number.isFinite(source[i]) || !Number.isFinite(uv[i])) throw RangeError("Planet ray mesh source coordinate overflow");
    }
  }
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const [a, b, c] = mesh.indices.subarray(i, i + 3);
    const p = mesh.positions;
    const ux = p[b * 3] - p[a * 3], uy = p[b * 3 + 1] - p[a * 3 + 1], uz = p[b * 3 + 2] - p[a * 3 + 2];
    const vx = p[c * 3] - p[a * 3], vy = p[c * 3 + 1] - p[a * 3 + 1], vz = p[c * 3 + 2] - p[a * 3 + 2];
    const area = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
    if (!(area > 0) || !Number.isFinite(area)) throw RangeError("Planet ray mesh degenerate triangle");
  }
  bvh.refit(mesh.positions, uv, IDENTITY);
  return Object.freeze({
    generation: mesh.generation,
    anchor: Object.freeze({ x: anchor.x, y: anchor.y, z: anchor.z }),
    nodeCount: bvh.nodeCount,
    triangleOffset: bvh.triangleOffset,
    triCount: bvh.triCount,
    data: bvh.data
  });
}

// engine/terrain/planet-mesh-ray-scene.mjs
var IDENTITY2 = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
var FLOAT_INDEX_LIMIT = 2 ** 24;
var axes = ["x", "y", "z"];
var roundFloat = new Float32Array(1);
var roundBits = new Uint32Array(roundFloat.buffer);
function vector(value, name) {
  if (!value || !axes.every((axis) => typeof value[axis] === "number" && Number.isFinite(value[axis]))) {
    throw TypeError("Planet ray scene finite " + name);
  }
}
function generation(value) {
  if (typeof value !== "string" || !value.trim() || value.length > 1024 || /[\x00-\x1f]/.test(value)) {
    throw TypeError("Planet ray scene generation");
  }
}
function outward(value, up) {
  const f = roundFloat, u = roundBits;
  f[0] = value;
  if (!Number.isFinite(f[0])) throw RangeError("Planet ray scene frame bounds overflow");
  if (f[0] === 0) {
    u[0] = up ? 1 : 2147483649;
  } else u[0] += f[0] > 0 === up ? 1 : -1;
  if (!Number.isFinite(f[0])) throw RangeError("Planet ray scene outward bounds overflow");
  return f[0];
}
function createPlanetMeshRayScene(cover, { maxPacketBytes = 64 * 1024 * 1024 } = {}) {
  generation(cover?.generation);
  const sceneGeneration = cover.generation;
  if (typeof cover.radius !== "number" || !Number.isFinite(cover.radius) || cover.radius <= 0) {
    throw RangeError("Planet ray scene radius");
  }
  if (!Number.isSafeInteger(maxPacketBytes) || maxPacketBytes < 1) throw RangeError("Planet ray scene packet budget");
  if (!Array.isArray(cover.meshes) || cover.meshes.length < 1 || cover.meshes.length > 4096) {
    throw RangeError("Planet ray scene chunk budget");
  }
  let totalFloats = 0;
  const meshes = Array.from(cover.meshes, (mesh) => {
    if (mesh?.generation !== sceneGeneration) throw TypeError("Planet ray scene mixed generation");
    vector(mesh.anchor, "anchor");
    if (!(mesh.positions instanceof Float32Array) || !(mesh.indices instanceof Uint32Array) || !(mesh.positions.buffer instanceof ArrayBuffer) || !(mesh.indices.buffer instanceof ArrayBuffer) || !mesh.positions.length || mesh.positions.length % 3 || mesh.positions.length > 3 * 257 * 257 || !mesh.indices.length || mesh.indices.length % 3) throw TypeError("Planet ray scene mesh shape/storage");
    const triangles = mesh.indices.length / 3;
    if (triangles > MAX_TRIANGLE_BVH_TRIS) throw RangeError("Planet ray scene per-mesh triangle budget");
    totalFloats += (2 * triangles - 1) * 8 + triangles * 16;
    if (totalFloats >= FLOAT_INDEX_LIMIT || totalFloats * 4 > maxPacketBytes) {
      throw RangeError("Planet ray scene packet budget/f32 index limit");
    }
    return mesh;
  });
  const data = new Float32Array(totalFloats), chunks = [];
  let offset = 0;
  for (const mesh of meshes) {
    const packet = createPlanetMeshRayPacket(mesh);
    if (!packet.data.every(Number.isFinite)) throw RangeError("Planet ray scene nonfinite BLAS");
    const root = packet.data.slice(0, 8);
    for (let k = 0; k < 3; k++) {
      if (root[k] > root[4 + k]) throw RangeError("Planet ray scene invalid BLAS bounds");
    }
    data.set(packet.data, offset);
    chunks.push({
      anchor: packet.anchor,
      root,
      nodeCount: packet.nodeCount,
      triangleBase: offset + packet.triangleOffset
    });
    offset += packet.data.length;
  }
  return createFrameOwner(data, chunks, sceneGeneration, cover.radius);
}
function createFrameOwner(data, chunks, sceneGeneration, radius) {
  const proxyIndices = Uint32Array.from({ length: chunks.length * 3 }, (_, i) => i);
  const uv = new Float32Array(chunks.length * 6);
  const positions = new Float32Array(chunks.length * 9);
  let tree = null;
  return Object.freeze({
    generation: sceneGeneration,
    radius,
    chunkCount: chunks.length,
    data,
    exportPacket() {
      return { generation: sceneGeneration, radius, data: data.slice(), chunks: chunks.map((chunk) => ({
        anchor: { ...chunk.anchor },
        nodeCount: chunk.nodeCount,
        triangleBase: chunk.triangleBase
      })) };
    },
    frame(camera, bodyCenter = { x: 0, y: 0, z: 0 }) {
      vector(camera, "camera");
      vector(bodyCenter, "body center");
      const cameraBody = axes.map((axis) => camera[axis] - bodyCenter[axis]);
      if (!cameraBody.every(Number.isFinite)) throw RangeError("Planet ray scene camera subtraction overflow");
      const descriptors = new Float32Array(chunks.length * 8);
      for (let i = 0; i < chunks.length; i++) {
        const chunk = chunks[i], lo = [], hi = [];
        for (let k = 0; k < 3; k++) {
          const value = Math.fround(chunk.anchor[axes[k]] - cameraBody[k]);
          if (!Number.isFinite(value)) throw RangeError("Planet ray scene offset overflow");
          descriptors[i * 8 + k] = value;
          lo[k] = outward(value + chunk.root[k], false);
          hi[k] = outward(value + chunk.root[4 + k], true);
        }
        descriptors[i * 8 + 3] = chunk.nodeCount;
        descriptors[i * 8 + 4] = chunk.triangleBase;
        positions.set([lo[0], lo[1], lo[2], hi[0], hi[1], lo[2], hi[0], hi[1], hi[2]], i * 9);
      }
      tree ??= createTriangleBvh(positions, proxyIndices);
      tree.refit(positions, uv, IDENTITY2);
      const tlas = tree.data.slice(0, tree.nodeCount * 8);
      if (!tlas.every(Number.isFinite)) throw RangeError("Planet ray scene nonfinite TLAS");
      return Object.freeze({ generation: sceneGeneration, tlas, descriptors, nodeCount: tree.nodeCount });
    }
  });
}
function restorePlanetMeshRayScene(packet, { maxPacketBytes = 64 * 1024 * 1024 } = {}) {
  generation(packet?.generation);
  if (!Number.isFinite(packet.radius) || packet.radius <= 0 || !Number.isSafeInteger(maxPacketBytes) || maxPacketBytes < 1 || !(packet.data instanceof Float32Array) || !(packet.data.buffer instanceof ArrayBuffer) || !packet.data.length || packet.data.length >= FLOAT_INDEX_LIMIT || packet.data.byteLength > maxPacketBytes || !packet.data.every(Number.isFinite) || !Array.isArray(packet.chunks) || packet.chunks.length < 1 || packet.chunks.length > 4096) throw TypeError("Planet ray scene transfer packet");
  const data = packet.data, chunks = [];
  let base = 0;
  for (const chunk of packet.chunks) {
    vector(chunk?.anchor, "transfer anchor");
    const nodes = chunk.nodeCount, tris = (nodes + 1) / 2, triBase = chunk.triangleBase;
    if (!Number.isInteger(nodes) || nodes < 1 || !Number.isInteger(tris) || tris > MAX_TRIANGLE_BVH_TRIS || triBase !== base + nodes * 8 || triBase + tris * 16 > data.length) throw RangeError("Planet ray scene transfer range");
    const seen = /* @__PURE__ */ new Set(), stack = [[0, nodes]];
    let visited = 0;
    while (stack.length) {
      const [node, end] = stack.pop(), at = base + node * 8;
      const escape = data[at + 3], tri = data[at + 7];
      visited++;
      if (escape !== end || !Number.isInteger(end) || end <= node || end > nodes || ![0, 1, 2].every((k) => data[at + k] <= data[at + 4 + k])) throw RangeError("Planet ray scene transfer node");
      if (tri === -1) {
        const left = node + 1, right = data[base + left * 8 + 3];
        if (left >= end || !Number.isInteger(right) || right <= left || right >= end) throw RangeError("Planet ray scene transfer topology");
        for (const child of [left, right]) for (let k = 0; k < 3; k++) {
          const c = base + child * 8;
          if (data[c + k] < data[at + k] || data[c + 4 + k] > data[at + 4 + k]) throw RangeError("Planet ray scene transfer enclosure");
        }
        stack.push([right, end], [left, right]);
      } else {
        if (!Number.isInteger(tri) || tri < 0 || tri >= tris || end !== node + 1 || seen.has(tri)) throw RangeError("Planet ray scene transfer leaf");
        seen.add(tri);
        for (let vertex = 0; vertex < 3; vertex++) for (let k = 0; k < 3; k++) {
          const value = data[triBase + tri * 16 + vertex * 3 + k];
          if (value < data[at + k] || value > data[at + 4 + k]) throw RangeError("Planet ray scene transfer triangle bound");
        }
      }
    }
    if (visited !== nodes || seen.size !== tris) throw RangeError("Planet ray scene transfer coverage");
    chunks.push({ anchor: Object.freeze({ ...chunk.anchor }), root: data.slice(base, base + 8), nodeCount: nodes, triangleBase: triBase });
    base = triBase + tris * 16;
  }
  if (base !== data.length) throw RangeError("Planet ray scene transfer trailing payload");
  return createFrameOwner(data, chunks, packet.generation, packet.radius);
}

// rhi/planet-mesh-aggregate-layout.mjs
var INDEX_LIMIT = 2 ** 24;
var MAX_BLAS_NODES = 2 * 131072 - 1;
var ownedLayouts = /* @__PURE__ */ new WeakSet();
var align = (value) => Math.ceil(value / 64) * 64;
function integer(value, min, max, name) {
  if (!Number.isSafeInteger(value) || value < min || value > max) throw RangeError("Planet aggregate " + name);
}
function sourceGeneration(value) {
  if (typeof value !== "string" || !value.trim() || value.length > 1024 || /[\x00-\x1f]/.test(value)) {
    throw TypeError("Planet aggregate source generation");
  }
}
function payload(value, length, name) {
  if (!(value instanceof Float32Array) || !(value.buffer instanceof ArrayBuffer) || value.length !== length || !value.every(Number.isFinite)) throw TypeError("Planet aggregate " + name + " payload");
}
function createPlanetMeshAggregateLayout({
  terrainFloats,
  geometryFloats,
  chunkCount,
  sourceGeneration: generation2,
  viewSlots = 3,
  maxBufferBytes = 128 * 1024 * 1024
} = {}) {
  integer(terrainFloats, 1, INDEX_LIMIT - 1, "terrain floats");
  integer(geometryFloats, 1, INDEX_LIMIT - 1, "geometry floats");
  integer(chunkCount, 1, 4096, "chunk count");
  integer(viewSlots, 1, 3, "view slots");
  integer(maxBufferBytes, 1, Number.MAX_SAFE_INTEGER, "buffer budget");
  sourceGeneration(generation2);
  const nodeCount = 2 * chunkCount - 1;
  const viewRegionFloats = align(16 + nodeCount * 8 + chunkCount * 8);
  const firstView = align(terrainFloats);
  const viewOffsets = Object.freeze(Array.from({ length: viewSlots }, (_, i) => firstView + i * viewRegionFloats));
  const geometryBase = align(firstView + viewSlots * viewRegionFloats);
  const totalFloats = geometryBase + geometryFloats, totalBytes = totalFloats * 4;
  if (totalFloats >= INDEX_LIMIT || totalBytes > maxBufferBytes) throw RangeError("Planet aggregate buffer budget/f32 index limit");
  const layout = Object.freeze({
    terrainFloats,
    geometryFloats,
    chunkCount,
    nodeCount,
    sourceGeneration: generation2,
    viewSlots,
    viewRegionFloats,
    viewOffsets,
    geometryBase,
    totalFloats,
    totalBytes
  });
  ownedLayouts.add(layout);
  return layout;
}
function validateTlas(data, layout) {
  const ends = new Uint32Array(layout.nodeCount), chunks = /* @__PURE__ */ new Set();
  for (let node = layout.nodeCount - 1; node >= 0; node--) {
    const at = node * 8, escape = data[at + 3], chunk = data[at + 7];
    integer(escape, node + 1, layout.nodeCount, "TLAS escape");
    for (let k = 0; k < 3; k++) {
      if (data[at + k] > data[at + 4 + k]) throw RangeError("Planet aggregate TLAS bounds");
    }
    if (chunk >= 0) {
      integer(chunk, 0, layout.chunkCount - 1, "TLAS chunk");
      if (escape !== node + 1 || chunks.has(chunk)) throw RangeError("Planet aggregate TLAS leaf coverage");
      chunks.add(chunk);
    } else {
      if (chunk !== -1) throw RangeError("Planet aggregate TLAS internal id");
      const left = node + 1, right = ends[left];
      if (left >= layout.nodeCount || !right || right >= layout.nodeCount || ends[right] !== escape) {
        throw RangeError("Planet aggregate TLAS binary topology");
      }
      for (const child of [left, right]) for (let k = 0; k < 3; k++) {
        if (data[at + k] > data[child * 8 + k] || data[at + 4 + k] < data[child * 8 + 4 + k]) {
          throw RangeError("Planet aggregate TLAS parent bounds");
        }
      }
    }
    ends[node] = escape;
  }
  if (ends[0] !== layout.nodeCount || chunks.size !== layout.chunkCount) throw RangeError("Planet aggregate TLAS full coverage");
}
function validateDescriptors(data, layout) {
  const ranges = [];
  for (let chunk = 0; chunk < layout.chunkCount; chunk++) {
    const at = chunk * 8, nodes = data[at + 3], base = data[at + 4];
    integer(nodes, 1, MAX_BLAS_NODES, "BLAS node count");
    integer(base, 0, layout.geometryFloats - 1, "BLAS triangle base");
    if (nodes % 2 !== 1) throw RangeError("Planet aggregate BLAS binary node count");
    const start = base - nodes * 8, end = base + (nodes + 1) / 2 * 16;
    if (start < 0 || end > layout.geometryFloats) throw RangeError("Planet aggregate BLAS geometry range");
    if (data[at + 5] !== 0 || data[at + 6] !== 0 || data[at + 7] !== 0) {
      throw RangeError("Planet aggregate descriptor reserved fields");
    }
    ranges.push({ start, end });
  }
  ranges.sort((a, b) => a.start - b.start);
  for (let i = 1; i < ranges.length; i++) {
    if (ranges[i].start < ranges[i - 1].end) throw RangeError("Planet aggregate overlapping BLAS ranges");
  }
}
function packPlanetMeshAggregateView(layout, frame, { slot, generation: generation2 } = {}) {
  if (!ownedLayouts.has(layout)) throw TypeError("Planet aggregate owned layout required");
  integer(slot, 0, layout.viewSlots - 1, "view slot");
  integer(generation2, 1, INDEX_LIMIT - 1, "ticket generation");
  if (frame?.generation !== layout.sourceGeneration) throw TypeError("Planet aggregate stale source generation");
  if (frame.nodeCount !== layout.nodeCount) throw RangeError("Planet aggregate frame node count");
  payload(frame.tlas, layout.nodeCount * 8, "TLAS");
  payload(frame.descriptors, layout.chunkCount * 8, "descriptors");
  validateTlas(frame.tlas, layout);
  validateDescriptors(frame.descriptors, layout);
  const headerOffset = layout.viewOffsets[slot], nodeBase = headerOffset + 16;
  const descriptorBase = nodeBase + layout.nodeCount * 8;
  const data = new Float32Array(layout.viewRegionFloats);
  data.set([
    638217,
    1,
    generation2,
    layout.nodeCount,
    layout.chunkCount,
    nodeBase,
    descriptorBase,
    layout.geometryBase,
    layout.geometryFloats,
    slot,
    layout.terrainFloats,
    layout.totalFloats,
    0,
    0,
    0,
    0
  ]);
  data.set(frame.tlas, 16);
  data.set(frame.descriptors, 16 + layout.nodeCount * 8);
  return Object.freeze({ headerOffset, data });
}

// rhi/planet-mesh-aggregate-resource.mjs
function createPlanetMeshAggregateResource(device, scene, {
  terrainFloats,
  viewSlots = 3,
  generation: generation2
} = {}) {
  if (!scene || !(scene.data instanceof Float32Array) || !(scene.data.buffer instanceof ArrayBuffer) || !scene.data.every(Number.isFinite) || typeof scene.frame !== "function") throw TypeError("Planet aggregate scene payload");
  if (!Number.isInteger(generation2) || generation2 < 1 || generation2 >= 2 ** 24) throw RangeError("Planet aggregate generation");
  const layout = createPlanetMeshAggregateLayout({
    terrainFloats,
    geometryFloats: scene.data.length,
    chunkCount: scene.chunkCount,
    sourceGeneration: scene.generation,
    viewSlots,
    maxBufferBytes: Math.min(device.limits?.maxBufferSize ?? 268435456, device.limits?.maxStorageBufferBindingSize ?? 134217728)
  });
  const buildFrame = scene.frame;
  const buffer = device.createBuffer({ label: "terrain-planet-aggregate", size: layout.totalBytes, usage: 128 | 8 | 4 });
  let closed = false, destroyed = false, retirement = null;
  try {
    device.queue.writeBuffer(buffer, layout.geometryBase * 4, scene.data);
  } catch (error) {
    buffer.destroy();
    throw error;
  }
  const alive = () => {
    if (closed) throw Error("Planet aggregate resource closed");
  };
  return Object.freeze({
    buffer,
    layout,
    generation: generation2,
    copyTerrainPrefix(source) {
      alive();
      if (!source || source === buffer || source.size < terrainFloats * 4 || !(source.usage & 4)) {
        throw TypeError("Planet aggregate prefix copy source");
      }
      const encoder = device.createCommandEncoder({ label: "planet-aggregate-prefix" });
      encoder.copyBufferToBuffer(source, 0, buffer, 0, terrainFloats * 4);
      device.queue.submit([encoder.finish()]);
    },
    writeView(slot, camera, bodyCenter) {
      alive();
      const frame = buildFrame.call(scene, camera, bodyCenter);
      const packet = packPlanetMeshAggregateView(layout, frame, { slot, generation: generation2 });
      device.queue.writeBuffer(buffer, packet.headerOffset * 4, packet.data);
      return packet.headerOffset;
    },
    dispose() {
      closed = true;
      if (destroyed) return Promise.resolve();
      if (retirement) return retirement;
      retirement = Promise.resolve().then(() => device.queue.onSubmittedWorkDone()).then(() => {
        buffer.destroy();
        destroyed = true;
      }, (error) => {
        retirement = null;
        throw error;
      });
      return retirement;
    }
  });
}

// engine/terrain/relief-tile.mjs
var TILE_CELLS = 300;
var TILE_SIZE = 302;
var TILE_BYTES = 32 + TILE_SIZE * TILE_SIZE * 4;

// engine/terrain/relief-bound-contract.mjs
function globalReliefBoundContract(elevations, width, height, radius) {
  let northPole = 0, southPole = 0;
  for (let x = 0; x < width; x++) {
    northPole += elevations[x] / width;
    southPole += elevations[(height - 1) * width + x] / width;
  }
  let minimum = Infinity, maximum = -Infinity, northDerivative = 0, eastDerivative = 0;
  const dAngle = Math.PI / height;
  for (let y = 0; y < height; y++) {
    let rowEast = 0, rowNorth = 0;
    for (let x = 0; x < width; x++) {
      const value = elevations[y * width + x];
      minimum = Math.min(minimum, value);
      maximum = Math.max(maximum, value);
      rowEast = Math.max(rowEast, Math.abs(value - elevations[y * width + (x + 1) % width]));
      if (y + 1 < height) rowNorth = Math.max(rowNorth, Math.abs(value - elevations[(y + 1) * width + x]));
      if (y === 0) northDerivative = Math.max(northDerivative, 2 * Math.abs(value - northPole) / dAngle);
      if (y === height - 1) northDerivative = Math.max(northDerivative, 2 * Math.abs(value - southPole) / dAngle);
    }
    northDerivative = Math.max(northDerivative, rowNorth / dAngle);
    const edge = Math.max(0.5, Math.min(y - 0.5, height - y - 1.5));
    eastDerivative = Math.max(eastDerivative, rowEast / (dAngle * Math.sin(edge * dAngle)));
  }
  const innerRadius = radius + minimum;
  if (innerRadius <= radius * 0.5) throw RangeError("global relief radial domain");
  const bound = Math.fround(Math.sqrt(1 + (northDerivative ** 2 + eastDerivative ** 2) / innerRadius ** 2) * 1.0001);
  return Object.freeze({ minimum, maximum, bound, northPole: Math.fround(northPole), southPole: Math.fround(southPole) });
}

// engine/terrain/global-relief.mjs
var magic = "AIRDEM01";
var headerBytes = 32;
function decodeGlobalRelief(bytes) {
  if (!(bytes instanceof Uint8Array) || !(bytes.buffer instanceof ArrayBuffer) || bytes.byteLength < headerBytes) throw new RangeError("global relief bytes/shared storage");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (String.fromCharCode(...bytes.subarray(0, 8)) !== magic || view.getUint32(8, true) !== 1 || view.getUint32(20, true) !== 3855 || view.getUint32(24, true) !== 0 || view.getUint32(28, true) !== 0) throw new RangeError("global relief header/datum");
  const width = view.getUint32(12, true), height = view.getUint32(16, true);
  if (width < 2 || width > 4320 || height < 2 || height > 2160 || width !== height * 2 || bytes.byteLength !== headerBytes + width * height * 4) throw new RangeError("global relief dimensions");
  const elevations = new Float32Array(width * height);
  for (let i = 0; i < elevations.length; i++) {
    const value = view.getFloat32(headerBytes + i * 4, true);
    if (!Number.isFinite(value) || value < -12e3 || value > 1e4) throw new RangeError("global relief elevation");
    elevations[i] = value;
  }
  let northPole = 0, southPole = 0;
  for (let x = 0; x < width; x++) {
    northPole += elevations[x] / width;
    southPole += elevations[(height - 1) * width + x] / width;
  }
  function sampleHeight(lat, lon) {
    if (!Number.isFinite(lat) || Math.abs(lat) > 90 || !Number.isFinite(lon) || Math.abs(lon) > 1e9) throw new RangeError("global relief latitude/longitude");
    const normalized = ((lon + 180) % 360 + 360) % 360;
    const x = normalized / 360 * width - 0.5;
    const rawY = (90 - lat) / 180 * height - 0.5;
    const y = Math.max(0, Math.min(height - 1, rawY));
    const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
    const read = (cx, cy) => elevations[cy * width + (cx % width + width) % width];
    const row = (cy) => read(ix, cy) * (1 - fx) + read(ix + 1, cy) * fx;
    if (rawY < 0) return northPole + (row(0) - northPole) * (rawY + 0.5) * 2;
    if (rawY > height - 1) return southPole + (row(height - 1) - southPole) * (height - 0.5 - rawY) * 2;
    return row(iy) * (1 - fy) + row(Math.min(height - 1, iy + 1)) * fy;
  }
  function gpuPacket(radius) {
    if (!Number.isFinite(radius) || radius < 1e5) throw new RangeError("global relief body radius");
    const { minimum, maximum, bound } = globalReliefBoundContract(elevations, width, height, radius);
    const packet = new Float32Array(16 + elevations.length);
    packet.set([1, 1, width, height, minimum, maximum, bound, northPole, southPole]);
    packet.set(elevations, 16);
    return packet;
  }
  return Object.freeze({
    width,
    height,
    verticalDatum: "EGM2008",
    verticalCrs: 3855,
    coverage: "global",
    sampleHeight,
    gpuPacket,
    snapshotMeshSource: () => ({ kind: "global", bytes: encodeGlobalRelief(width, height, elevations) })
  });
}
function encodeGlobalRelief(width, height, elevations) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 2 || width > 4320 || height < 2 || height > 2160 || width !== 2 * height || elevations?.length !== width * height) {
    throw new RangeError("global relief dimensions");
  }
  const bytes = new Uint8Array(headerBytes + width * height * 4), view = new DataView(bytes.buffer);
  bytes.set(Array.from(magic, (char) => char.charCodeAt(0)));
  [1, width, height, 3855].forEach((value, i) => view.setUint32(8 + i * 4, value, true));
  for (let i = 0; i < elevations.length; i++) {
    const value = Math.fround(elevations[i]);
    if (!Number.isFinite(value) || value < -12e3 || value > 1e4) throw new RangeError("global relief elevation");
    view.setFloat32(headerBytes + i * 4, value, true);
  }
  return bytes;
}

// engine/terrain/fine-relief.mjs
var FINE_SIZE = TILE_CELLS * 2 + 2;
var wrap = (value) => (value % 360 + 360) % 360;
function fineReliefPlan(lat, lon) {
  if (!Number.isFinite(lat) || Math.abs(lat) > 90 || !Number.isFinite(lon)) throw RangeError("fine relief coordinates");
  if (Math.abs(lat) >= 84.5) return null;
  const x = Math.floor(wrap(lon + 180) / 5 - 0.5 + 72) % 72;
  const y = Math.max(1, Math.min(33, Math.floor((90 - lat) / 5 - 0.5)));
  return Object.freeze({ x, y, tiles: Object.freeze([0, 1, 2, 3].map((i) => Object.freeze({ x: (x + i % 2) % 72, y: y + Math.floor(i / 2) }))) });
}

// engine/terrain/point-height-field.mjs
var RAD = Math.PI / 180;

// engine/terrain/point-relief.mjs
var RAD2 = Math.PI / 180;
var POINT_RELIEF_DESCRIPTOR_FLOATS = 40;
function createPointRelief(parent, field, { radius } = {}) {
  if (parent?.coverage !== "global" || parent.verticalCrs !== 3855 || typeof parent.sampleHeight !== "function" || typeof parent.gpuPacket !== "function" || typeof field?.sample !== "function" || typeof field.frame !== "function" || field.verticalCrs !== 3855 || !Number.isFinite(radius) || radius < 1e5) {
    throw TypeError("Point relief parent/field/radius");
  }
  const base = parent.gpuPacket(radius);
  if (!(base instanceof Float32Array) || ![1, 2].includes(base[0]) || base[1] !== 1 || !base.every(Number.isFinite)) throw RangeError("Point relief parent packet");
  const minimum = Math.min(base[4], field.minimum), maximum = Math.max(base[5], field.maximum);
  const inner = radius + minimum;
  const halfLat = (field.height - 1) * Math.abs(field.step[1]) * RAD2 / 2;
  const halfLon = (field.width - 1) * field.step[0] * RAD2 / 2;
  const cosine = Math.cos(Math.abs(field.center[1]) * RAD2 + halfLat);
  const parentSlope = Math.sqrt(Math.max(0, base[6] ** 2 - 1));
  const fineSlope = Math.hypot(
    field.maximumNeighborDelta[0] / (field.step[0] * RAD2 * cosine),
    field.maximumNeighborDelta[1] / (Math.abs(field.step[1]) * RAD2)
  ) / inner;
  const samples = field.copySamples();
  let delta = 0;
  for (let y = 0; y < field.height; y++) for (let x = 0; x < field.width; x++) {
    const lat = field.center[1] + (y - (field.height - 1) / 2) * field.step[1];
    const lon = field.center[0] + (x - (field.width - 1) / 2) * field.step[0];
    delta = Math.max(delta, Math.abs(samples[y * field.width + x] - parent.sampleHeight(lat, lon)));
  }
  delta += parentSlope * (radius + maximum) * Math.hypot(...field.step.map((v) => v * RAD2));
  const blendSlope = 1.5 * delta / (field.blendCells * inner) * Math.hypot(1 / (field.step[0] * RAD2 * cosine), 1 / (Math.abs(field.step[1]) * RAD2));
  const bound = Math.fround(Math.hypot(1, Math.max(parentSlope, fineSlope) + blendSlope) * 1.0002);
  const supportRadius = Math.fround(radius * (halfLat + halfLon) + Math.max(Math.abs(minimum), Math.abs(maximum)) + 4);
  if (!(cosine > 0 && inner > 0 && bound >= 1 && bound <= 1e4 && Number.isFinite(supportRadius))) {
    throw RangeError("Point relief trace bounds");
  }
  const descriptor = base.length, dataOffset = descriptor + POINT_RELIEF_DESCRIPTOR_FLOATS;
  const packet = new Float32Array(dataOffset + samples.length);
  packet.set(base);
  packet[0] = 3;
  packet[15] = descriptor;
  packet[4] = minimum;
  packet[5] = maximum;
  packet[6] = bound;
  packet.set([base[0], base[15], dataOffset, base[6]], descriptor);
  packet.set(field.frame({ radius, bodyCenter: [0, 0, 0], renderOrigin: [0, 0, 0] }), descriptor + 4);
  packet[descriptor + 36] = supportRadius;
  packet.set(samples, dataOffset);
  return Object.freeze({
    ...parent,
    parentRelief: parent,
    pointField: field,
    snapshotMeshSource() {
      if (typeof parent.snapshotMeshSource !== "function" || typeof field.snapshotMeshSource !== "function") {
        throw TypeError("Point relief mesh source parent/field");
      }
      return { kind: "point", parent: parent.snapshotMeshSource(), field: field.snapshotMeshSource(), radius };
    },
    traceFieldForBall: void 0,
    traceStepBound(lat, lon, distance) {
      const [x, y] = field.coordinate(lat, lon);
      const outsideX = Math.max(-x, x - field.width + 1, 0);
      const outsideY = Math.max(-y, y - field.height + 1, 0);
      if (outsideX > 0 || outsideY > 0) {
        const latitudeGap = Math.min(Math.PI / 2, outsideY * Math.abs(field.step[1]) * RAD2);
        const longitudeGap = Math.asin(Math.cos(lat * RAD2) * Math.sin(Math.min(Math.PI / 2, outsideX * field.step[0] * RAD2)));
        return { bound: base[6], maxStep: distance * Math.sin(Math.max(latitudeGap, longitudeGap)) };
      }
      const dx = Math.min(x, field.width - 1 - x) - field.blendCells;
      const dy = Math.min(y, field.height - 1 - y) - field.blendCells;
      if (!(dx > 0 && dy > 0)) return null;
      const latitudeAngle = dy * Math.abs(field.step[1]) * RAD2;
      const longitudeAngle = Math.asin(Math.cos(lat * RAD2) * Math.sin(dx * field.step[0] * RAD2));
      return {
        bound: Math.min(bound, Math.hypot(1, fineSlope) * 1.0002),
        maxStep: distance * Math.sin(Math.min(latitudeAngle, longitudeAngle))
      };
    },
    pointBounds: Object.freeze({ delta, supportRadius }),
    pointFrames: (frame) => field.frame({ radius, ...frame }),
    sampleHeight(lat, lon) {
      const original = parent.sampleHeight(lat, lon), sample = field.sample(lat, lon);
      return sample ? original + (sample.height - original) * sample.weight : original;
    },
    gpuPacket(bodyRadius, frame) {
      if (bodyRadius !== radius) throw RangeError("Point relief radius changed");
      const result = packet.slice();
      if (frame) result.set(field.frame({ radius, ...frame }), descriptor + 4);
      return result;
    }
  });
}
function composePointReliefCamera(primary, camera, { radius, moatCells = 16 } = {}) {
  if (!primary?.pointField || !camera?.pointField || primary.cameraPointField || camera.cameraPointField || !Number.isInteger(moatCells) || moatCells < 1 || moatCells > 64) throw TypeError("Point relief camera fields/moat");
  const parent = primary.parentRelief, actor = primary.pointField, field = camera.pointField;
  if (actor === field) return primary;
  const cameraLayer = createPointRelief(parent, field, { radius });
  const a = primary.gpuPacket(radius), b = cameraLayer.gpuPacket(radius);
  const d = a[15], c = a.length, cameraDescriptor = b[15];
  const packet = new Float32Array(c + b.length - cameraDescriptor);
  packet.set(a);
  packet.set(b.subarray(cameraDescriptor), c);
  packet[0] = 4;
  packet[d + 37] = c;
  packet[d + 38] = moatCells;
  packet[d + 39] = a[6];
  packet[c + 2] = c + POINT_RELIEF_DESCRIPTOR_FLOATS;
  packet[4] = Math.min(a[4], b[4]);
  packet[5] = Math.max(a[5], b[5]);
  const inner = radius + packet[4];
  const cosine = Math.cos((Math.abs(actor.center[1]) + ((actor.height - 1) / 2 + moatCells) * Math.abs(actor.step[1])) * RAD2);
  const moatSlope = 1.5 * cameraLayer.pointBounds.delta / (moatCells * inner) * Math.hypot(1 / (actor.step[0] * RAD2 * cosine), 1 / (Math.abs(actor.step[1]) * RAD2));
  const slope = Math.sqrt(Math.max(0, a[6] ** 2 - 1)) + Math.sqrt(Math.max(0, b[6] ** 2 - 1)) + Math.sqrt(Math.max(0, a[d + 3] ** 2 - 1)) + moatSlope;
  packet[6] = Math.fround(Math.hypot(1, slope) * 1.0002);
  if (!(packet[6] >= 1 && packet[6] <= 1e4 && cosine > 0)) throw RangeError("Point relief camera trace bounds");
  const smooth2 = (t) => {
    t = Math.max(0, Math.min(1, t));
    return t * t * (3 - 2 * t);
  };
  function mask(lat, lon) {
    const [x, y] = actor.coordinate(lat, lon);
    return smooth2(Math.hypot(
      Math.max(-x, x - actor.width + 1, 0),
      Math.max(-y, y - actor.height + 1, 0)
    ) / moatCells);
  }
  function pointFrames(frame) {
    const result = new Float32Array(64);
    result.set(actor.frame({ radius, ...frame }));
    result.set(field.frame({ radius, ...frame }), 32);
    return result;
  }
  return Object.freeze({
    ...primary,
    cameraPointField: field,
    pointFrames,
    snapshotMeshSource() {
      if ([parent, actor, field].some((source) => typeof source.snapshotMeshSource !== "function")) {
        throw TypeError("Point camera mesh source parent/fields");
      }
      return {
        kind: "point-camera",
        parent: parent.snapshotMeshSource(),
        actor: actor.snapshotMeshSource(),
        camera: field.snapshotMeshSource(),
        moatCells,
        radius
      };
    },
    traceFieldForBall: void 0,
    traceStepBound: void 0,
    sampleHeight(lat, lon) {
      const height = primary.sampleHeight(lat, lon), sample = field.sample(lat, lon);
      if (!sample) return height;
      return height + (sample.height - parent.sampleHeight(lat, lon)) * sample.weight * mask(lat, lon);
    },
    gpuPacket(bodyRadius, frame) {
      if (bodyRadius !== radius) throw RangeError("Point relief radius changed");
      const result = packet.slice();
      if (frame) {
        const frames = pointFrames(frame);
        result.set(frames.subarray(0, 32), d + 4);
        result.set(frames.subarray(32), c + 4);
      }
      return result;
    }
  });
}

// engine/terrain/relief-interests.mjs
var FINE_SIZE2 = 602;
var BLEND = 0.5;
var wrap2 = (value) => (value % 360 + 360) % 360;
var smooth = (value) => {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
};
function withCameraTraceField(result, primary, camera, radius) {
  if (result === primary || !primary.detail || !camera || typeof camera.sampleHeight !== "function") return result;
  const detail = primary.detail, point = primary.pointField;
  const supports = [{
    latitude: 85 - detail.y * 5,
    longitude: -175 + detail.x * 5,
    halfLat: 5 + BLEND,
    halfLon: 5 + BLEND
  }];
  if (point) supports.push({
    latitude: point.center[1],
    longitude: point.center[0],
    // Covers the largest permitted actor moat, not merely the point samples.
    halfLat: ((point.height - 1) / 2 + 64) * Math.abs(point.step[1]),
    halfLon: ((point.width - 1) / 2 + 64) * Math.abs(point.step[0])
  });
  const wrapped = Object.freeze({
    ...result,
    traceFieldForBall(origin, distance) {
      const r = Math.hypot(origin.x, origin.y, origin.z);
      if (!(r > distance && distance >= 0 && Number.isFinite(distance))) return wrapped;
      const radians = Math.PI / 180, angle = Math.asin(distance / r);
      const latitude = Math.asin(Math.max(-1, Math.min(1, origin.y / r))) / radians;
      const longitude = Math.atan2(origin.x, origin.z) / radians;
      const halfLat = angle / radians;
      const halfLon = Math.abs(latitude) + halfLat >= 90 ? 180 : Math.asin(Math.min(1, Math.sin(angle) / Math.cos(latitude * radians))) / radians;
      const disjoint = supports.every((support) => Math.abs(latitude - support.latitude) > halfLat + support.halfLat + 1e-9 || Math.abs(wrap2(longitude - support.longitude + 180) - 180) > halfLon + support.halfLon + 1e-9);
      return disjoint ? camera : wrapped;
    }
  });
  return wrapped;
}
function requireField(field, label) {
  if (!field || typeof field.sampleHeight !== "function" || typeof field.gpuPacket !== "function") {
    throw TypeError(`${label} relief field`);
  }
}
function withMeshInterestSource(result, overview, primary, camera, radius) {
  if (result === primary) return result;
  return Object.freeze({ ...result, snapshotMeshSource() {
    if ([overview, primary, camera].some((source) => typeof source?.snapshotMeshSource !== "function")) {
      throw TypeError("Relief interests mesh source fields");
    }
    return {
      kind: "interests",
      overview: overview.snapshotMeshSource(),
      primary: primary.snapshotMeshSource(),
      camera: camera.snapshotMeshSource(),
      radius
    };
  } });
}
function requireDetail(detail, label) {
  if (!detail || !Number.isInteger(detail.x) || detail.x < 0 || detail.x >= 72 || !Number.isInteger(detail.y) || detail.y < 1 || detail.y > 33 || detail.size !== FINE_SIZE2 || detail.blendDegrees !== BLEND) {
    throw RangeError(`${label} fine detail`);
  }
}
function requireV1FinePacket(packet, detail, label) {
  if (!(packet instanceof Float32Array) || packet.length < 16) throw RangeError(`${label} GPU packet`);
  if (packet[0] === 2) throw RangeError(`${label} nested v2`);
  const offset = packet[9];
  if (packet[0] !== 1 || packet[1] !== 1 || !Number.isFinite(offset) || offset !== 16 + packet[2] * packet[3] || packet[2] !== packet[3] * 2 || !Number.isInteger(packet[2]) || !Number.isInteger(packet[3]) || packet[2] < 2 || packet[2] > 4320 || packet[3] < 2 || packet[3] > 2160 || packet[4] < -12e3 || packet[5] > 1e4 || packet[4] > packet[5] || packet[6] < 1 || packet[6] > 1e4 || packet.length !== offset + FINE_SIZE2 * FINE_SIZE2 || packet[10] !== FINE_SIZE2 || packet[11] !== detail.x || packet[12] !== detail.y || packet[13] !== BLEND || packet[14] !== 10800 || packet[15] !== 0) {
    throw RangeError(`${label} v1 fine602 packet`);
  }
  for (let i = 0; i < packet.length; i++) {
    if (!Number.isFinite(packet[i])) throw RangeError(`${label} non-finite packet`);
  }
  return offset | 0;
}
function composeReliefInterests(overview, primary, camera, { radius } = {}) {
  if (primary?.pointField) {
    const parent = composeReliefInterests(overview, primary.parentRelief, camera?.parentRelief ?? camera, { radius });
    const actor = parent === primary.parentRelief ? primary : createPointRelief(parent, primary.pointField, { radius });
    const result2 = camera?.pointField ? composePointReliefCamera(actor, camera, { radius }) : actor;
    return withMeshInterestSource(withCameraTraceField(result2, primary, camera, radius), overview, primary, camera, radius);
  }
  if (camera?.pointField) {
    const parent = composeReliefInterests(overview, primary, camera.parentRelief, { radius });
    if (!primary?.detail) return parent;
    requireDetail(primary.detail, "primary");
    const field = camera.pointField;
    const halfLon = (field.width - 1) * Math.abs(field.step[0]) / 2;
    const halfLat = (field.height - 1) * Math.abs(field.step[1]) / 2;
    const lonDelta = Math.abs(wrap2(field.center[0] - (primary.detail.x * 5 - 175) + 180) - 180);
    const latDelta = Math.abs(field.center[1] - (85 - primary.detail.y * 5));
    if (!(lonDelta > 5 + halfLon + 1e-9 || latDelta > 5 + halfLat + 1e-9)) return parent;
    return createPointRelief(parent, field, { radius });
  }
  requireField(primary, "primary");
  const primaryDetail = primary.detail;
  const cameraDetail = camera?.detail;
  if (!primaryDetail || !cameraDetail || primaryDetail.x === cameraDetail.x && primaryDetail.y === cameraDetail.y) {
    return primary;
  }
  requireField(overview, "overview");
  requireField(camera, "camera");
  if (!Number.isFinite(radius) || radius < 1e5) throw RangeError("relief interests radius");
  requireDetail(primaryDetail, "primary");
  requireDetail(cameraDetail, "camera");
  const overviewPacket = overview.gpuPacket(radius);
  const primaryPacket = primary.gpuPacket(radius);
  const cameraPacket = camera.gpuPacket(radius);
  if (!(overviewPacket instanceof Float32Array) || overviewPacket[0] !== 1 || overviewPacket[1] !== 1 || overviewPacket.length !== 16 + overviewPacket[2] * overviewPacket[3] || overviewPacket[4] < -12e3 || overviewPacket[5] > 1e4 || overviewPacket[4] > overviewPacket[5] || overviewPacket[6] < 1 || overviewPacket[6] > 1e4 || overviewPacket.subarray(9, 16).some((value) => value !== 0)) {
    throw RangeError("overview GPU packet");
  }
  for (let i = 0; i < overviewPacket.length; i++) {
    if (!Number.isFinite(overviewPacket[i])) throw RangeError("overview non-finite packet");
  }
  const primaryOffset = requireV1FinePacket(primaryPacket, primaryDetail, "primary");
  const cameraOffset = requireV1FinePacket(cameraPacket, cameraDetail, "camera");
  if (primaryOffset !== cameraOffset || overviewPacket.length !== primaryOffset) {
    throw RangeError("relief interests coarse parent");
  }
  for (const i of [1, 2, 3, 7, 8]) if (primaryPacket[i] !== overviewPacket[i] || cameraPacket[i] !== overviewPacket[i]) throw RangeError("relief interests coarse metadata mismatch");
  for (let i = 16; i < primaryOffset; i++) {
    if (primaryPacket[i] !== cameraPacket[i] || primaryPacket[i] !== overviewPacket[i]) {
      throw RangeError("relief interests coarse mismatch");
    }
  }
  const descriptorOffset = primaryPacket.length;
  const cameraDataOffset = descriptorOffset + 7;
  const packet = new Float32Array(cameraDataOffset + FINE_SIZE2 * FINE_SIZE2);
  packet.set(primaryPacket);
  packet[0] = 2;
  packet[15] = descriptorOffset;
  packet[4] = Math.min(primaryPacket[4], cameraPacket[4]);
  packet[5] = Math.max(primaryPacket[5], cameraPacket[5]);
  packet.set([
    cameraDataOffset,
    FINE_SIZE2,
    cameraDetail.x,
    cameraDetail.y,
    BLEND,
    10800,
    BLEND
  ], descriptorOffset);
  packet.set(cameraPacket.subarray(cameraOffset), cameraDataOffset);
  const overviewMin = overviewPacket[4], overviewMax = overviewPacket[5];
  const cameraMin = cameraPacket[4], cameraMax = cameraPacket[5];
  const hDelta = Math.max(Math.abs(cameraMin - overviewMax), Math.abs(cameraMax - overviewMin));
  const radians = Math.PI / 180;
  const maxLat = Math.max(
    Math.abs(90 - cameraDetail.y * 5),
    Math.abs(90 - (cameraDetail.y + 2) * 5)
  );
  const cosine = Math.cos(maxLat * radians);
  const inner = radius + packet[4];
  const extra = 1.5 * hDelta / (BLEND * radians * inner) * Math.hypot(1 / cosine, 1);
  const bound = Math.fround(Math.max(primaryPacket[6], cameraPacket[6] + extra) * 1.0002);
  if (!(bound >= 1 && bound <= 1e4)) throw RangeError("relief interests trace bound");
  packet[6] = bound;
  const px = primaryDetail.x, py = primaryDetail.y;
  function sampleHeight(lat, lon) {
    const east = wrap2(lon + 180 - px * 5);
    const south = 90 - py * 5 - lat;
    const lonOutside = east <= 10 ? 0 : Math.min(east - 10, 360 - east);
    const latOutside = Math.max(-south, south - 10, 0);
    const mask = smooth(Math.hypot(lonOutside, latOutside) / BLEND);
    const primaryHeight = primary.sampleHeight(lat, lon);
    if (!mask) return primaryHeight;
    return primaryHeight + (camera.sampleHeight(lat, lon) - overview.sampleHeight(lat, lon)) * mask;
  }
  const result = Object.freeze({
    ...primary,
    snapshotMeshSource() {
      if ([overview, primary, camera].some((source) => typeof source.snapshotMeshSource !== "function")) {
        throw TypeError("Relief interests mesh source fields");
      }
      return {
        kind: "interests",
        overview: overview.snapshotMeshSource(),
        primary: primary.snapshotMeshSource(),
        camera: camera.snapshotMeshSource(),
        radius
      };
    },
    cameraDetail: Object.freeze({ ...cameraDetail }),
    sampleHeight,
    gpuPacket(bodyRadius) {
      if (bodyRadius !== radius) throw RangeError("relief interests radius changed");
      return packet.slice();
    }
  });
  return withCameraTraceField(result, primary, camera, radius);
}

// engine/terrain/relief-mesh-source.mjs
var LIMIT = 64 * 1024 * 1024;
function radiusOk(radius) {
  if (typeof radius !== "number" || !Number.isFinite(radius) || radius < 1e5) throw RangeError("Mesh relief source radius");
}
function record(value, fields) {
  if (!value || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) throw TypeError("Mesh relief plain snapshot record");
  const descriptors = Object.getOwnPropertyDescriptors(value);
  if (Reflect.ownKeys(descriptors).length !== fields.length || fields.some((key) => !descriptors[key] || !Object.hasOwn(descriptors[key], "value"))) throw TypeError("Mesh relief snapshot schema/data properties");
  return Object.fromEntries(fields.map((key) => [key, descriptors[key].value]));
}
function copyTree(root, radius) {
  let nodes = 0, payload2 = 0;
  const path = /* @__PURE__ */ new Set();
  function budget(bytes2) {
    payload2 += bytes2;
    if (payload2 >= LIMIT) throw RangeError("Mesh relief snapshot payload budget");
  }
  function bytes(value) {
    if (!(value instanceof Uint8Array) || !(value.buffer instanceof ArrayBuffer)) throw TypeError("Mesh relief snapshot bytes/shared storage");
    budget(value.byteLength);
    return Uint8Array.from(value);
  }
  function visit(value, depth = 0) {
    if (depth > 16 || ++nodes > 128 || path.has(value)) throw RangeError("Mesh relief snapshot depth/tree budget");
    budget(256);
    const kindDescriptor = value && Object.getOwnPropertyDescriptor(value, "kind");
    if (!kindDescriptor || !Object.hasOwn(kindDescriptor, "value")) throw TypeError("Mesh relief snapshot kind");
    const kind = kindDescriptor.value;
    const fields = {
      global: ["kind", "bytes"],
      fine: ["kind", "base", "tiles", "x", "y", "radius"],
      interests: ["kind", "overview", "primary", "camera", "radius"],
      point: ["kind", "parent", "field", "radius"],
      "point-camera": ["kind", "parent", "actor", "camera", "moatCells", "radius"],
      "point-field": ["kind", "bytes", "metadata", "blendCells"]
    }[kind];
    if (!fields) throw TypeError("Mesh relief snapshot kind");
    const input = record(value, fields), out = { ...input };
    if ("radius" in input && input.radius !== radius) throw RangeError("Mesh relief snapshot radius identity");
    path.add(value);
    if (kind === "global" || kind === "point-field") out.bytes = bytes(input.bytes);
    if (kind === "fine") {
      if (!Array.isArray(input.tiles) || input.tiles.length !== 4) throw TypeError("Mesh relief snapshot tile count");
      const tiles = Object.getOwnPropertyDescriptors(input.tiles);
      out.tiles = [0, 1, 2, 3].map((i) => {
        if (!tiles[i] || !Object.hasOwn(tiles[i], "value")) throw TypeError("Mesh relief snapshot tile data");
        return bytes(tiles[i].value);
      });
      out.base = visit(input.base, depth + 1);
    }
    if (kind === "point-field") {
      const metadata = record(input.metadata, ["width", "height", "grid", "dataType", "horizontalCrs", "verticalCrs", "units", "origin", "step"]);
      for (const key of ["origin", "step"]) {
        const array = metadata[key];
        if (!Array.isArray(array) || array.length !== 2) throw TypeError("Mesh relief snapshot point coordinates");
        const parts = Object.getOwnPropertyDescriptors(array);
        if (![0, 1].every((i) => parts[i] && Object.hasOwn(parts[i], "value") && typeof parts[i].value === "number" && Number.isFinite(parts[i].value))) throw TypeError("Mesh relief snapshot point coordinate data");
        metadata[key] = [parts[0].value, parts[1].value];
      }
      out.metadata = metadata;
    }
    for (const key of kind === "interests" ? ["overview", "primary", "camera"] : kind === "point" ? ["parent", "field"] : kind === "point-camera" ? ["parent", "actor", "camera"] : []) out[key] = visit(input[key], depth + 1);
    path.delete(value);
    return out;
  }
  return visit(root);
}
function snapshotMeshReliefSource(relief, { radius } = {}) {
  radiusOk(radius);
  if (relief?.coverage !== "global" || relief.verticalCrs !== 3855 || typeof relief.snapshotMeshSource !== "function") {
    throw TypeError("Canonical mesh relief source required");
  }
  return { schema: 1, kind: "air-mesh-relief", radius, source: copyTree(relief.snapshotMeshSource(), radius) };
}

// engine/terrain/planet-relief-cohorts.mjs
function createPlanetReliefCohorts({ residency, snapshot, cook, prepareGpu } = {}) {
  if (typeof residency?.acquireSource !== "function" || ![snapshot, cook, prepareGpu].every((fn) => typeof fn === "function")) throw TypeError("Planet relief cohort ports");
  let closed = false, sequence = 0;
  const transactions = /* @__PURE__ */ new Set();
  function prepare(packet, { source, radius, refine = [], cells = 16, maxLeaves = 512, signal } = {}) {
    if (closed) throw Error("Planet relief cohorts closed");
    signal?.throwIfAborted();
    if (!source || source.packet !== packet || typeof source.relief?.sampleHeight !== "function" || !Number.isFinite(radius) || radius < 1e5 || !Array.isArray(refine)) throw TypeError("Planet relief cohort source");
    if (sequence >= Number.MAX_SAFE_INTEGER) throw RangeError("Planet relief cohort generation exhausted");
    const input = { source, radius, refine: refine.map((cell) => ({ ...cell })), cells, maxLeaves };
    const generation2 = "planet-source-" + ++sequence, controller = new AbortController();
    let state = "waiting", lease = null, captured = null, scene = null, adoption = null, gpu = null;
    let cpuJob = null, gpuJob = null, disposal = null, failure = null, retired = false, committed = false;
    const abort = () => controller.abort(signal?.reason);
    signal?.addEventListener("abort", abort, { once: true });
    let leaseAbort;
    const check = () => {
      if (closed || retired) throw Error("Planet relief cohort retired");
      controller.signal.throwIfAborted();
      if (state === "error") throw failure;
    };
    function fail(error) {
      if (!retired) {
        failure = error;
        state = "error";
      }
    }
    function unwind() {
      const errors = [];
      try {
        gpu?.rollback();
      } catch (error) {
        errors.push(error);
      }
      try {
        adoption?.rollback();
      } catch (error) {
        errors.push(error);
      }
      committed = false;
      if (errors.length) {
        try {
          lease?.invalidate();
        } catch (error) {
          errors.push(error);
        }
        throw new AggregateError(errors, "Planet relief cohort rollback failed");
      }
    }
    const transaction = Object.freeze({
      isReady() {
        check();
        if (!lease) {
          lease = residency.acquireSource();
          if (!lease) return false;
          leaseAbort = () => controller.abort(lease.signal.reason);
          lease.signal.addEventListener("abort", leaseAbort, { once: true });
          state = "cooking";
          cpuJob = Promise.resolve().then(async () => {
            await lease.whenIdle();
            controller.signal.throwIfAborted();
            captured = await snapshot(source, { radius, signal: controller.signal });
            controller.signal.throwIfAborted();
            scene = await cook({ ...input, source: captured, generation: generation2 }, { signal: controller.signal });
            controller.signal.throwIfAborted();
            if (scene?.generation !== generation2 || scene.radius !== radius) throw TypeError("Planet relief cooked scene identity");
            if (!retired) {
              adoption = lease.prepareAdoption(input, scene, captured);
              state = "cpu-ready";
            }
          }).catch(fail);
        }
        if (state === "cpu-ready") {
          state = "preparing";
          try {
            gpuJob = Promise.resolve(prepareGpu(packet, scene, { signal: controller.signal })).then((value) => {
              gpu = value;
              if (!value || !["commit", "rollback", "dispose"].every((key) => typeof value[key] === "function")) {
                throw TypeError("Planet relief GPU transaction");
              }
              if (!retired) state = "gpu-ready";
            }).catch(fail);
          } catch (error) {
            fail(error);
          }
        }
        check();
        if (state !== "gpu-ready" && !committed) return false;
        if (gpu?.isReady) {
          const ready = gpu.isReady();
          if (typeof ready !== "boolean") throw TypeError("Planet relief GPU readiness");
          return ready;
        }
        return true;
      },
      commit() {
        check();
        if (committed) return;
        if (state !== "gpu-ready" || gpu?.isReady && gpu.isReady() !== true) throw Error("Planet relief cohort not ready");
        try {
          gpu.commit();
          adoption.commit();
          committed = true;
          state = "committed";
        } catch (error) {
          try {
            unwind();
          } catch (rollback) {
            throw new AggregateError([error, rollback], "Planet relief cohort commit failed");
          }
          throw error;
        }
      },
      rollback() {
        check();
        if (committed) {
          unwind();
          state = "gpu-ready";
        }
      },
      dispose() {
        if (disposal) return disposal;
        retired = true;
        controller.abort();
        signal?.removeEventListener("abort", abort);
        disposal = Promise.resolve().then(async () => {
          await cpuJob;
          await gpuJob;
          await gpu?.dispose?.();
          if (leaseAbort) lease.signal.removeEventListener("abort", leaseAbort);
          lease?.dispose();
          transactions.delete(transaction);
        }).catch((error) => {
          disposal = null;
          throw error;
        });
        return disposal;
      },
      status: () => retired ? "retired" : state
    });
    transactions.add(transaction);
    return transaction;
  }
  return Object.freeze({
    prepare,
    getStatus: () => ({ pending: transactions.size, closed }),
    async dispose() {
      closed = true;
      await Promise.all([...transactions].map((value) => value.dispose()));
    }
  });
}

// env/browser/planet-mesh-scene-port.mjs
var cancelled = () => new DOMException("Planet scene demand retired", "AbortError");
function transfers(value, buffers = /* @__PURE__ */ new Set()) {
  if (ArrayBuffer.isView(value)) buffers.add(value.buffer);
  else if (value && typeof value === "object") for (const part of Object.values(value)) transfers(part, buffers);
  return [...buffers];
}
function createPlanetMeshScenePort({ createWorker = () => new Worker(
  new URL(false ? "./planet-mesh-scene-worker.mjs" : "./worker.mjs", import.meta.url),
  { type: "module", name: "air-planet-scene" }
) } = {}) {
  if (typeof createWorker !== "function") throw TypeError("Planet scene worker factory");
  let worker = null, active = null, closed = false, sequence = 0, sourceSequence = 0, resident = null;
  function settle(failure, packet) {
    const job = active;
    active = null;
    if (!job) return;
    if (job.signal?.aborted) {
      job.reject(cancelled());
      return;
    }
    if (failure) {
      job.reject(failure);
      return;
    }
    try {
      const scene = restorePlanetMeshRayScene(packet);
      if (scene.generation !== job.generation || scene.radius !== job.radius) throw Error("Planet scene worker identity");
      job.resolve(scene);
    } catch (error) {
      job.reject(error);
    }
  }
  function retire() {
    const previous = worker;
    worker = null;
    resident = null;
    previous?.terminate();
  }
  function ensure() {
    if (worker) return;
    const instance = createWorker();
    worker = instance;
    instance.addEventListener("message", (event) => {
      if (worker !== instance || event.data?.id !== active?.id) return;
      if (typeof event.data.error === "string") {
        resident = null;
        settle(Error(event.data.error));
      } else settle(null, event.data.scene);
    });
    for (const type of ["error", "messageerror"]) instance.addEventListener(type, (event) => {
      if (worker !== instance) return;
      retire();
      settle(Error("Planet scene worker failed: " + (event.message ?? type)));
    });
  }
  return Object.freeze({
    cook(request, { signal } = {}) {
      if (closed || active) return Promise.reject(Error("Planet scene port unavailable"));
      if (signal?.aborted) return Promise.reject(cancelled());
      return new Promise((resolve, reject) => {
        try {
          ensure();
          if (sequence >= Number.MAX_SAFE_INTEGER || sourceSequence >= Number.MAX_SAFE_INTEGER) throw RangeError("Planet scene worker identity exhausted");
          const changed = resident?.source !== request.source;
          const sourceId = changed ? ++sourceSequence : resident.id;
          const payload2 = { ...request, sourceId };
          if (!changed) delete payload2.source;
          active = { id: ++sequence, generation: request.generation, radius: request.radius, signal, resolve, reject };
          worker.postMessage({ id: active.id, request: payload2 }, changed ? transfers(request.source) : []);
          resident = { source: request.source, id: sourceId };
        } catch (error) {
          active = null;
          resident = null;
          reject(error);
        }
      });
    },
    dispose() {
      if (closed) return;
      closed = true;
      retire();
      const job = active;
      active = null;
      job?.reject(Error("Planet scene port disposed"));
    }
  });
}
function createBrowserPlanetMeshScene({ rhi, createWorker } = {}) {
  const port = createPlanetMeshScenePort({ createWorker });
  const owner = createPlanetMeshSceneResidency({
    snapshot: (source, { radius }) => snapshotMeshReliefSource(source.relief, { radius }),
    cook: port.cook,
    prepareGpu: (scene, options) => rhi.preparePlanetMeshScene(scene, options),
    invalidate: () => rhi.invalidatePlanetMeshScene()
  });
  const cohorts = createPlanetReliefCohorts({
    residency: owner,
    snapshot: (source, { radius }) => snapshotMeshReliefSource(source.relief, { radius }),
    cook: port.cook,
    prepareGpu: (packet, scene, options) => rhi.preparePlanetReliefScene(packet, scene, options)
  });
  let latestDemand = null;
  return Object.freeze({
    ...owner,
    request(input) {
      latestDemand = { ...input, refine: input.refine?.map((cell) => ({ ...cell })) };
      return owner.request(input);
    },
    prepareRelief(packet, options) {
      return cohorts.prepare(packet, { ...options, refine: options.refine ?? latestDemand?.refine ?? [] });
    },
    dispose() {
      port.dispose();
      const cleanup = cohorts.dispose();
      return Promise.all([cleanup, owner.dispose()]);
    }
  });
}

// engine/terrain/initial-relief-publication.mjs
function createInitialReliefPublication({ prepare, onPublished, onError }) {
  let payload2 = null, transaction = null, state = "empty", closed = false;
  const jobs = /* @__PURE__ */ new Set(), cleanupErrors = [];
  const track = (promise) => {
    const job = Promise.resolve(promise).catch((error) => cleanupErrors.push(error));
    jobs.add(job);
    job.finally(() => jobs.delete(job));
  };
  const release = (value) => {
    try {
      track(value?.dispose());
    } catch (error) {
      cleanupErrors.push(error);
    }
  };
  const fail = (error) => {
    state = "error";
    if (!closed) onError(error);
  };
  const accept = (value) => {
    if (closed) {
      release(value);
      return;
    }
    if (typeof value?.commit !== "function" || typeof value?.dispose !== "function") {
      release(value);
      fail(new TypeError("Initial relief transaction"));
      return;
    }
    transaction = value;
    state = "prepared";
  };
  return Object.freeze({
    stage(value) {
      if (closed) return false;
      if (state !== "empty") throw Error("Initial relief already staged");
      payload2 = value;
      state = "queued";
      return true;
    },
    publish() {
      if (closed || !["queued", "prepared"].includes(state)) return false;
      if (state === "queued") {
        state = "preparing";
        try {
          const result = prepare(payload2.packet, { source: payload2 });
          if (result && typeof result.then === "function") {
            track(Promise.resolve(result).then(accept, (error) => {
              if (!closed) fail(error);
            }));
            return false;
          }
          accept(result);
        } catch (error) {
          fail(error);
          return false;
        }
      }
      if (closed || state !== "prepared") return false;
      const value = transaction;
      try {
        if (value.isReady) {
          const ready = value.isReady();
          if (typeof ready !== "boolean") throw TypeError("Initial relief readiness");
          if (closed || transaction !== value) return false;
          if (!ready) return false;
        }
        value.commit();
        state = "published";
      } catch (error) {
        try {
          value.rollback?.();
        } catch (rollback) {
          error = new AggregateError([error, rollback], "Initial relief rollback");
        }
        transaction = null;
        release(value);
        fail(error);
        return false;
      }
      transaction = null;
      release(value);
      try {
        onPublished(payload2);
      } catch (error) {
        onError(error);
      }
      payload2 = null;
      return true;
    },
    status() {
      return closed ? "closed" : state;
    },
    dispose() {
      if (closed) return;
      closed = true;
      payload2 = null;
      release(transaction);
      transaction = null;
    },
    async whenIdle() {
      while (jobs.size) await Promise.all([...jobs]);
      if (cleanupErrors.length) throw new AggregateError(cleanupErrors, "Initial relief cleanup");
    }
  });
}

// engine/terrain/point-relief-demand.mjs
var POINT_RELIEF_REGION_SIZE = 513;
function pointReliefRegion(x, y) {
  if (!Number.isInteger(x) || x < 0 || x >= 5760 || !Number.isInteger(y) || y < 81 || y > 2798) {
    throw RangeError("Point relief region address");
  }
  return Object.freeze({
    x,
    y,
    latitude: 90 - (y + 0.5) / 16,
    longitude: -180 + (x + 0.5) / 16,
    key: `terrain/16/${x}/${y}`,
    file: `regions/16/${x}/${y}.bin`,
    width: POINT_RELIEF_REGION_SIZE,
    height: POINT_RELIEF_REGION_SIZE,
    resolution: 30
  });
}
function pointReliefPlan(latitude, longitude, current = null) {
  if (![latitude, longitude].every(Number.isFinite) || Math.abs(latitude) > 90) {
    throw RangeError("Point relief demand coordinates");
  }
  const reduced = longitude % 360;
  const lon = reduced < -180 ? reduced + 360 : reduced >= 180 ? reduced - 360 : reduced;
  if (current) {
    const previous = pointReliefRegion(current.x, current.y);
    const delta = (lon - previous.longitude + 540) % 360 - 180;
    if (Math.abs(latitude - previous.latitude) <= 0.6 / 16 && Math.abs(delta) <= 0.6 / 16) return previous;
  }
  const x = Math.floor((lon + 180) * 16), y = Math.floor((90 - latitude) * 16);
  return y < 81 || y > 2798 ? null : pointReliefRegion(x, y);
}

// engine/terrain/relief-camera-residency.mjs
var keyOf = (detail) => detail ? `${detail.x}/${detail.y}` : null;
function createReliefCameraResidency({
  initial,
  radius,
  load,
  disposeLoader,
  retryLoader,
  pointDetail = !!initial.relief.pointField,
  protectPrimary = true
}) {
  if (typeof pointDetail !== "boolean") throw TypeError("Camera point relief policy");
  if (typeof protectPrimary !== "boolean") throw TypeError("Camera primary protection policy");
  let primary = initial, residentKey = null, desiredKey = null;
  let loading = null, pending = null, ready = null;
  let generation2 = 0, disposed = false, error = null, failedKey;
  let residentField = initial.relief, previousPoint = null;
  let viewSurface = initial;
  let preparing = null;
  const preparationJobs = /* @__PURE__ */ new Set(), cleanupFailures = [];
  const current = (candidate) => !disposed && ready === candidate && candidate.primary === primary && candidate.generation === generation2 && candidate.key === desiredKey;
  function track(promise) {
    const job = Promise.resolve(promise).catch((failure) => {
      cleanupFailures.push(failure);
    }).finally(() => preparationJobs.delete(job));
    preparationJobs.add(job);
  }
  function release(job) {
    const transaction = job.transaction;
    job.transaction = null;
    return transaction?.dispose?.();
  }
  function retirePreparation() {
    const job = preparing;
    preparing = null;
    if (!job) return;
    job.controller.abort();
    try {
      const cleanup = release(job);
      if (cleanup && typeof cleanup.then === "function") track(cleanup);
    } catch (failure) {
      cleanupFailures.push(failure);
    }
  }
  function preparationFailed(job, failure) {
    if (current(job.candidate)) {
      error = String(failure?.message || failure);
      failedKey = job.candidate.key;
      ready = null;
    }
    if (preparing === job) preparing = null;
  }
  function invalidate() {
    generation2++;
    loading?.controller.abort();
    pending = null;
    ready = null;
    retirePreparation();
    error = null;
    failedKey = void 0;
  }
  function start() {
    if (disposed || loading || !pending) return;
    const job = pending;
    pending = null;
    loading = job;
    Promise.resolve().then(async () => {
      try {
        const field = await load(job.primary.overview, {
          ...job.geo,
          radius,
          signal: job.controller.signal
        });
        job.controller.signal.throwIfAborted();
        if (disposed || job.generation !== generation2) return;
        const composed = protectPrimary ? composeReliefInterests(
          job.primary.overview,
          job.primary.relief,
          field,
          { radius }
        ) : field;
        ready = {
          key: job.key,
          primary: job.primary,
          generation: job.generation,
          field: composed,
          packet: composed.gpuPacket(radius)
        };
      } catch (failure) {
        if (!disposed && job.generation === generation2 && !job.controller.signal.aborted) {
          error = String(failure?.message || failure);
          failedKey = job.key;
        }
      } finally {
        if (loading === job) loading = null;
        start();
      }
    });
  }
  return Object.freeze({
    request({ primary: next, lat, lon, distance = 0, metresPerPixel = null }) {
      if (disposed) throw Error("Camera relief residency disposed");
      if (next !== primary) {
        invalidate();
        primary = next;
        residentField = next.relief;
        viewSurface = next;
        previousPoint = null;
        residentKey = null;
        desiredKey = null;
      }
      const plan = fineReliefPlan(lat, lon);
      if (!Number.isFinite(distance) || distance < 0) throw RangeError("Camera relief view distance");
      if (metresPerPixel !== null && !(Number.isFinite(metresPerPixel) && metresPerPixel >= 0)) throw RangeError("Camera relief pixel footprint");
      const pointVisible = metresPerPixel === null ? distance <= 5e4 : metresPerPixel <= (previousPoint ? 36 : 30);
      const point = pointDetail && pointVisible ? pointReliefPlan(lat, lon, previousPoint) : null;
      previousPoint = point;
      const fineKey = (!protectPrimary || primary.relief.detail) && keyOf(plan) !== keyOf(primary.relief.detail) ? keyOf(plan) : null;
      const pointKey = point && point.key !== primary.relief.pointRegion?.key ? point.key : null;
      const key = pointKey ? `${fineKey ?? "actor"}|${pointKey}` : fineKey;
      desiredKey = key;
      if (key === residentKey) {
        if (pending || ready || preparing || loading && !loading.controller.signal.aborted) invalidate();
        return "resident";
      }
      if (ready?.key === key) return "ready";
      if (pending?.key === key || loading?.key === key && !loading.controller.signal.aborted) return "loading";
      if (failedKey === key) return "failed";
      invalidate();
      if (key === null) {
        ready = { key, primary, generation: generation2, field: primary.relief, packet: primary.packet, source: primary };
        return "ready";
      }
      pending = { key, primary, geo: { lat, lon, point: pointKey ? point : null }, generation: generation2, controller: new AbortController() };
      start();
      return "loading";
    },
    publish(prepareGpu) {
      if (disposed || !ready) return false;
      const candidate = ready;
      if (!current(candidate)) {
        ready = null;
        retirePreparation();
        return false;
      }
      if (preparing && preparing.candidate !== candidate) retirePreparation();
      if (preparing?.stage === "preparing") return false;
      const job = preparing ?? { candidate, controller: new AbortController(), stage: "preparing", transaction: null };
      let transaction;
      try {
        if (preparing?.stage === "prepared") {
          transaction = job.transaction;
          job.transaction = null;
          preparing = null;
        } else {
          preparing = job;
          candidate.source ??= Object.freeze({ relief: candidate.field, packet: candidate.packet });
          transaction = prepareGpu(candidate.packet, { signal: job.controller.signal, source: candidate.source });
          if (transaction && typeof transaction.then === "function") {
            track(Promise.resolve(transaction).then((value) => {
              job.transaction = value;
              if (preparing !== job || !current(candidate)) return release(job);
              if (typeof value?.commit !== "function") {
                preparationFailed(job, new TypeError("Camera relief preparation transaction"));
                return release(job);
              }
              job.stage = "prepared";
            }, (failure) => preparationFailed(job, failure)));
            transaction = null;
            return false;
          }
          if (preparing === job) preparing = null;
        }
        if (!current(candidate) || job.controller.signal.aborted) return false;
        if (transaction?.isReady) {
          const readyToCommit = transaction.isReady();
          if (typeof readyToCommit !== "boolean") throw TypeError("Camera relief transaction readiness must be boolean");
          if (!current(candidate) || job.controller.signal.aborted) return false;
          if (!readyToCommit) {
            job.transaction = transaction;
            job.stage = "prepared";
            preparing = job;
            transaction = null;
            return false;
          }
        }
        transaction.commit();
        residentKey = candidate.key;
        residentField = candidate.field;
        ready = null;
        error = null;
        viewSurface = candidate.source;
        return true;
      } catch (failure) {
        if (preparing === job) preparing = null;
        try {
          transaction?.rollback();
        } catch (rollback) {
          throw new AggregateError([failure, rollback], "Camera relief rollback failed");
        }
        preparationFailed(job, failure);
        return false;
      } finally {
        const cleanup = transaction?.dispose();
        if (cleanup && typeof cleanup.then === "function") track(cleanup);
      }
    },
    retry() {
      if (disposed) throw Error("Camera relief residency disposed");
      retryLoader?.();
      error = null;
      failedKey = void 0;
    },
    pointFrames(frame) {
      return residentField.pointFrames?.(frame) ?? null;
    },
    viewSurface() {
      return viewSurface;
    },
    stats() {
      const cameraPoint = residentField.cameraPointField ?? (residentField.pointField !== primary.relief.pointField ? residentField.pointField : null);
      return {
        residentKey,
        desiredKey,
        loadingKey: loading?.key ?? null,
        readyKey: ready?.key ?? null,
        generation: generation2,
        error,
        disposed,
        preparingKey: preparing?.stage === "preparing" ? preparing.candidate.key : null,
        preparedKey: preparing?.stage === "prepared" ? preparing.candidate.key : null,
        preparationStage: preparing?.stage ?? "idle",
        cleanupError: cleanupFailures.length ? String(cleanupFailures[0]?.message || cleanupFailures[0]) : null,
        primaryPointActive: !!primary.relief.pointField,
        cameraPointActive: !!cameraPoint,
        cameraPointCenter: cameraPoint ? [...cameraPoint.center] : null
      };
    },
    async whenIdle() {
      while (preparationJobs.size) await Promise.all([...preparationJobs]);
      if (cleanupFailures.length) throw new AggregateError(cleanupFailures, "Camera relief preparation cleanup failed");
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      invalidate();
      disposeLoader?.();
    }
  });
}
export {
  createBrowserPlanetMeshScene,
  createInitialReliefPublication,
  createPlanetMeshAggregateResource,
  createPlanetMeshRayScene,
  createPlanetMeshSceneResidency,
  createReliefCameraResidency,
  decodeGlobalRelief,
  encodeGlobalRelief
};
