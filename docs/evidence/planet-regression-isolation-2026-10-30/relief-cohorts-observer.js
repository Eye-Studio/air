(() => {
  const evidence = { schema: 1, events: [], realFrames: 0, generatedFrames: 0, errors: [] };
  let create, active = null, timer = null;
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
      evidence.reflections = active?.getReflectionCompilationStatus?.() ?? null;
      evidence.milestones ??= {};
      if (evidence.transmission?.ready && !evidence.milestones.transmissionReadyAt)
        evidence.milestones.transmissionReadyAt = performance.now();
      if (evidence.reflections?.base === 'ready' && !evidence.milestones.reflectionsReadyAt)
        evidence.milestones.reflectionsReadyAt = performance.now();
      if (evidence.current?.current === 'full' && !evidence.milestones.fullReadyAt)
        evidence.milestones.fullReadyAt = performance.now();
    }
    catch (error) { evidence.current = { error: String(error) }; }
    node.textContent = JSON.stringify(evidence);
  };
  const note = (event, data = {}) => {
    evidence.events.push({ event, at: performance.now(), ...data });
    if (evidence.events.length > 160) evidence.events.shift();
    render();
  };
  for (const name of ['error', 'unhandledrejection']) window.addEventListener(name, event => {
    evidence.errors.push(String(event.message ?? event.reason)); render();
  });
  Object.defineProperty(window, 'createRHI', {
    configurable: true,
    set(value) { create = value; },
    get() { return async (...args) => {
      note('create', { capability: args[1]?.reliefSourceCapability });
      active = await create(...args);
      note('created'); timer = setInterval(render, 1000);
      const wrap = tx => {
        const value = Object.fromEntries(Object.entries(tx).map(([key, member]) =>
          [key, typeof member === 'function' ? member.bind(tx) : member]));
        value.commit = () => {
          tx.commit(); note('packet-commit', { source: active.getReliefSourceStatus?.() });
        };
        if (tx.rollback) value.rollback = () => { tx.rollback(); note('packet-rollback'); };
        return value;
      };
      return new Proxy(active, { get(target, key) {
        if (key === 'prepareGlobalRelief') return packet => {
          note('packet-prepare', { version: packet[0], fine: packet[9], point: packet[15] });
          const result = target.prepareGlobalRelief(packet);
          return result && typeof result.then === 'function'
            ? result.then(tx => { note('packet-prepared'); return wrap(tx); }) : wrap(result);
        };
        if (key === 'beginFrame') return (...values) => {
          if (values[0]?.skipSceneRender) evidence.generatedFrames++; else evidence.realFrames++;
          return target.beginFrame(...values);
        };
        if (key === 'dispose') return (...values) => {
          clearInterval(timer); note('dispose');
          return Promise.resolve(target.dispose(...values)).then(value => { note('disposed'); return value; });
        };
        const value = target[key]; return typeof value === 'function' ? value.bind(target) : value;
      } });
    }; },
  });
})();
