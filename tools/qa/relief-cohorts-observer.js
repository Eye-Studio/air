(() => {
  const evidence = { schema: 1, events: [], realFrames: 0, generatedFrames: 0, errors: [] };
  let create, active = null, nextOwner = 0;
  const render = () => {
    let node = document.getElementById('reliefCohortEvidence');
    if (!node) {
      node = document.createElement('pre'); node.id = 'reliefCohortEvidence';
      node.style.cssText = 'position:fixed;left:12px;top:130px;max-width:390px;max-height:120px;overflow:auto;background:#111d;color:#cfc;font:10px monospace;z-index:9900';
      document.body.append(node);
    }
    try {
      evidence.current = active?.getReliefSourceStatus?.() ?? null;
      evidence.transmission = active?.getTransmissionCompilationStatus?.() ?? null;
      evidence.transmissionObservation = active?.getTransmissionObservationStatus?.() ?? null;
      evidence.reflections = active?.getReflectionCompilationStatus?.() ?? null;
      evidence.core = active?.getCoreCompilationStatus?.() ?? null;
      evidence.aerial = active?.getAerialFieldStatus?.() ?? null;
      evidence.milestones ??= {};
      if (evidence.transmission?.ready && !evidence.milestones.transmissionReadyAt) evidence.milestones.transmissionReadyAt = performance.now();
      if (evidence.reflections?.base === 'ready' && !evidence.milestones.reflectionsReadyAt) evidence.milestones.reflectionsReadyAt = performance.now();
      if (evidence.current?.current === 'full' && !evidence.milestones.fullReadyAt) evidence.milestones.fullReadyAt = performance.now();
      if (evidence.core?.state === 'ready' && !evidence.milestones.coreReadyAt) evidence.milestones.coreReadyAt = performance.now();
    } catch (error) { evidence.current = { error: String(error) }; }
    node.textContent = JSON.stringify(evidence);
  };
  const note = (event, data = {}) => {
    evidence.events.push({ event, at: performance.now(), ...data });
    if (evidence.events.length > 160) evidence.events.shift();
    render();
  };
  for (const name of ['error', 'unhandledrejection']) window.addEventListener(name, event => {
    evidence.errors.push(String(event.message ?? event.reason));
    if (evidence.errors.length > 16) evidence.errors.shift();
    render();
  });
  Object.defineProperty(window, 'createRHI', {
    configurable: true,
    set(value) { create = value; },
    get() { return async (...args) => {
      const owner = ++nextOwner;
      note('create', { owner, capability: args[1]?.reliefSourceCapability,
        progressiveCore: args[1]?.progressiveCore, lazyPrimaryTransmission: args[1]?.lazyPrimaryTransmission });
      const original = await create(...args); active = original;
      note('created', { owner }); const timer = setInterval(render, 1000);
      const wrap = tx => {
        const value = Object.fromEntries(Object.entries(tx).map(([key, member]) =>
          [key, typeof member === 'function' ? member.bind(tx) : member]));
        value.commit = (...values) => {
          const result = tx.commit(...values);
          note('packet-commit', { owner, source: original.getReliefSourceStatus?.() });
          return result;
        };
        if (tx.rollback) value.rollback = (...values) => {
          const result = tx.rollback(...values); note('packet-rollback', { owner }); return result;
        };
        return value;
      };
      let disposal;
      return new Proxy(Object.create(null), { get(_facade, key) {
        if (key === 'prepareGlobalRelief') return (...values) => {
          const packet = values[0];
          note('packet-prepare', { owner, version: packet[0], fine: packet[9], point: packet[15] });
          const result = original.prepareGlobalRelief(...values);
          return result && typeof result.then === 'function'
            ? result.then(tx => { note('packet-prepared', { owner }); return wrap(tx); }) : wrap(result);
        };
        if (key === 'beginFrame') return (...values) => {
          if (values[0]?.skipSceneRender) evidence.generatedFrames++; else evidence.realFrames++;
          return original.beginFrame(...values);
        };
        if (key === 'dispose') return (...values) => {
          if (disposal) return disposal;
          clearInterval(timer); note('dispose', { owner });
          disposal = Promise.resolve().then(() => original.dispose(...values)).then(value => {
            if (active === original) active = null;
            note('disposed', { owner }); return value;
          });
          return disposal;
        };
        const value = Reflect.get(original, key, original);
        return typeof value === 'function' ? value.bind(original) : value;
      } });
    }; },
  });
})();
