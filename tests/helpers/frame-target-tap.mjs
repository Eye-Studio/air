const registryKey = Symbol.for('air.qa.frame-target-tap.v1');

/**
 * QA-only interception of future frame-target creations. Existing targets cannot
 * be retrofitted: current(device) stays null until a factory creates a target
 * (normally on scene reentry). No GPU API is called by this adapter.
 */
export function installFrameTargetTap(host) {
  if (Object.hasOwn(host, registryKey)) return host[registryKey];
  const descriptor = Object.getOwnPropertyDescriptor(host, 'EngineWebGPUFrameTargets');
  if (!descriptor?.configurable || typeof descriptor.get !== 'function') {
    throw new TypeError('EngineWebGPUFrameTargets must be a configurable accessor');
  }

  const live = new WeakMap();
  const factories = new WeakMap();
  const targets = new WeakMap();
  const isObject = value => value !== null &&
    (typeof value === 'object' || typeof value === 'function');
  const registry = Object.freeze({
    current(device) {
      const taps = isObject(device) ? live.get(device) : undefined;
      return taps?.size === 1 ? taps.values().next().value : null;
    },
  });

  function wrapTarget(owner, device) {
    if (!isObject(owner) || typeof owner.dispatchProRender !== 'function') return owner;
    if (targets.has(owner)) return targets.get(owner);
    const tap = {
      owner,
      invoke: args => owner.dispatchProRender(...args),
      handler: null,
    };
    let taps = isObject(device) ? live.get(device) : undefined;
    if (isObject(device) && !taps) live.set(device, taps = new Set());
    taps?.add(tap);
    const dispose = owner.dispose;
    let disposed = false;
    const wrapper = Object.create(owner, {
      dispatchProRender: { value: (...args) =>
        tap.handler ? tap.handler(args) : tap.invoke(args) },
      dispose: { value: (...args) => {
        if (disposed) return;
        disposed = true;
        tap.handler = null;
        taps?.delete(tap);
        if (taps?.size === 0) live.delete(device);
        taps = undefined;
        if (typeof dispose === 'function') return Reflect.apply(dispose, owner, args);
      } },
    });
    targets.set(owner, wrapper);
    targets.set(wrapper, wrapper);
    return wrapper;
  }

  function wrapFactory(source) {
    if (!isObject(source)) return source;
    if (factories.has(source)) return factories.get(source);
    const methods = new WeakMap();
    const wrapper = new Proxy(source, {
      get(owner, key) {
        const value = Reflect.get(owner, key, owner);
        if (key !== 'createWebGPUFrameTargets' || typeof value !== 'function') return value;
        if (!methods.has(value)) methods.set(value, function (...args) {
          const target = Reflect.apply(value, this === wrapper ? owner : this, args);
          return wrapTarget(target, args[0]?.device);
        });
        return methods.get(value);
      },
    });
    factories.set(source, wrapper);
    factories.set(wrapper, wrapper);
    return wrapper;
  }

  Object.defineProperty(host, 'EngineWebGPUFrameTargets', {
    ...descriptor,
    get() { return wrapFactory(Reflect.apply(descriptor.get, this, [])); },
    ...(descriptor.set ? { set(value) { Reflect.apply(descriptor.set, this, [value]); } } : {}),
  });
  Object.defineProperty(host, registryKey, { value: registry });
  return registry;
}
