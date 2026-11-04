(function () {
  const vector = v => v && ['x', 'y', 'z'].every(k => typeof v[k] === 'number' && Number.isFinite(v[k]));
  const copy = v => Object.freeze({ x: v.x, y: v.y, z: v.z });
  const error = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

  function offsetRadialHeight(height, bodyVector, offset) {
    if (!Number.isFinite(height) || !vector(bodyVector) || !vector(offset)) throw RangeError('Radial view offset');
    const r = Math.hypot(bodyVector.x, bodyVector.y, bodyVector.z);
    if (!(r > 0) || !Number.isFinite(r)) throw RangeError('Radial view origin');
    const up = { x: bodyVector.x / r, y: bodyVector.y / r, z: bodyVector.z / r };
    const projected = up.x * offset.x + up.y * offset.y + up.z * offset.z;
    const delta = (2 * projected + (offset.x ** 2 + offset.y ** 2 + offset.z ** 2) / r)
      / (Math.hypot(up.x + offset.x / r, up.y + offset.y / r, up.z + offset.z / r) + 1);
    if (!Number.isFinite(height + delta)) throw RangeError('Radial view overflow');
    return height + delta;
  }

  function createOwner({ getSourceState, maxSlots = 3 } = {}) {
    if (typeof getSourceState !== 'function' || !Number.isInteger(maxSlots) || maxSlots < 1 || maxSlots > 16) {
      throw TypeError('Relief world-frame owner configuration');
    }
    let serial = 0, ordinal = 0, phase = 'inactive', closed = false, reason = 'no-frame';
    const slots = new Map(), tickets = new WeakMap();
    const source = () => { try { return getSourceState(); } catch { return null; } };
    function invalidate(why = 'invalidated') { slots.clear(); phase = 'inactive'; reason = why; }
    function prepare({ slot, cpu, packed, viewOrdinal } = {}) {
      if (!Number.isInteger(slot) || slot < 0 || slot >= maxSlots) { invalidate('invalid-view-slot'); return null; }
      slots.delete(slot);
      if (closed || phase !== 'encoding') return null;
      const state = source();
      if (!state?.usable || !state.enabled) { reason = 'source-unavailable'; return null; }
      for (const input of [cpu, packed]) {
        if (!input || !vector(input.camera) || !vector(input.bodyCenter) || !vector(input.renderOrigin)
          || !Number.isFinite(input.cameraHeight) || !Number.isFinite(input.radius)) { reason = 'nonfinite-world-frame'; return null; }
      }
      if (cpu.radius < 100000 || cpu.radius + cpu.cameraHeight <= cpu.radius * .5) {
        reason = 'radial-domain'; return null;
      }
      const body = { x: cpu.camera.x - cpu.bodyCenter.x, y: cpu.camera.y - cpu.bodyCenter.y, z: cpu.camera.z - cpu.bodyCenter.z };
      const radius = Math.hypot(body.x, body.y, body.z);
      const consistency = Math.abs(radius - cpu.radius - cpu.cameraHeight);
      if (!Number.isFinite(radius) || consistency > 64 * Number.EPSILON * Math.max(1, radius, cpu.radius)) {
        reason = 'camera-height-mismatch'; return null;
      }
      const snapshot = input => Object.freeze({ camera: copy(input.camera), bodyCenter: copy(input.bodyCenter),
        renderOrigin: copy(input.renderOrigin), cameraHeight: input.cameraHeight, radius: input.radius });
      if (viewOrdinal !== undefined && (!Number.isSafeInteger(viewOrdinal) || viewOrdinal < 0)) return null;
      const record = Object.freeze({ model: 'relief-world-frame-v1', frameSerial: serial, viewOrdinal: viewOrdinal ?? ordinal++, slot,
        sourceState: state, cpu: snapshot(cpu), packed: snapshot(packed),
        hostQuantization: Object.freeze({ cameraM: error(cpu.camera, packed.camera),
          bodyCenterM: error(cpu.bodyCenter, packed.bodyCenter), renderOriginM: error(cpu.renderOrigin, packed.renderOrigin),
          cameraHeightM: Math.abs(cpu.cameraHeight - packed.cameraHeight), radiusM: Math.abs(cpu.radius - packed.radius) }),
        rootAdmitted: false, gpuErrorCertified: false, queryRadialErrorM: null,
        queryLatitudeErrorDeg: null, queryLongitudeErrorDeg: null, fallbackReason: 'world-query-error-contract-unavailable' });
      const ticket = Object.freeze({}); tickets.set(ticket, record); slots.set(slot, ticket); return ticket;
    }
    function current(record, submitted = true) {
      return !closed && record?.frameSerial === serial && slots.get(record.slot) === record
        && record.sourceState === source() && record.sourceState.usable
        && (phase === 'submitted' || !submitted && phase === 'encoding');
    }
    return Object.freeze({
      beginFrame() { invalidate('new-frame'); if (!closed) { serial++; ordinal = 0; phase = 'encoding'; } },
      invalidate,
      prepare,
      publish(ticket) {
        const record = tickets.get(ticket);
        if (!record || closed || phase !== 'encoding' || record.frameSerial !== serial
          || slots.get(record.slot) !== ticket || record.sourceState !== source()) return false;
        slots.set(record.slot, record); reason = null; return true;
      },
      reject(slot) { slots.delete(slot); reason = 'uniform-write-failed'; },
      submit() { if (!closed && phase === 'encoding') phase = 'submitted'; },
      get(slot, { submitted = true } = {}) { const record = slots.get(slot); return current(record, submitted) ? record : null; },
      isCurrent(record, { submitted = true } = {}) { return current(record, submitted); },
      getStatus() { return Object.freeze({ frameSerial: serial, phase, reason, closed }); },
      close(why = 'closed') { closed = true; invalidate(why); },
    });
  }
  const root = typeof window === 'undefined' ? globalThis : window;
  root.EngineReliefWorldFrame = Object.freeze({ createOwner, offsetRadialHeight });
})();
