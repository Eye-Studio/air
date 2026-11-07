function snapshot({ enabled = true, mode, apertureDiameter, focusDistance, fov, rect } = {}) {
  if (typeof enabled !== 'boolean' || !Number.isInteger(mode) || mode < 0 || mode > 3 ||
      !Number.isFinite(apertureDiameter) || apertureDiameter < 0 || !Number.isFinite(Math.fround(apertureDiameter)))
    throw RangeError('Invalid DOF optical history policy');
  const aperture = Math.fround(apertureDiameter);
  if (!enabled || mode === 0 || aperture <= 0.0001) return Object.freeze([false]);
  if (!Number.isFinite(focusDistance) || !(Math.fround(focusDistance) > 0) || !Number.isFinite(Math.fround(focusDistance)) ||
      !Number.isFinite(fov) || !(Math.fround(fov) > 0) || !(Math.fround(fov) < 180) ||
      !Array.isArray(rect) || rect.length !== 4) throw RangeError('Invalid DOF optical history snapshot');
  for (let i = 0; i < 4; i++) if (!Object.hasOwn(rect, i) || !Number.isSafeInteger(rect[i]) ||
      rect[i] < (i < 2 ? 0 : 1) || rect[i] > 65535) throw RangeError('Invalid DOF source view rectangle');
  // Both shader FOV and the separately packed owner tangent affect the image.
  const scale = Math.fround(Math.tan(fov * Math.PI / 360));
  if (!(scale > 0) || !Number.isFinite(scale)) throw RangeError('Invalid DOF optical history FOV scale');
  return Object.freeze([true, mode, aperture, Math.fround(focusDistance), Math.fround(fov), scale, ...rect]);
}

/** Pure transactional view history. Generated/discarded frames never advance it. */
export function createDofHistoryGuard() {
  let committed = new Map(), pending = null, real = false;
  const requireFrame = () => { if (!pending) throw Error('DOF history frame not open'); };
  return Object.freeze({
    beginFrame({ realFrame = true } = {}) {
      if (pending) throw Error('DOF history frame already open');
      if (typeof realFrame !== 'boolean') throw TypeError('DOF history realFrame must be boolean');
      pending = new Map(); real = realFrame;
    },
    observeView(key, optics) {
      requireFrame();
      if (!real) return false;
      if (!((typeof key === 'string' && key.length) || (Number.isSafeInteger(key) && key >= 0)))
        throw TypeError('Invalid DOF history view key');
      if (pending.has(key)) throw Error('DOF history view observed twice');
      const next = snapshot(optics), previous = committed.get(key);
      pending.set(key, next);
      if (!previous) return next[0];
      return next.length !== previous.length || next.some((value, i) => value !== previous[i]);
    },
    afterSubmit() { requireFrame(); if (real) committed = pending; pending = null; },
    discardFrame() { requireFrame(); pending = null; },
    clear() { committed.clear(); pending?.clear(); },
    get frameOpen() { return pending !== null; },
  });
}
