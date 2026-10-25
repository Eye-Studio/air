(function () {
  function shouldPresent({now, lastPresented, visible, focused, immersive = false, qa = false}) {
    if (!Number.isFinite(now) || !Number.isFinite(lastPresented) || now < 0 || lastPresented < 0) {
      throw new RangeError('Frame demand requires finite nonnegative timestamps');
    }
    if ([visible, focused, immersive, qa].some(value => typeof value !== 'boolean')) {
      throw new TypeError('Frame demand visibility and presentation flags must be boolean');
    }
    if (immersive || qa || (visible && focused) || lastPresented === 0 || now < lastPresented) return true;
    return now - lastPresented >= (visible ? 200 : 1000);
  }
  window.EngineFrameDemand = {shouldPresent};
})();
