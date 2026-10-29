/** Bounded glass host lifetime: abort, live owners, serialized teardown. */

export function isGlassHostAbortError(error) {
  return error?.name === 'AbortError' || error?.code === 20;
}

export function beginGlassPointerActivity(pointers, button, pointerId) {
  if (button !== 0 && button !== 2) return false;
  clearGlassPointerActivity(pointers);
  pointers.pointerId = pointerId;
  pointers.primary.dragging = button === 0;
  pointers.alternate.dragging = button === 2;
  return true;
}

export function releaseGlassPointerButton(pointers, button, pointerId) {
  if (pointerId !== undefined && pointers.pointerId !== pointerId) return;
  if (button === 0) {
    pointers.primary.dragging = false;
    pointers.primary.dx = pointers.primary.dy = 0;
  } else if (button === 2) {
    pointers.alternate.dragging = false;
    pointers.alternate.dx = pointers.alternate.dy = 0;
  }
  if (!pointers.primary.dragging && !pointers.alternate.dragging) pointers.pointerId = null;
}

export function clearGlassPointerActivity(pointers) {
  pointers.primary.dragging = false;
  pointers.alternate.dragging = false;
  pointers.primary.dx = pointers.primary.dy = 0;
  pointers.alternate.dx = pointers.alternate.dy = 0;
  pointers.wheel = 0;
  pointers.pointerId = null;
}

/** Dispose live owners after map idle; rejected fences still retire the device. */
export async function disposeGlassHostOwners(owners) {
  const bag = owners ?? {};
  if (bag.mapIdle) await Promise.resolve(bag.mapIdle).catch(() => {});
  try {
    await Promise.allSettled([
      Promise.resolve().then(() => bag.renderer?.dispose?.()),
      Promise.resolve().then(() => bag.runtime?.dispose?.()),
    ]);
  } finally {
    try { bag.context?.unconfigure?.(); } catch { /* owned context only */ }
    try { bag.readback?.destroy?.(); } catch { /* already gone */ }
    try { bag.device?.destroy?.(); } catch { /* already gone */ }
  }
}

export function createGlassHostLifetime(options = {}) {
  const controller = options.controller ?? new AbortController();
  const owners = { device: null, runtime: null, renderer: null, readback: null, context: null, mapIdle: Promise.resolve() };
  let stopped = false;
  let initSettled = false;
  let resolveInit;
  const initGate = new Promise(resolve => { resolveInit = resolve; });
  let pending = Promise.resolve();
  let retirement = null;
  let bfcacheStopped = false;

  function own(partial) {
    Object.assign(owners, partial);
    return owners;
  }

  function throwIfStopped() {
    if (stopped || controller.signal.aborted) {
      const reason = controller.signal.reason;
      if (reason instanceof Error) throw reason;
      const error = new Error(reason != null ? String(reason) : 'glass host stopped');
      error.name = 'AbortError';
      throw error;
    }
  }

  function trackPending(job) {
    const settled = Promise.resolve(job).then(() => {}, () => {});
    pending = pending.then(() => settled, () => settled);
    return job;
  }

  function trackMap(job) {
    const settled = Promise.resolve(job).then(() => {}, () => {});
    owners.mapIdle = owners.mapIdle.then(() => settled, () => settled);
    return job;
  }

  function markInitSettled() {
    if (initSettled) return;
    initSettled = true;
    resolveInit();
  }

  function shutdown() {
    if (retirement) return retirement;
    retirement = (async () => {
      await initGate;
      await pending;
      // Read live owners after settlement so late mid-init assigns are retired.
      await disposeGlassHostOwners(owners);
    })();
    return retirement;
  }

  function stop(reason) {
    if (!stopped) {
      stopped = true;
      if (!controller.signal.aborted) {
        try { controller.abort(reason ?? new DOMException('glass host stopped', 'AbortError')); }
        catch { /* AbortError already signaled */ }
      }
    }
    return shutdown();
  }

  function attachPageLifecycle(target) {
    if (!target?.addEventListener) return () => {};
    const onHide = event => {
      stop();
      if (event?.persisted) bfcacheStopped = true;
    };
    const onShow = event => {
      if (event?.persisted && (stopped || bfcacheStopped)) target.location?.reload?.();
    };
    target.addEventListener('pagehide', onHide);
    target.addEventListener('pageshow', onShow);
    return () => {
      target.removeEventListener('pagehide', onHide);
      target.removeEventListener('pageshow', onShow);
    };
  }

  function attachMenuLifecycle(target, menu, onStop) {
    if (!target?.addEventListener) return () => {};
    const onMenu = () => {
      const job = stop();
      menu?.trackTeardown(job);
      onStop?.();
    };
    target.addEventListener('air:return-to-menu', onMenu, { once: true });
    return () => target.removeEventListener('air:return-to-menu', onMenu);
  }

  return {
    get signal() { return controller.signal; },
    get stopped() { return stopped; },
    get owners() { return owners; },
    own,
    throwIfStopped,
    trackPending,
    trackMap,
    markInitSettled,
    stop,
    shutdown: stop,
    attachPageLifecycle,
    attachMenuLifecycle,
    isExpectedStop(error) { return stopped && isGlassHostAbortError(error); },
  };
}
