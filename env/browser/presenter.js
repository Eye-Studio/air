(function () {
  /**
   * Environment presenter — takes FramePacket and drives RHI + audio output.
   * Layer 1: no simulation logic.
   */

  const FRAME_PERF_RING = 120;
  const CADENCE_TIMER_HEARTBEAT_MS = 250;

  function frameCadenceOptIn(search = '') {
    const raw = typeof search === 'string' ? search : '';
    const params = new URLSearchParams(raw.startsWith('?') ? raw : `?${raw}`);
    return params.get('framePerf') === '1' && params.get('frameCadence') === '1';
  }

  function createCadenceSampler(capacity = FRAME_PERF_RING) {
    const rafTsInterval = createSampleRing(capacity);
    const requestDelay = createSampleRing(capacity);
    const clockSkew = createSampleRing(capacity);
    const timerLateness = createSampleRing(capacity);
    const timerVsRafWall = createSampleRing(capacity);
    const longTaskMs = createSampleRing(capacity);
    let lastRafTs = 0;
    let lastRafWallMs = 0;
    let pendingRequestWall = 0;
    let longTaskPending = 0;
    let sampleCount = 0;
    let hiddenCallbacks = 0;
    let unfocusedCallbacks = 0;
    return {
      noteRequest(wallMs) {
        if (Number.isFinite(wallMs)) pendingRequestWall = wallMs;
      },
      noteLongTask(durationMs) {
        if (Number.isFinite(durationMs) && durationMs > 0) longTaskPending += durationMs;
      },
      noteCallback({ rafTimeMs, wallNowMs, visibilityState, documentFocused }) {
        if (visibilityState && visibilityState !== 'visible') hiddenCallbacks += 1;
        if (documentFocused === false) unfocusedCallbacks += 1;
        if (Number.isFinite(rafTimeMs)) {
          if (lastRafTs > 0) {
            const dt = rafTimeMs - lastRafTs;
            if (dt > 0) rafTsInterval.push(dt);
          }
          lastRafTs = rafTimeMs;
          if (Number.isFinite(wallNowMs)) clockSkew.push(rafTimeMs - wallNowMs);
        }
        if (pendingRequestWall > 0 && Number.isFinite(wallNowMs)) {
          const delay = wallNowMs - pendingRequestWall;
          if (delay >= 0) requestDelay.push(delay);
          pendingRequestWall = 0;
        }
        if (longTaskPending > 0) {
          longTaskMs.push(longTaskPending);
          longTaskPending = 0;
        }
        sampleCount += 1;
        if (Number.isFinite(wallNowMs)) lastRafWallMs = wallNowMs;
      },
      noteTimerTick(nowMs, latenessMs) {
        if (Number.isFinite(latenessMs)) timerLateness.push(latenessMs);
        if (Number.isFinite(nowMs) && lastRafWallMs > 0) timerVsRafWall.push(nowMs - lastRafWallMs);
      },
      clear() {
        rafTsInterval.clear();
        requestDelay.clear();
        clockSkew.clear();
        timerLateness.clear();
        timerVsRafWall.clear();
        longTaskMs.clear();
        lastRafTs = 0;
        lastRafWallMs = 0;
        pendingRequestWall = 0;
        longTaskPending = 0;
        sampleCount = 0;
        hiddenCallbacks = 0;
        unfocusedCallbacks = 0;
      },
      summarize() {
        return {
          rafTsInterval: rafTsInterval.summarize(),
          requestDelay: requestDelay.summarize(),
          clockSkew: clockSkew.summarize(),
          timerLateness: timerLateness.summarize(),
          timerVsRafWall: timerVsRafWall.summarize(),
          longTaskMs: longTaskMs.summarize(),
          sampleCount,
          hiddenCallbacks,
          unfocusedCallbacks,
        };
      },
    };
  }

  function formatCadencePanel(cadence) {
    if (!cadence?.enabled) return [];
    const lines = [
      formatMsStat('Cadence RAF ts interval ms', cadence.rafTsInterval),
      formatMsStat('Cadence request-to-callback ms', cadence.requestDelay),
      formatMsStat('Cadence long-task ms since prev RAF', cadence.longTaskMs),
      formatMsStat('Cadence timer lateness ms (heartbeat)', cadence.timerLateness),
      formatMsStat('Cadence timer−RAF wall ms (heartbeat)', cadence.timerVsRafWall),
      `cadence visibility=${cadence.visibilityState ?? '?'} focus=${cadence.documentFocused ?? '?'}`
        + ` hiddenRaf=${cadence.hiddenCallbacks|0} unfocusedRaf=${cadence.unfocusedCallbacks|0}`,
    ];
    if (cadence.longTaskSupported === false) {
      lines.push('Cadence long-task observer unavailable (not browser scheduling proof)');
    }
    lines.push('Cadence: focus=true does not prove native foreground; RAF ts is callback scheduling');
    lines.push('Cadence timer heartbeat is independent of RAF (no render/catch-up); lateness≠GPU frame time');
    return lines;
  }

  function createCadenceTimerHeartbeat(options = {}) {
    const periodMs = Math.max(1, options.periodMs ?? CADENCE_TIMER_HEARTBEAT_MS);
    const perfNow = options.perfNow
      ?? (typeof performance !== 'undefined' && performance.now ? () => performance.now() : () => 0);
    const schedule = options.setTimeout ?? (typeof setTimeout !== 'undefined' ? setTimeout : null);
    const cancel = options.clearTimeout ?? (typeof clearTimeout !== 'undefined' ? clearTimeout : null);
    let due = NaN;
    let timerId = null;
    let disposed = false;
    return {
      periodMs,
      start(firstDueMs) {
        if (disposed || !schedule) return;
        this.stop();
        const now = perfNow();
        due = Number.isFinite(firstDueMs) ? firstDueMs : now + periodMs;
        const delay = Math.max(0, due - now);
        timerId = schedule(() => tick(), delay);
      },
      stop() {
        if (timerId != null && cancel) {
          cancel(timerId);
          timerId = null;
        }
      },
      dispose() {
        if (disposed) return;
        disposed = true;
        this.stop();
      },
      get disposed() { return disposed; },
    };

    function tick() {
      timerId = null;
      if (disposed || !schedule) return;
      const now = perfNow();
      const lateness = Number.isFinite(due) ? Math.max(0, now - due) : 0;
      options.onTick?.({ nowMs: now, latenessMs: lateness });
      due += periodMs;
      const delay = Math.max(0, due - now);
      timerId = schedule(() => tick(), delay);
    }
  }

  function quantileSorted(sorted, length, q) {
    if (length <= 0) return NaN;
    if (length === 1) return sorted[0];
    const clamped = q <= 0 ? 0 : (q >= 1 ? 1 : q);
    const pos = (length - 1) * clamped;
    const lo = pos | 0;
    const hi = lo + 1 < length ? lo + 1 : lo;
    if (hi === lo) return sorted[lo];
    const t = pos - lo;
    return sorted[lo] * (1 - t) + sorted[hi] * t;
  }

  function summarizePrefix(scratch, length) {
    if (length <= 0) {
      return { count: 0, median: NaN, p95: NaN };
    }
    const view = scratch.subarray(0, length);
    view.sort();
    return {
      count: length,
      median: quantileSorted(view, length, 0.5),
      p95: quantileSorted(view, length, 0.95),
    };
  }

  function createSampleRing(capacity = FRAME_PERF_RING) {
    const size = Math.max(8, capacity | 0);
    const values = new Float64Array(size);
    const scratch = new Float64Array(size);
    let write = 0;
    let count = 0;
    return {
      capacity: size,
      clear() { write = 0; count = 0; },
      push(value) {
        const v = +value;
        if (!Number.isFinite(v)) return;
        values[write] = v;
        write = (write + 1) % size;
        if (count < size) count += 1;
      },
      get count() {
        return count;
      },
      summarize() {
        if (count <= 0) return { count: 0, median: NaN, p95: NaN };
        // All occupied slots are a valid multiset (order does not matter for percentiles).
        for (let i = 0; i < count; i++) scratch[i] = values[i];
        return summarizePrefix(scratch, count);
      },
    };
  }

  function formatMsStat(label, stat) {
    if (!stat || stat.count <= 0 || !Number.isFinite(stat.median)) {
      return `${label}  n=0`;
    }
    return `${label}  med=${stat.median.toFixed(2)} p95=${stat.p95.toFixed(2)} n=${stat.count}`;
  }

  function formatGpuFrameLine(snapshot) {
    const cap = snapshot.gpuCapability;
    if (cap && cap.available === false) {
      const reason = cap.reason || 'timestamp-query-unavailable';
      return `GPU frame ms  unavailable (${reason})`;
    }
    if (!snapshot.gpuFrame || snapshot.gpuFrame.count <= 0) {
      if (cap && cap.available === true) {
        return 'GPU frame ms  n=0 (async pending)';
      }
      return 'GPU frame ms  n=0';
    }
    return formatMsStat('GPU frame ms', snapshot.gpuFrame);
  }

  function formatFramePerfPanel(snapshot) {
    const vis = snapshot.visibilityState || 'unknown';
    const gpuAvailable = snapshot.gpuCapability?.available === true;
    const lines = [
      `framePerf visibility=${vis} focus=${snapshot.documentFocused ?? 'unknown'}`,
      formatMsStat('RAF interval ms', snapshot.rafInterval),
      formatMsStat('CPU total ms', snapshot.cpuTotal),
      formatMsStat('CPU sim/player/char ms', snapshot.cpuSim),
      formatMsStat('CPU character subset ms', snapshot.cpuCharacter),
      formatMsStat('CPU packet ms', snapshot.cpuPacket),
      formatMsStat('CPU present encode-submit ms', snapshot.cpuPresent),
      formatGpuFrameLine(snapshot),
      formatMsStat('Scene present interval ms', snapshot.sceneInterval),
      `counts raf=${snapshot.rafCount|0} cpuFrames=${snapshot.cpuFrameCount|0}`
        + ` scene=${snapshot.sceneFrameCount|0} fgSkip=${snapshot.fgSkipCount|0}`
        + ` throttled=${snapshot.throttledCount|0} backgroundSkip=${snapshot.backgroundSkipCount|0}`
        + ` uploadBusy=${snapshot.uploadBusyCount|0}`
        + ` charRaster=${snapshot.characterRasterViews|0} charCulled=${snapshot.characterCullViews|0}`,
      gpuAvailable
        ? 'GPU: full-encoder timestamp-query async (not RAF/host scheduling)'
        : 'CPU/RAF wall times; GPU timestamps unavailable or pending',
    ];
    const context = snapshot.context;
    if (context) lines.splice(1, 0,
      `scene=${context.scene ?? '?'} backend=${context.backend ?? '?'} solver=${context.solver ?? '?'} camera=${context.cameraMode ?? '?'}`,
      `render=${context.renderWidth ?? '?'}x${context.renderHeight ?? '?'} display=${context.displayWidth ?? '?'}x${context.displayHeight ?? '?'} scale=${context.pixelScale ?? '?'} stereo=${context.stereo ?? '?'}`,
      `relief=${context.reliefCurrent ?? '?'} requested=${context.reliefRequested ?? '-'} state=${context.reliefState ?? '?'} viewSchema=${context.viewReliefSchema ?? '-'}`);
    for (const [label, stat] of Object.entries(snapshot.cpuWorldPhases || {})) {
      lines.push(formatMsStat(`CPU world ${label} subset ms`, stat));
    }
    if (snapshot.cpuUploadDeferred?.count) lines.push(formatMsStat('CPU upload-deferred tick ms', snapshot.cpuUploadDeferred));
    if (snapshot.cpuShadowBvh?.count) lines.push(formatMsStat('CPU shadow BVH subset ms', snapshot.cpuShadowBvh));
    if (snapshot.cpuShadowGpuInput?.count) lines.push(formatMsStat('CPU shadow GPU input subset ms', snapshot.cpuShadowGpuInput));
    if (snapshot.cpuRayMesh?.count) lines.push(formatMsStat('CPU ray mesh subset ms', snapshot.cpuRayMesh));
    for (const [label, stat] of Object.entries(snapshot.cpuPresentPhases || {})) {
      lines.push(formatMsStat(`CPU present ${label} ms`, stat));
    }
    for (const [label, stat] of Object.entries(snapshot.cpuCharacterPresent || {})) {
      lines.push(formatMsStat(`CPU character present ${label} subset ms`, stat));
    }
    for (const [label, stat] of Object.entries(snapshot.gpuPasses || {})) {
      lines.push(formatMsStat(`GPU ${label} ms`, stat));
    }
    if (snapshot.gpuPassTruncated) lines.push('GPU pass timing truncated (query capacity)');
    for (const line of formatCadencePanel(snapshot.cadence)) lines.push(line);
    return lines.join('\n');
  }

  let activeFramePerfSession = null;
  let lastGpuCapability = null;
  const WORLD_PHASES = ['rocket', 'terrain', 'physics', 'camera-relief', 'imagery'];

  function ownFrameContext(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw TypeError('Frame context object required');
    const context = {};
    for (const key of ['scene', 'backend', 'solver', 'cameraMode', 'reliefCurrent', 'reliefRequested', 'reliefState']) {
      context[key] = typeof input[key] === 'string' ? input[key].replace(/[\r\n\t]/g, ' ').slice(0, 64) : null;
    }
    for (const key of ['renderWidth', 'renderHeight', 'displayWidth', 'displayHeight', 'pixelScale', 'viewReliefSchema', 'cameraHeight', 'fov']) {
      context[key] = Number.isFinite(input[key]) ? input[key] : null;
    }
    context.stereo = typeof input.stereo === 'boolean' ? input.stereo : null;
    return Object.freeze(context);
  }

  function freezeGpuCapability(capability) {
    return Object.freeze({
      available: !!(capability && capability.available),
      reason: capability?.reason || null,
    });
  }

  function setGpuTimingCapability(capability) {
    lastGpuCapability = freezeGpuCapability(capability);
    if (activeFramePerfSession) {
      activeFramePerfSession.setGpuCapability(lastGpuCapability);
    }
  }

  function noteGpuSample(sample) {
    if (!activeFramePerfSession) return;
    const ms = sample?.gpuFrameMs;
    if (!Number.isFinite(ms)) return;
    activeFramePerfSession.noteGpuSample(Object.freeze({ ...sample, gpuFrameMs: ms }));
  }

  function createFramePerfSession(options = {}) {
    const capacity = options.capacity || FRAME_PERF_RING;
    const rafInterval = createSampleRing(capacity);
    const cpuTotal = createSampleRing(capacity);
    const cpuSim = createSampleRing(capacity);
    const cpuCharacter = createSampleRing(capacity);
    const cpuPacket = createSampleRing(capacity);
    const cpuShadowBvh = createSampleRing(capacity);
    const cpuShadowGpuInput = createSampleRing(capacity);
    const cpuRayMesh = createSampleRing(capacity);
    const cpuPresent = createSampleRing(capacity);
    const cpuUploadDeferred = createSampleRing(capacity);
    const cpuPresentPhases = new Map();
    const cpuCharacterPresent = new Map();
    const cpuWorldPhases = new Map();
    let frameContext = null;
    const gpuFrame = createSampleRing(capacity);
    const gpuPasses = new Map();
    let gpuPassTruncated = false;
    const sceneInterval = createSampleRing(capacity);
    let gpuCapability = lastGpuCapability;
    let lastRafMs = 0;
    let lastSceneMs = 0;
    let rafCount = 0;
    let cpuFrameCount = 0;
    let sceneFrameCount = 0;
    let fgSkipCount = 0;
    let throttledCount = 0;
    let backgroundSkipCount = 0;
    let uploadBusyCount = 0;
    let characterRasterViews = 0;
    let characterCullViews = 0;
    let panelEl = null;
    let disposed = false;
    let disposedSnapshot = null;
    let lastObservedDoc = null;
    let lastPanelMs = 0;
    const panelIntervalMs = options.panelIntervalMs ?? 250;
    const cadenceEnabled = options.cadenceAttribution === true;
    const cadenceSampler = cadenceEnabled ? createCadenceSampler(capacity) : null;
    let longTaskObserver = null;
    let longTaskSupported = null;
    if (cadenceSampler && typeof PerformanceObserver !== 'undefined') {
      try {
        longTaskObserver = new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) cadenceSampler.noteLongTask(entry.duration);
        });
        longTaskObserver.observe({ type: 'longtask', buffered: true });
        longTaskSupported = true;
      } catch {
        longTaskSupported = false;
      }
    } else if (cadenceSampler) {
      longTaskSupported = false;
    }
    const cadenceTimer = cadenceSampler ? createCadenceTimerHeartbeat({
      periodMs: options.cadenceTimerPeriodMs,
      perfNow: options.perfNow,
      setTimeout: options.setTimeout,
      clearTimeout: options.clearTimeout,
      onTick: ({ nowMs, latenessMs }) => cadenceSampler.noteTimerTick(nowMs, latenessMs),
    }) : null;
    cadenceTimer?.start();

    function ensurePanel(doc) {
      if (disposed || panelEl || !doc?.body) return panelEl;
      const el = doc.createElement('pre');
      el.id = 'framePerfPanel';
      el.setAttribute('aria-live', 'off');
      el.style.cssText = [
        'position:fixed',
        'right:8px',
        'bottom:8px',
        'z-index:40',
        'margin:0',
        'padding:8px 10px',
        'max-width:min(42rem,92vw)',
        'max-height:60vh',
        'overflow:auto',
        'overscroll-behavior:contain',
        'font:12px/1.35 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace',
        'color:#d7ffe4',
        'background:rgba(6,14,12,0.82)',
        'border:1px solid rgba(120,200,160,0.35)',
        'pointer-events:auto',
        'white-space:pre-wrap',
      ].join(';');
      el.addEventListener?.('wheel', event => event.stopPropagation(), { passive: true });
      doc.body.appendChild(el);
      panelEl = el;
      return el;
    }

    function visibilityState(doc) {
      return doc?.visibilityState || (typeof document !== 'undefined' ? document.visibilityState : 'unknown');
    }

    function snapshot(doc) {
      if (disposed) return disposedSnapshot;
      const observedDoc = doc || (typeof document !== 'undefined' ? document : null);
      return {
        visibilityState: visibilityState(doc),
        documentFocused: typeof observedDoc?.hasFocus === 'function' ? observedDoc.hasFocus() : null,
        rafInterval: rafInterval.summarize(),
        cpuTotal: cpuTotal.summarize(),
        cpuSim: cpuSim.summarize(),
        cpuCharacter: cpuCharacter.summarize(),
        cpuPacket: cpuPacket.summarize(),
        cpuShadowBvh: cpuShadowBvh.summarize(),
        cpuShadowGpuInput: cpuShadowGpuInput.summarize(),
        cpuRayMesh: cpuRayMesh.summarize(),
        cpuPresent: cpuPresent.summarize(),
        cpuPresentPhases: Object.fromEntries(Array.from(cpuPresentPhases, ([label, ring]) => [label, ring.summarize()])),
        cpuCharacterPresent: Object.fromEntries(Array.from(cpuCharacterPresent, ([label, ring]) => [label, ring.summarize()])),
        cpuWorldPhases: Object.fromEntries(Array.from(cpuWorldPhases, ([label, ring]) => [label, ring.summarize()])),
        context: frameContext,
        gpuFrame: gpuFrame.summarize(),
        gpuPasses: Object.fromEntries(Array.from(gpuPasses, ([label, ring]) => [label, ring.summarize()])),
        gpuPassTruncated,
        gpuCapability,
        sceneInterval: sceneInterval.summarize(),
        rafCount,
        cpuFrameCount,
        sceneFrameCount,
        fgSkipCount,
        throttledCount,
        backgroundSkipCount,
        uploadBusyCount,
        cpuUploadDeferred: cpuUploadDeferred.summarize(),
        characterRasterViews,
        characterCullViews,
        cadence: cadenceSampler ? {
          enabled: true,
          longTaskSupported,
          visibilityState: visibilityState(doc),
          documentFocused: typeof observedDoc?.hasFocus === 'function' ? observedDoc.hasFocus() : null,
          ...cadenceSampler.summarize(),
        } : null,
      };
    }

    function maybeUpdatePanel(nowMs, doc) {
      if (disposed) return;
      if (doc) lastObservedDoc = doc;
      if (!panelEl) ensurePanel(doc);
      if (!panelEl) return;
      if (lastPanelMs > 0 && (nowMs - lastPanelMs) < panelIntervalMs) return;
      lastPanelMs = nowMs;
      panelEl.textContent = formatFramePerfPanel(snapshot(doc));
    }

    const session = {
      noteRaf(nowMs, doc, rafTimeMs) {
        if (disposed) return;
        rafCount += 1;
        if (lastRafMs > 0) {
          const dt = nowMs - lastRafMs;
          if (dt > 0) rafInterval.push(dt);
        }
        lastRafMs = nowMs;
        if (cadenceSampler) {
          cadenceSampler.noteCallback({
            rafTimeMs: Number.isFinite(rafTimeMs) ? rafTimeMs : null,
            wallNowMs: nowMs,
            visibilityState: visibilityState(doc),
            documentFocused: typeof doc?.hasFocus === 'function' ? doc.hasFocus() : null,
          });
        }
        maybeUpdatePanel(nowMs, doc);
      },
      noteThrottled(nowMs, doc) {
        if (disposed) return;
        throttledCount += 1;
        maybeUpdatePanel(nowMs, doc);
      },
      noteBackgroundSkip(nowMs, doc) {
        if (disposed) return;
        backgroundSkipCount += 1;
        maybeUpdatePanel(nowMs, doc);
      },
      noteUploadBusy(nowMs, doc, cpuMs) {
        if (disposed) return;
        uploadBusyCount++;
        if (Number.isFinite(cpuMs) && cpuMs >= 0) cpuUploadDeferred.push(cpuMs);
        maybeUpdatePanel(nowMs, doc);
      },
      noteCpuFrame(sample, nowMs, doc) {
        if (disposed) return;
        if (sample.context !== undefined) frameContext = ownFrameContext(sample.context);
        for (const label of WORLD_PHASES) {
          const value = sample.worldPhases?.[label];
          if (!Number.isFinite(value) || value < 0) { cpuWorldPhases.delete(label); continue; }
          if (!cpuWorldPhases.has(label)) cpuWorldPhases.set(label, createSampleRing(capacity));
          cpuWorldPhases.get(label).push(value);
        }
        cpuFrameCount += 1;
        const raster = sample.characterPresent?.rasterViews;
        const culled = sample.characterPresent?.culledViews;
        if (Number.isSafeInteger(raster) && raster >= 0) characterRasterViews += raster;
        if (Number.isSafeInteger(culled) && culled >= 0) characterCullViews += culled;
        if (sample.totalMs != null) cpuTotal.push(sample.totalMs);
        if (sample.simMs != null) cpuSim.push(sample.simMs);
        if (sample.characterMs != null) cpuCharacter.push(sample.characterMs);
        if (sample.packetMs != null) cpuPacket.push(sample.packetMs);
        if (sample.shadowBvhMs != null && sample.shadowBvhMs >= 0) cpuShadowBvh.push(sample.shadowBvhMs);
        if (sample.shadowGpuInputMs != null && sample.shadowGpuInputMs >= 0) cpuShadowGpuInput.push(sample.shadowGpuInputMs);
        if (sample.rayMeshMs != null && sample.rayMeshMs >= 0) cpuRayMesh.push(sample.rayMeshMs);
        if (sample.presentMs != null) cpuPresent.push(sample.presentMs);
        if (sample.presentPhases) {
          for (const label of cpuPresentPhases.keys()) {
            if (!Object.hasOwn(sample.presentPhases, label)) cpuPresentPhases.delete(label);
          }
        }
        for (const label of ['begin', 'scene-upload', 'views', 'finish-submit']) {
          const value = sample.presentPhases?.[label];
          if (!Number.isFinite(value) || value < 0) continue;
          if (!cpuPresentPhases.has(label)) cpuPresentPhases.set(label, createSampleRing(capacity));
          cpuPresentPhases.get(label).push(value);
        }
        for (const label of ['prepare', 'encode', 'history', 'copy', 'surface', 'upload', 'upload-pack', 'upload-write', 'upload-stage-copy', 'uniform-write', 'bind-group', 'final-output']) {
          const value = sample.characterPresent?.[label];
          if (!Number.isFinite(value) || value < 0) continue;
          if (!cpuCharacterPresent.has(label)) cpuCharacterPresent.set(label, createSampleRing(capacity));
          cpuCharacterPresent.get(label).push(value);
        }
        if (sample.skipSceneRender) {
          fgSkipCount += 1;
        } else {
          sceneFrameCount += 1;
          if (lastSceneMs > 0) {
            const dt = nowMs - lastSceneMs;
            if (dt > 0) sceneInterval.push(dt);
          }
          lastSceneMs = nowMs;
        }
        maybeUpdatePanel(nowMs, doc);
      },
      noteGpuSample(sample) {
        if (disposed) return;
        const ms = sample?.gpuFrameMs;
        if (!Number.isFinite(ms)) return;
        gpuFrame.push(ms);
        gpuPassTruncated = !!sample.gpuPassTruncated;
        // Only a complete inventory proves an old pass stopped executing.
        if (sample.gpuPassMs && !gpuPassTruncated) {
          for (const label of gpuPasses.keys()) {
            if (!Object.hasOwn(sample.gpuPassMs, label)) gpuPasses.delete(label);
          }
        }
        for (const [label, duration] of Object.entries(sample.gpuPassMs || {})) {
          if (!Number.isFinite(duration) || duration < 0) continue;
          if (!gpuPasses.has(label)) {
            if (gpuPasses.size >= 96) { gpuPassTruncated = true; continue; }
            gpuPasses.set(label, createSampleRing(capacity));
          }
          gpuPasses.get(label).push(duration);
        }
        const nowMs = typeof performance !== 'undefined' && performance.now
          ? performance.now()
          : 0;
        const doc = typeof document !== 'undefined' ? document : null;
        maybeUpdatePanel(nowMs, doc);
      },
      setGpuCapability(capability) {
        if (disposed) return;
        gpuCapability = freezeGpuCapability(capability);
        const nowMs = typeof performance !== 'undefined' && performance.now
          ? performance.now()
          : 0;
        const doc = typeof document !== 'undefined' ? document : null;
        maybeUpdatePanel(nowMs, doc);
      },
      snapshot,
      dispose() {
        if (disposed) return;
        const freezeSnapshot = value => {
          if (value && typeof value === 'object' && !Object.isFrozen(value)) {
            for (const child of Object.values(value)) freezeSnapshot(child);
            Object.freeze(value);
          }
          return value;
        };
        disposedSnapshot = freezeSnapshot(snapshot(lastObservedDoc));
        disposed = true;
        longTaskObserver?.disconnect?.();
        longTaskObserver = null;
        cadenceTimer?.dispose();
        cadenceSampler?.clear();
        if (activeFramePerfSession === session) activeFramePerfSession = null;
        panelEl?.remove();
        panelEl = null;
        lastObservedDoc = null;
      },
      resetCharacterPhases() {
        if (disposed) return;
        cpuShadowBvh.clear(); cpuShadowGpuInput.clear(); cpuRayMesh.clear();
        cpuCharacterPresent.clear();
        gpuPasses.delete('character-shadow-refit');
      },
      resetPresentationSamples() {
        if (disposed) return;
        for (const ring of [rafInterval,cpuTotal,cpuSim,cpuCharacter,cpuPacket,cpuShadowBvh,
          cpuShadowGpuInput,cpuRayMesh,cpuPresent,cpuUploadDeferred,gpuFrame,sceneInterval]) ring.clear();
        cpuPresentPhases.clear();cpuCharacterPresent.clear();gpuPasses.clear();gpuPassTruncated=false;
        cpuWorldPhases.clear();frameContext=null;
        rafCount=cpuFrameCount=sceneFrameCount=fgSkipCount=throttledCount=backgroundSkipCount=uploadBusyCount=0;
        characterRasterViews=characterCullViews=0;lastRafMs=lastSceneMs=lastPanelMs=0;
        cadenceSampler?.clear();
      },
      formatPanel: formatFramePerfPanel,
    };
    Object.defineProperty(session, 'noteRafRequest', {
      enumerable: false,
      value(nowMs) {
        if (disposed || !cadenceSampler) return;
        cadenceSampler.noteRequest(nowMs);
      },
    });
    activeFramePerfSession = session;
    return session;
  }

  function sunEnabled(frame) {
    if (!frame || frame.enableSun == null) return true;
    return frame.enableSun > 0.5;
  }

  /** Derive character lighting from the active compare/stereo baseFrame. */
  function lightingForFrame(baseLighting, frame) {
    const lighting = { ...(baseLighting || {}) };
    if (!frame) return lighting;
    if (frame.exposure != null) {
      lighting.exposure = frame.exposure;
      lighting.sceneExposure = frame.exposure;
    }
    if (frame.aperture != null) lighting.aperture = frame.aperture;
    if (frame.focusDist != null) lighting.focusDist = frame.focusDist;
    if (!sunEnabled(frame)) {
      lighting.sunIntensity = 0;
      if(lighting.rawDirectSun!=null)lighting.rawDirectSun=0;
    }
    return lighting;
  }

  function shadowForFrame(baseShadow, frame) {
    if (!baseShadow) return null;
    if (sunEnabled(frame)) return baseShadow;
    if (Array.isArray(baseShadow)) {
      return baseShadow.map((entry) => ({ ...entry, opacity: 0 }));
    }
    return { ...baseShadow, opacity: 0 };
  }

  function resolveViewId(item, compareEnabled) {
    if (item.view.viewId != null) return item.view.viewId;
    if (compareEnabled && item.side && item.side !== 'base') {
      return `compare:${item.side}`;
    }
    return 'mono';
  }

  function resolveCharacterDraw(characterDraw, view, frame) {
    if (!characterDraw) return null;
    if (typeof characterDraw.createForView === 'function') {
      const draw = characterDraw.createForView(view, frame);
      if (!draw) return null;
      return {
        state: draw.state,
        viewport: draw.viewport,
        lighting: lightingForFrame(draw.lighting || characterDraw.lighting, frame),
        shadow: shadowForFrame(draw.shadow !== undefined ? draw.shadow : characterDraw.shadow, frame),
      };
    }
    const width = view.width ?? view.resolutionWidth ?? characterDraw.viewport?.width ?? 1;
    const height = view.height ?? view.resolutionHeight ?? characterDraw.viewport?.height ?? 1;
    return {
      state: characterDraw.state,
      viewport: {
        x: view.x || 0,
        y: view.y || 0,
        width,
        height,
      },
      lighting: lightingForFrame(characterDraw.lighting, frame),
      shadow: shadowForFrame(characterDraw.shadow || null, frame),
    };
  }

  function prepareViewCharacter(rhi, packet, characterDraw, view, frame, timings = null) {
    if (!characterDraw || !rhi.drawCharacter || packet.render.characterInRayScene) return null;
    const start = timings ? performance.now() : 0;
    const draw = resolveCharacterDraw(characterDraw, view, frame);
    if (timings) timings.prepare += performance.now() - start;
    if (!draw?.state || !draw.lighting) return null;
    const hasProjectedShadow = Array.isArray(draw.shadow)
      ? draw.shadow.some(entry => (entry?.opacity ?? 0) > 0.001)
      : (draw.shadow?.opacity ?? 0) > 0.001;
    const culled = draw.state.rasterVisible === false && !hasProjectedShadow;
    return { draw, culled, pending: !culled };
  }

  function composeViewCharacter(rhi, characterDraw, prepared, view, timings = null) {
    if (!prepared) return;
    let start = timings ? performance.now() : 0;
    const { draw, culled } = prepared;
    if (culled) {
      if (timings) timings.culledViews += 1;
      characterDraw.noteCulledView?.(draw.state);
      return;
    }
    if (timings) timings.rasterViews += 1;
    rhi.drawCharacter(draw.state, draw.viewport, draw.lighting, draw.shadow || null, timings, view);
    if (timings) {
      const now = performance.now(); timings.encode += now - start; start = now;
    }
    if (typeof characterDraw.notePresentedView === 'function') {
      characterDraw.notePresentedView(draw.state);
    }
    if (timings) timings.history += performance.now() - start;
  }

  function composeViewRigid(rhi,packet,view,frame){
    const layer=packet.render.rigidDraw;if(!layer)return;
    if(typeof layer.createForView!=='function'||typeof rhi.drawRigidSurfaces!=='function')throw Error('Rigid view layer unavailable');
    const viewport={x:view.x||0,y:view.y||0,width:view.width??view.resolutionWidth??frame.renderWidth,
      height:view.height??view.resolutionHeight??frame.renderHeight};
    const draws=layer.createForView(view,frame);if(!Array.isArray(draws))throw Error('Rigid draw list required');
    rhi.drawRigidSurfaces(draws,viewport,view);
    if(layer.plumeForView){
      if(typeof rhi.drawRocketPlume!=='function')throw Error('Rocket plume view layer unavailable');
      rhi.drawRocketPlume(layer.plumeForView(view,frame),viewport);
    }
    if(packet.render.localFog){
      if(typeof rhi.drawLocalFog!=='function')throw Error('Local fog view layer unavailable');
      rhi.drawLocalFog(packet.render.localFog,view,viewport);
    }
  }
  function presentFrame(rhi, packet, options = {}) {
    if (!rhi || !packet?.render?.baseFrame) return null;

    const measureCpu = options.measureCpu === true;
    const t0 = measureCpu ? performance.now() : 0;
    const phases = measureCpu ? {} : null;
    const character = measureCpu ? {prepare: 0, encode: 0, history: 0, rasterViews: 0, culledViews: 0} : null;
    let phaseStart = t0;
    const finishPhase = measureCpu ? label => {
      const now = performance.now();
      phases[label] = now - phaseStart;
      phaseStart = now;
    } : null;

    const { baseFrame, scene, views, characterDraw, skipSceneRender } = packet.render;
    const graphicsCompare = options.graphicsCompare;
    const enableStereo = options.enableStereo ?? false;
    const renderWidth = options.renderWidth ?? 1;
    const renderHeight = options.renderHeight ?? 1;
    const rasterCharacter = !!characterDraw && !packet.render.characterInRayScene;
    const compareEnabled = !!graphicsCompare?.state?.enabled;
    const baseView = views[0] ?? {
      camPos: { x: 0, y: 0, z: 0 }, camForward: { x: 0, y: 0, z: -1 },
      camRight: { x: 1, y: 0, z: 0 }, camUp: { x: 0, y: 1, z: 0 },
    };
    const compareItems = !enableStereo && !skipSceneRender && scene
      ? graphicsCompare?.makeViews
        ? graphicsCompare.makeViews(baseView, renderWidth, renderHeight)
        : [{ view: baseView, side: 'base' }]
      : [];
    baseFrame.primaryViewCount = skipSceneRender || !scene ? 0 : enableStereo ? views.length : compareItems.length;

    baseFrame.rasterCharacterPending = rasterCharacter;
    baseFrame.rasterRigidPending = !!packet.render.rigidDraw;
    // The staging experiment must not mix staged and direct writes across eyes.
    baseFrame.characterMappedUploadAllowed = !enableStereo && !compareEnabled;
    try {
    rhi.beginFrame(baseFrame);
    finishPhase?.('begin');

    if (!skipSceneRender && scene) {
      rhi.setScene(scene);
      finishPhase?.('scene-upload');

      if (!enableStereo) {
        const compareBaseFrame = { ...baseFrame };
        for (const item of compareItems) {
          if (compareEnabled) {
            Object.assign(baseFrame, graphicsCompare.apply(compareBaseFrame, item.frameSide));
          }
          item.view.viewId = resolveViewId(item, compareEnabled);
          // Resolve once before dispatch so a proven absent actor does not
          // request a preliminary Output used only by the actor's scene reads.
          const characterView = prepareViewCharacter(rhi, packet, characterDraw, item.view, baseFrame, character);
          baseFrame.rasterCharacterPending = characterView?.pending === true;
          rhi.drawView(item.view);
          // Compose character before this view's finish output.
          composeViewCharacter(rhi, characterDraw, characterView, item.view, character);
          composeViewRigid(rhi,packet,item.view,baseFrame);
          rhi.finishView?.();
        }
      } else {
        for (let vi = 0; vi < views.length; vi++) {
          const view = views[vi];
          if (view.viewId == null) view.viewId = `stereo:${vi}`;
          const characterView = prepareViewCharacter(rhi, packet, characterDraw, view, baseFrame, character);
          baseFrame.rasterCharacterPending = characterView?.pending === true;
          rhi.drawView(view);
          composeViewCharacter(rhi, characterDraw, characterView, view, character);
          composeViewRigid(rhi,packet,view,baseFrame);
          rhi.finishView?.();
        }
      }
    }
    finishPhase?.('views');

    // skipSceneRender must not draw/advance character correspondence.
    rhi.endFrame();
    } catch (error) {
      try { rhi.abortFrame?.(); }
      catch (cleanup) { throw new AggregateError([error, cleanup], 'Presentation and frame abort failed'); }
      throw error;
    }
    finishPhase?.('finish-submit');

    if (!measureCpu) return null;
    return { encodeSubmitMs: phaseStart - t0, phases, character };
  }

  /**
   * Mirror browser host ordering: attribute the RAF callback, then record the
   * next requestAnimationFrame request (as scheduleSceneFrame does inside render).
   */
  function mirrorHostRafCallbackOrder(session, {
    doc,
    rafTimeMs,
    callbackWallMs,
    priorRequestWallMs,
    nextRequestWallMs,
  }) {
    if (priorRequestWallMs != null && session.noteRafRequest) {
      session.noteRafRequest(priorRequestWallMs);
    }
    session.noteRaf(callbackWallMs, doc, rafTimeMs);
    if (nextRequestWallMs != null && session.noteRafRequest) {
      session.noteRafRequest(nextRequestWallMs);
    }
    return session.snapshot(doc).cadence;
  }

  window.EngineFramePerf = {
    LAYER: 'environment',
    FRAME_PERF_RING,
    CADENCE_TIMER_HEARTBEAT_MS,
    frameCadenceOptIn,
    createCadenceSampler,
    createCadenceTimerHeartbeat,
    mirrorHostRafCallbackOrder,
    quantileSorted,
    summarizePrefix,
    createSampleRing,
    formatMsStat,
    formatGpuFrameLine,
    formatFramePerfPanel,
    createFramePerfSession,
    setGpuTimingCapability,
    noteGpuSample,
    snapshotActive(doc) { return activeFramePerfSession?.snapshot(doc) ?? null; },
  };

  window.EnginePresenter = {
    LAYER: 'environment',
    presentFrame,
    lightingForFrame,
    shadowForFrame,
  };
})();
