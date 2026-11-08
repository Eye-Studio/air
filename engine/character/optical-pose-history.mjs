import { CHARACTER_PREVIOUS_GEOMETRY_ABI as abi, createCharacterPreviousGeometry } from './previous-geometry.mjs';

function object(value, allowed, required = []) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Reflect.ownKeys(value).some(k => !allowed.includes(k)) || !required.every(k => Object.hasOwn(value, k)))
    throw TypeError('Invalid optical pose options');
}
function finiteF32(value, length, name) {
  if (!(value instanceof Float32Array) || value.buffer instanceof SharedArrayBuffer || value.length !== length
    || !value.every(Number.isFinite)) throw TypeError(`Finite nonshared optical ${name} required`);
}

/** CPU presented-pose ownership only; no submission or generation attestation.
 * Ticket typed arrays are borrowed upload storage, not frozen contents. Upload
 * while pending, before commit/discard/reset/Off or another snapshot. GPU packet
 * fencing and per-view camera/origin epochs remain the caller's responsibility.
 * Topology is retained as copied JS metadata; bytes report typed payload only. */
export function createCharacterOpticalPoseHistory(options = {}) {
  object(options, ['indices', 'vertexCount', 'maxRetainedBytes'], ['indices', 'vertexCount']);
  const { indices, vertexCount, maxRetainedBytes = 8 * 1024 ** 2 } = options;
  if (!Number.isInteger(vertexCount) || vertexCount < 1 || vertexCount > abi.maxVertices)
    throw RangeError('Optical pose vertex count');
  if (!(indices instanceof Uint16Array || indices instanceof Uint32Array) || indices.buffer instanceof SharedArrayBuffer)
    throw TypeError('Nonshared indexed optical topology required');
  if (!indices.length || indices.length % 3 || indices.length / 3 > abi.maxTriangles
    || !indices.every(i => i < vertexCount)) throw RangeError('Optical pose topology bounds');
  if (!Number.isSafeInteger(maxRetainedBytes) || maxRetainedBytes < 1) throw RangeError('Optical pose byte budget');
  const triangleCount = indices.length / 3, positionLength = vertexCount * 3;
  const packetBytes = abi.headerWords * 4 + positionLength * 4 + indices.length * 4;
  const payloadBytes = packetBytes + 3 * positionLength * 4 + 2 * 64 + 2 * 24;
  if (packetBytes > abi.maxBytes) throw RangeError('Optical previous geometry packet limit');
  const topology = Array.from(indices);
  let pool, pending, enabled = false, closed = false, presentedSlot = -1, lastGeneration = 0;
  const live = () => { if (closed) throw Error('Optical pose history disposed'); };
  function reset() { live(); pending = null; presentedSlot = -1; }
  function prepare(input = {}) {
    live(); object(input, ['enabled']); const { enabled: next = false } = input;
    if (typeof next !== 'boolean') throw TypeError('Explicit optical pose demand required');
    if (!next) { pending = null; presentedSlot = -1; enabled = false; pool = undefined; return false; }
    if (pool) { enabled = true; return true; }
    if (payloadBytes > maxRetainedBytes) throw RangeError('Optical pose retained-byte budget');
    const packet = createCharacterPreviousGeometry({ indices: Uint32Array.from(topology), vertexCount });
    const slots = Array.from({ length: 2 }, () => ({ positions: new Float32Array(positionLength),
      model: new Float32Array(16), origin: new Float64Array(3) }));
    pool = { packet, slots, world: new Float32Array(positionLength) }; enabled = true; return true;
  }
  function snapshot(input = {}) {
    live(); if (!enabled || !pool) throw Error('Optical pose history is not enabled');
    if (pending) throw Error('Optical pose ticket already pending');
    const keys = ['positions', 'modelMatrix', 'renderOrigin', 'generation']; object(input, keys, keys);
    const { positions, modelMatrix, renderOrigin, generation } = input;
    finiteF32(positions, positionLength, 'positions'); finiteF32(modelMatrix, 16, 'matrix');
    if (modelMatrix[3] !== 0 || modelMatrix[7] !== 0 || modelMatrix[11] !== 0 || modelMatrix[15] !== 1)
      throw RangeError('Affine optical pose matrix required');
    object(renderOrigin, ['x', 'y', 'z'], ['x', 'y', 'z']);
    const origin = [renderOrigin.x, renderOrigin.y, renderOrigin.z];
    if (!origin.every(Number.isFinite)) throw TypeError('Finite optical render origin required');
    if (!Number.isInteger(generation) || generation < 1 || generation > 0xfffffffe || generation <= lastGeneration)
      throw RangeError('Optical presented generations must increase through 0xfffffffe');
    const previousValid = presentedSlot >= 0 && lastGeneration === generation - 1;
    const previous = previousValid ? pool.slots[presentedSlot] : { positions, model: modelMatrix, origin };
    // A valid old pose must not hide an invalid CURRENT root/skin. The ordinary
    // refit validates independently, but snapshot publication must fail first.
    if (previousValid) for (let i = 0; i < positionLength; i += 3) {
      const x = positions[i], y = positions[i + 1], z = positions[i + 2];
      for (let axis = 0; axis < 3; axis++) if (!Number.isFinite(Math.fround(modelMatrix[12 + axis]
        + modelMatrix[axis] * x + modelMatrix[4 + axis] * y + modelMatrix[8 + axis] * z)))
        throw RangeError('Current optical posed world positions overflow F32');
    }
    const m = previous.model, old = previous.positions;
    const delta = previous.origin.map((v, i) => v - origin[i]);
    // Match CPU shadow-BVH association: translation FIRST. Rebase in binary64,
    // then store once through Float32Array. Never apply the CURRENT root model
    // to the prior local skin, which would erase actor translation/rotation.
    for (let i = 0; i < positionLength; i += 3) {
      const x = old[i], y = old[i + 1], z = old[i + 2];
      pool.world[i] = (m[12] + m[0] * x + m[4] * y + m[8] * z) + delta[0];
      pool.world[i + 1] = (m[13] + m[1] * x + m[5] * y + m[9] * z) + delta[1];
      pool.world[i + 2] = (m[14] + m[2] * x + m[6] * y + m[10] * z) + delta[2];
      if (!Number.isFinite(pool.world[i]) || !Number.isFinite(pool.world[i + 1]) || !Number.isFinite(pool.world[i + 2]))
        throw RangeError('Optical posed world positions overflow F32');
    }
    const write = presentedSlot === 0 ? 1 : 0, slot = pool.slots[write];
    slot.positions.set(positions); slot.model.set(modelMatrix); slot.origin.set(origin);
    pool.packet.update({ positions: pool.world, poseGeneration: generation - 1 });
    let ticket;
    const requirePending = () => { live(); if (pending !== ticket) throw Error('Optical pose ticket is stale or already completed'); };
    ticket = Object.freeze({ currentPositions: slot.positions, currentModelMatrix: slot.model,
      currentRenderOrigin: Object.freeze({ x: origin[0], y: origin[1], z: origin[2] }),
      previousGeometry: pool.packet, previousValid, previousGeneration: generation - 1, generation,
      commit() { requirePending(); presentedSlot = write; lastGeneration = generation; pending = null; },
      discard() { requirePending(); pending = null; } });
    pending = ticket; return ticket;
  }
  function dispose() { if (closed) return; pending = null; pool = undefined; presentedSlot = -1; enabled = false; closed = true; }
  return Object.freeze({ prepare, snapshot, reset, dispose, getStatus: () => Object.freeze({ enabled, pending: !!pending, closed,
    lastGeneration, bytes: pool ? payloadBytes : 0, maxRetainedBytes, vertexCount, triangleCount }) });
}
