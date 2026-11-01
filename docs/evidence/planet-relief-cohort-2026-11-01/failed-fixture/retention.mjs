// engine/geometry/cube-sphere.mjs
var CUBE_FACES = Object.freeze(["px", "nx", "py", "ny", "pz", "nz"]);

// engine/terrain/planet-mesh-scene-residency.mjs
function createPlanetMeshSceneResidency({ snapshot, cook, prepareGpu, invalidate } = {}) {
  if (![snapshot, cook, prepareGpu, invalidate].every((fn) => typeof fn === "function")) throw TypeError("Planet mesh scene ports");
  let closed = false, desired = null, pending = null, running = null, ready = null, preparing = null;
  let active = null, sequence = 0, failed = false, error = null, disposal = null;
  let sourceSnapshot = null;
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
  function request({ source, radius, refine = [], cells = 16, maxLeaves = 512 } = {}) {
    if (closed) throw Error("Planet mesh scene residency closed");
    if (!source || typeof source !== "object" || !Number.isFinite(radius) || radius < 1e5 || !Array.isArray(refine) || refine.length > 4 || !Number.isInteger(cells) || cells < 2 || cells > 128 || cells & cells - 1 || !Number.isInteger(maxLeaves) || maxLeaves < 6 || maxLeaves > 512) throw TypeError("Planet mesh scene demand");
    const addresses = refine.map((cell) => {
      const result = Object.fromEntries(["face", "level", "x", "y"].map((key2) => [key2, cell?.[key2]]));
      if (!CUBE_FACES.includes(result.face) || !Number.isInteger(result.level) || result.level < 0 || result.level > 23 || ![result.x, result.y].every((n) => Number.isInteger(n) && n >= 0 && n < 2 ** result.level)) {
        throw RangeError("Planet mesh scene refinement");
      }
      return Object.freeze(result);
    });
    const key = JSON.stringify([radius, cells, maxLeaves, addresses]);
    if (desired?.source === source && desired.key === key) return false;
    if (sequence >= Number.MAX_SAFE_INTEGER) throw RangeError("Planet mesh scene demand exhausted");
    const sourceChanged = desired?.source !== source || desired.radius !== radius;
    if (sourceChanged) {
      invalidate();
      active = null;
    }
    const demand = Object.freeze({
      source,
      radius,
      refine: Object.freeze(addresses),
      cells,
      maxLeaves,
      key,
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
    if (closed || failed || !ready || !current(ready.demand)) return false;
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
  return Object.freeze({
    request,
    publish,
    whenIdle,
    retry() {
      if (closed || !failed || !desired || running || preparing) return false;
      failed = false;
      error = null;
      sourceSnapshot = null;
      pending = desired;
      start();
      return true;
    },
    getStatus: () => Object.freeze({
      state: closed ? "closed" : failed ? "error" : active === desired && active ? "active" : ready && !preparing ? "ready" : running || pending || preparing ? "preparing" : "idle",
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
export {
  createPlanetMeshAggregateResource,
  createPlanetMeshRayScene,
  createPlanetMeshSceneResidency
};
