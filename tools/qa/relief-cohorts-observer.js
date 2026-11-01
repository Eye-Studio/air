(() => {
  const evidence = { schema: 1, events: [], publications: [], realFrames: 0, generatedFrames: 0, errors: [] };
  let create, active = null, capture = null, nextOwner = 0, hashing = 0;
  let capturePending = false;
  const downloads = [];
  const clearDownloads = () => {
    for (const { url, node } of downloads.splice(0)) { URL.revokeObjectURL(url); node.remove(); }
  };
  const render = () => {
    let node = document.getElementById('reliefCohortEvidence');
    if (!node) {
      node = document.createElement('pre'); node.id = 'reliefCohortEvidence';
      node.style.cssText = 'position:fixed;left:12px;top:130px;max-width:390px;max-height:120px;overflow:auto;background:#111d;color:#cfc;font:10px monospace;z-index:9900';
      document.body.append(node);
      const button = document.createElement('button'); button.id = 'reliefHdrCapture';
      button.textContent = 'Capture submitted scene HDR';
      button.style.cssText = 'position:fixed;left:12px;top:100px;z-index:9900';
      document.body.append(button);
      button.addEventListener('click', async () => {
        if (!capture || capturePending) return;
        const request = capture; capturePending = true; button.disabled = true;
        try {
          const result = await request();
          if (capture !== request) return;
          clearDownloads();
          const { bytes, ...metadata } = result;
          for (const [name, blob] of [
            ['scene-hdr.bin', new Blob([bytes], { type: 'application/octet-stream' })],
            ['scene-hdr.json', new Blob([JSON.stringify(metadata, null, 2)], { type: 'application/json' })],
          ]) {
            const link = document.createElement('a'), url = URL.createObjectURL(blob);
            link.href = url; link.download = name; link.textContent = name;
            link.style.cssText = 'position:fixed;left:12px;top:' + (260 + downloads.length * 24) + 'px;z-index:9900;color:#aff;background:#111';
            node.parentNode.append(link); downloads.push({ url, node: link });
          }
          note('hdr-captured', { serial: result.serial, source: result.view?.source,
            packetHash: result.publication?.packetHash });
        } catch (error) { note('hdr-failed', { error: String(error) }); }
        finally { capturePending = false; button.disabled = false; }
      });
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
  // QA control-path only. Never retain the caller's mutable packet or wait for
  // digest completion before forwarding preparation/commit to the real owner.
  const hashPacket = packet => {
    const record = { state: 'unavailable', sha256: null };
    const subtle = globalThis.crypto?.subtle;
    if (!subtle) { record.reason = 'crypto-unavailable'; return record; }
    if (hashing >= 2) { record.reason = 'inflight-limit'; return record; }
    if (!ArrayBuffer.isView(packet) || packet.BYTES_PER_ELEMENT !== 4
        || Object.prototype.toString.call(packet) !== '[object Float32Array]'
        || Object.prototype.toString.call(packet.buffer) !== '[object ArrayBuffer]'
        || packet.byteLength > 64 * 1024 * 1024) {
      record.reason = 'unsupported-packet-or-budget'; return record;
    }
    let bytes;
    try {
      bytes = new Uint8Array(packet.byteLength);
      bytes.set(new Uint8Array(packet.buffer, packet.byteOffset, packet.byteLength));
    } catch (error) { record.state = 'failed'; record.error = String(error); return record; }
    record.state = 'pending'; record.bytes = bytes.byteLength; hashing++;
    let digest;
    try { digest = subtle.digest('SHA-256', bytes); }
    catch (error) { hashing--; record.state = 'failed'; record.error = String(error); return record; }
    Promise.resolve(digest).then(value => {
      const result = new Uint8Array(value);
      if (result.length !== 32) throw Error('Invalid SHA-256 result length');
      record.sha256 = Array.from(result, v => v.toString(16).padStart(2, '0')).join('');
      record.state = 'ready';
    }).catch(error => { record.state = 'failed'; record.error = String(error); })
      .finally(() => { hashing--; render(); }).catch(() => {});
    return record;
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
      const publication = { owner, current: null, disposed: false };
      let framePublication = null, submittedPublication = null, generated = false;
      capture = async () => {
        if (publication.disposed) throw Error('HDR owner disposed');
        const snapshot = submittedPublication;
        if (!snapshot || snapshot.packetHash?.state !== 'ready') throw Error('Submitted packet hash is not ready');
        if (snapshot.version !== 1) throw Error('HDR packet attribution requires immutable version-1 relief; point rebasing is not captured');
        const packet = JSON.parse(JSON.stringify(snapshot));
        const result = await original.getSceneHdrSnapshot();
        if (publication.disposed) throw Error('HDR owner disposed');
        return { ...result, publication: packet, owner,
          publicationScope: 'Committed version-1 preparation input SHA, not a GPU-buffer readback SHA. Direct uploads invalidate attribution; point-frame packets are rejected.' };
      };
      evidence.publications.push(publication);
      if (evidence.publications.length > 16) evidence.publications.shift();
      let nextTransaction = 0;
      const wrap = (tx, transaction, packetHash, version) => {
        let previous = null, committed = null;
        const value = Object.fromEntries(Object.entries(tx).map(([key, member]) =>
          [key, typeof member === 'function' ? member.bind(tx) : member]));
        value.commit = (...values) => {
          const result = tx.commit(...values);
          previous = publication.current;
          committed = { transaction, packetHash, version };
          publication.current = committed;
          note('packet-commit', { owner, transaction, packetHash,
            previousTransaction: previous?.transaction ?? null, source: original.getReliefSourceStatus?.() });
          return result;
        };
        if (tx.rollback) value.rollback = (...values) => {
          const result = tx.rollback(...values);
          if (committed && publication.current === committed) publication.current = previous;
          committed = null;
          note('packet-rollback', { owner, transaction, packetHash,
            restoredTransaction: publication.current?.transaction ?? null,
            restoredPacketHash: publication.current?.packetHash ?? null }); return result;
        };
        return value;
      };
      let disposal;
      return new Proxy(Object.create(null), { get(_facade, key) {
        if (key === 'prepareGlobalRelief') return (...values) => {
          const packet = values[0];
          const version = packet[0];
          const transaction = ++nextTransaction, packetHash = hashPacket(packet);
          note('packet-prepare', { owner, transaction, packetHash, version: packet[0], fine: packet[9], point: packet[15] });
          const result = original.prepareGlobalRelief(...values);
          return result && typeof result.then === 'function'
            ? result.then(tx => { note('packet-prepared', { owner, transaction, packetHash }); return wrap(tx, transaction, packetHash, version); }) : wrap(result, transaction, packetHash, version);
        };
        if (key === 'uploadGlobalRelief') return (...values) => {
          const result = original.uploadGlobalRelief(...values);
          publication.current = null;
          note('packet-direct-upload', { owner, attribution: 'invalidated' });
          return result;
        };
        if (key === 'beginFrame') return (...values) => {
          generated = !!values[0]?.skipSceneRender;
          framePublication = publication.current;
          if (generated) evidence.generatedFrames++; else evidence.realFrames++;
          const result = original.beginFrame(...values);
          generated = !!values[0]?.skipSceneRender;
          return result;
        };
        if (key === 'endFrame') return (...values) => {
          const result = original.endFrame(...values);
          if (!generated) submittedPublication = framePublication;
          return result;
        };
        if (key === 'dispose') return (...values) => {
          if (disposal) return disposal;
          clearInterval(timer); publication.disposed = true; note('dispose', { owner });
          disposal = Promise.resolve().then(() => original.dispose(...values)).then(value => {
            if (active === original) { active = null; capture = null; clearDownloads(); }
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
