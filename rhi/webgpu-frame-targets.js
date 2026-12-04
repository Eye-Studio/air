(function () {
  const TRACE_PAIR_ORACLE_STRAT_COLS = 16;
  const TRACE_PAIR_ORACLE_STRAT_ROWS = 8;
  const TRACE_PAIR_ORACLE_SAMPLE_COUNT = TRACE_PAIR_ORACLE_STRAT_COLS * TRACE_PAIR_ORACLE_STRAT_ROWS;
  const TRACE_PAIR_ORACLE_ROW_BYTES = 256;
  const TRACE_PAIR_ORACLE_STAGING_BYTE_BUDGET = 128 * 1024;
  const TRACE_PAIR_ORACLE_REPORT_BYTE_BUDGET = 64 * 1024;
  const TRACE_PAIR_ORACLE_POISON_F32 = 0x7fc00000;
  const TRACE_PAIR_ORACLE_HIT0_DEPTH_OFFSET = 12;
  const TRACE_PAIR_ORACLE_HIT2_FLAGS_F16_OFFSET = 4;

  function decodeBinary16(word) {
    const sign = word & 32768 ? -1 : 1;
    const exponent = word >> 10 & 31;
    const mantissa = word & 1023;
    return exponent === 31 ? mantissa ? NaN : sign * Infinity : exponent === 0
      ? sign * 2 ** -14 * mantissa / 1024 : sign * 2 ** (exponent - 15) * (1 + mantissa / 1024);
  }

  function tracePairOracleFlagsFromSample(view, baseOff) {
    const flags = decodeBinary16(view.getUint16(baseOff + TRACE_PAIR_ORACLE_HIT2_FLAGS_F16_OFFSET, true));
    const packed = Math.round(flags);
    const gravity = Number.isFinite(flags) && Math.abs(flags - packed) < 0.05 && (packed & 1) === 1;
    return { flags, gravity };
  }

  /** Pure drawView admission: full target rect, mono eye offset, relief bank ready, oracle idle. */
  function admitRocketTracePairOracleCapture({
    viewWidth,
    viewHeight,
    viewX = 0,
    viewY = 0,
    viewOffsetX = 0,
    targetWidth,
    targetHeight,
    reliefCurrent,
    reliefState,
    oracleState,
    runtimeReady,
    alreadyRequested = false,
  }) {
    if (alreadyRequested || !runtimeReady || oracleState !== 'idle'
        || reliefCurrent !== 'point-pair-v3-v4' || reliefState !== 'ready') return false;
    const tw = targetWidth;
    const th = targetHeight;
    const vw = Math.max(1, viewWidth);
    const vh = Math.max(1, viewHeight);
    const monoFullView = vw === tw && vh === th
      && Math.trunc(Math.fround(viewOffsetX)) === 0
      && Math.trunc(viewX || 0) === 0
      && Math.trunc(viewY || 0) === 0;
    return monoFullView;
  }

  function createRocketTracePairOracle({ device, createPrimaryBufferBindGroup }) {
    if (!device || typeof createPrimaryBufferBindGroup !== 'function') throw TypeError('Trace pair oracle dependencies required');
    let closed = false, active = null, state = 'idle', error = null, published = null;
    const jobs = new Set();
    const track = promise => { jobs.add(promise); promise.finally(() => jobs.delete(promise)); return promise; };
    function stratifiedCoords(width, height) {
      const cols = TRACE_PAIR_ORACLE_STRAT_COLS, rows = TRACE_PAIR_ORACLE_STRAT_ROWS;
      const coords = [];
      for (let row = 0; row < rows; row++) {
        const y = Math.min(height - 1, Math.max(0, Math.floor(((row + 0.5) * height) / rows)));
        for (let col = 0; col < cols; col++) {
          const x = Math.min(width - 1, Math.max(0, Math.floor(((col + 0.5) * width) / cols)));
          coords.push({ x, y, col, row });
        }
      }
      return Object.freeze(coords);
    }
    function summarizeStratified({ coords, baselineHit0, baselineHit2, qaHit0, qaHit2 }) {
      let terrainHits = 0, depthFlagDrift = 0, poisoned = 0, allZero = 0;
      for (const [index] of coords.entries()) {
        const off = index * TRACE_PAIR_ORACLE_ROW_BYTES;
        const view0 = new DataView(baselineHit0.buffer, baselineHit0.byteOffset + off, 16);
        const view2 = new DataView(baselineHit2.buffer, baselineHit2.byteOffset + off, 8);
        const qaView0 = new DataView(qaHit0.buffer, qaHit0.byteOffset + off, 16);
        const qaView2 = new DataView(qaHit2.buffer, qaHit2.byteOffset + off, 8);
        let poison = false;
        for (let c = 0; c < 4; c++) {
          if (view0.getUint32(c * 4, true) === TRACE_PAIR_ORACLE_POISON_F32
              || qaView0.getUint32(c * 4, true) === TRACE_PAIR_ORACLE_POISON_F32) poison = true;
        }
        if (poison) {
          poisoned++;
          continue;
        }
        let zero = true;
        for (let b = 0; b < 16; b++) {
          if (view0.getUint8(b) !== 0) { zero = false; break; }
        }
        if (zero) {
          allZero++;
          continue;
        }
        const depthF = view0.getFloat32(TRACE_PAIR_ORACLE_HIT0_DEPTH_OFFSET, true);
        const qaDepthF = qaView0.getFloat32(TRACE_PAIR_ORACLE_HIT0_DEPTH_OFFSET, true);
        const { flags: flagsF, gravity } = tracePairOracleFlagsFromSample(view2, 0);
        const { flags: qaFlagsF } = tracePairOracleFlagsFromSample(qaView2, 0);
        if (Number.isFinite(depthF) && depthF > 0 && gravity) terrainHits++;
        if (depthF !== qaDepthF || flagsF !== qaFlagsF) depthFlagDrift++;
      }
      return { samples: coords.length, terrainHits, depthFlagDrift, poisoned, allZero };
    }
    function request() {
      if (closed) return Promise.reject(Error('Trace pair oracle closed'));
      if (published) return Promise.resolve(published);
      if (active) return active.promise;
      const record = { encoded: false, submitted: false, settled: false, textures: [], buffers: [], bindGroups: [] };
      record.promise = new Promise((resolve, reject) => { record.resolve = resolve; record.reject = reject; });
      record.promise.catch(() => {});
      active = record; state = 'requested'; error = null;
      return record.promise;
    }
    function encode(args) {
      const record = active;
      if (closed || !record || record.encoded || record.submitted) return false;
      try {
        const { encoder, sceneBindGroup, baselinePipeline, qaPipeline, createPrimaryBufferBindGroup: createGroup,
          viewWidth, viewHeight, viewOffsetX = 0, targetWidth, targetHeight, generation, reliefProfile } = args;
        if (!encoder?.beginComputePass || !encoder.copyTextureToBuffer || !baselinePipeline || !qaPipeline
            || typeof createGroup !== 'function' || !sceneBindGroup) throw TypeError('Trace pair oracle encode inputs incomplete');
        for (const n of [targetWidth, targetHeight, viewWidth, viewHeight, viewOffsetX, generation]) {
          if (!Number.isSafeInteger(n) || n < 0) throw RangeError('Trace pair oracle dimensions');
        }
        if (viewWidth < 1 || viewHeight < 1 || viewOffsetX + viewWidth > targetWidth || viewHeight > targetHeight) {
          throw RangeError('Trace pair oracle view outside target');
        }
        record.coords = stratifiedCoords(viewWidth, viewHeight);
        const sampleCount = record.coords.length;
        const hit0Bytes = TRACE_PAIR_ORACLE_ROW_BYTES * sampleCount;
        const hit2Bytes = TRACE_PAIR_ORACLE_ROW_BYTES * sampleCount;
        const stagingBytes = hit0Bytes * 2 + hit2Bytes * 2;
        if (stagingBytes > TRACE_PAIR_ORACLE_STAGING_BYTE_BUDGET) {
          throw RangeError('Trace pair oracle readback staging budget');
        }
        const makeScratch = label => {
          const hit0 = device.createTexture({ label: `${label}-hit0`, size: [targetWidth, targetHeight], format: 'rgba32float',
            usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST });
          const hit1 = device.createTexture({ label: `${label}-hit1`, size: [targetWidth, targetHeight], format: 'rgba16float',
            usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_DST });
          const hit2 = device.createTexture({ label: `${label}-hit2`, size: [targetWidth, targetHeight], format: 'rgba16float',
            usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST });
          const hit3 = device.createTexture({ label: `${label}-hit3`, size: [targetWidth, targetHeight], format: 'rgba16float',
            usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_DST });
          record.textures.push(hit0, hit1, hit2, hit3);
          return {
            gbufHit0View: hit0.createView(),
            gbufHit1View: hit1.createView(),
            gbufHit2View: hit2.createView(),
            gbufHit3View: hit3.createView(),
            hit0,
            hit2,
          };
        };
        const baselineScratch = makeScratch('trace-pair-oracle-baseline');
        const qaScratch = makeScratch('trace-pair-oracle-qa');
        record.bindGroups.push(createGroup({
          gbufHit0View: baselineScratch.gbufHit0View,
          gbufHit1View: baselineScratch.gbufHit1View,
          gbufHit2View: baselineScratch.gbufHit2View,
          gbufHit3View: baselineScratch.gbufHit3View,
        }), createGroup({
          gbufHit0View: qaScratch.gbufHit0View,
          gbufHit1View: qaScratch.gbufHit1View,
          gbufHit2View: qaScratch.gbufHit2View,
          gbufHit3View: qaScratch.gbufHit3View,
        }));
        const stagingBuf = device.createBuffer({
          label: 'trace-pair-oracle-staging',
          size: stagingBytes,
          usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
        });
        record.stagingLayout = Object.freeze({
          hit0Bytes,
          hit2Bytes,
          baselineHit0Off: 0,
          baselineHit2Off: hit0Bytes,
          qaHit0Off: hit0Bytes + hit2Bytes,
          qaHit2Off: hit0Bytes * 2 + hit2Bytes,
        });
        record.buffers.push(stagingBuf);
        const wgX = Math.ceil(viewWidth / 8), wgY = Math.ceil(viewHeight / 8);
        const runTrace = (pipeline, bindGroup, label) => {
          const pass = encoder.beginComputePass({ label });
          pass.setPipeline(pipeline);
          pass.setBindGroup(0, sceneBindGroup);
          pass.setBindGroup(1, bindGroup);
          pass.dispatchWorkgroups(wgX, wgY);
          pass.end();
        };
        record.encoded = true;
        record.frame = Object.freeze({ generation, targetWidth, targetHeight, viewWidth, viewHeight, viewOffsetX, reliefProfile });
        runTrace(baselinePipeline, record.bindGroups[0], 'trace-pair-oracle-baseline');
        runTrace(qaPipeline, record.bindGroups[1], 'trace-pair-oracle-qa');
        const copyStratified = (texture, buffer, baseOffset) => {
          record.coords.forEach(({ x, y }, index) => {
            encoder.copyTextureToBuffer(
              { texture, origin: { x: x + viewOffsetX, y, z: 0 } },
              {
                buffer,
                offset: baseOffset + index * TRACE_PAIR_ORACLE_ROW_BYTES,
                bytesPerRow: TRACE_PAIR_ORACLE_ROW_BYTES,
                rowsPerImage: 1,
              },
              { width: 1, height: 1 },
            );
          });
        };
        const layout = record.stagingLayout;
        copyStratified(baselineScratch.hit0, stagingBuf, layout.baselineHit0Off);
        copyStratified(baselineScratch.hit2, stagingBuf, layout.baselineHit2Off);
        copyStratified(qaScratch.hit0, stagingBuf, layout.qaHit0Off);
        copyStratified(qaScratch.hit2, stagingBuf, layout.qaHit2Off);
        state = 'encoded';
        return true;
      } catch (failure) {
        error = String(failure?.message ?? failure);
        record.settled = true;
        record.reject(failure);
        state = 'error';
        cleanup(record);
        return false;
      }
    }
    function cleanup(record) {
      for (const buffer of record.buffers) {
        if (buffer.mapState === 'mapped' || buffer.mapState === 'pending') buffer.unmap();
        buffer.destroy();
      }
      for (const texture of record.textures) texture.destroy();
      record.bindGroups.length = 0;
      if (active === record) active = null;
    }
    function submitted() {
      const record = active;
      if (!record || !record.encoded || record.submitted) return;
      record.submitted = true;
      state = closed ? 'closed' : 'mapping';
      track((async () => {
        try {
          await device.queue.onSubmittedWorkDone();
          if (closed) throw Error('Trace pair oracle closed');
          const stagingBuf = record.buffers[0];
          await stagingBuf.mapAsync(GPUMapMode.READ);
          const layout = record.stagingLayout;
          const mapped = new Uint8Array(stagingBuf.getMappedRange().slice(0));
          const baselineHit0 = mapped.subarray(layout.baselineHit0Off, layout.baselineHit0Off + layout.hit0Bytes);
          const baselineHit2 = mapped.subarray(layout.baselineHit2Off, layout.baselineHit2Off + layout.hit2Bytes);
          const qaHit0 = mapped.subarray(layout.qaHit0Off, layout.qaHit0Off + layout.hit0Bytes);
          const qaHit2 = mapped.subarray(layout.qaHit2Off, layout.qaHit2Off + layout.hit2Bytes);
          const stats = summarizeStratified({ coords: record.coords, baselineHit0, baselineHit2, qaHit0, qaHit2 });
          if (stats.poisoned) throw Error('Trace pair oracle poisoned stratified samples');
          if (stats.allZero >= record.coords.length) throw Error('Trace pair oracle all-zero stratified samples');
          if (stats.terrainHits <= 0) throw Error('Trace pair oracle requires terrain relief hits');
          published = Object.freeze({
            format: 'air-rocket-trace-pair-oracle-capture/v1',
            scope: 'one admitted mono frame stratified hit0 depth and hit2 flags; production gbuffer untouched; not HDR',
            ...record.frame,
            stats,
            pairwiseParity: stats.depthFlagDrift === 0,
            liveTraceAccepted: false,
          });
          if (JSON.stringify(published).length > TRACE_PAIR_ORACLE_REPORT_BYTE_BUDGET) {
            throw RangeError('Trace pair oracle report budget');
          }
          record.settled = true;
          record.resolve(published);
          state = 'complete';
        } catch (failure) {
          error = String(failure?.message ?? failure);
          record.settled = true;
          record.reject(failure);
          state = 'error';
        } finally {
          cleanup(record);
        }
      })());
    }
    function abortUnsubmitted(reason) {
      if (!active || active.submitted || active.settled) return;
      const failure = reason ?? Error('Trace pair oracle aborted');
      active.settled = true;
      active.reject(failure);
      cleanup(active);
      state = 'error'; error = String(failure?.message ?? failure);
    }
    async function close() {
      closed = true;
      abortUnsubmitted(Error('Trace pair oracle closed'));
      await Promise.allSettled([...jobs]);
      state = 'closed';
    }
    return Object.freeze({
      request,
      encode,
      submitted,
      abortUnsubmitted,
      close,
      getStatus() { return Object.freeze({ state, error, published: published ? true : false }); },
      getPublished() { return published; },
    });
  }

  function createWebGPUFrameTargets(options) {
    const {
      device,
      context,
      canvas,
      sceneFormat,
      postBindGroupLayout,
      tileBindGroupLayout,
      blitBindGroupLayout,
      blitSampler,
      postUniformBuffers,
      blitUniformBuffer,
      primaryReadback = false,
      fxTempReadback = false,
      rocketTracePairOracle = false,
      createPrimaryBufferBindGroup = null,
    } = options;
    if (typeof fxTempReadback !== 'boolean') throw TypeError('fxTempReadback must be boolean');
    // Snapshot buffers: one per stereo/compare view (avoids same-buffer write-before-submit).
    const postBuffers = Array.isArray(postUniformBuffers)
      ? postUniformBuffers
      : [postUniformBuffers];
    const TILE_SIZE = 16;
    let targetWidth = 0;
    let targetHeight = 0;
    let generation = 0;
    let tileWidth = 0;
    let tileHeight = 0;
    let sceneTexture = null;
    let focusTexture = null;
    let postTexture = null;
    let prevPostTexture = null;
    let accumTexture = null;
    let admittedPostTexture = null;
    let admittedAccumTexture = null;
    let admittedBlitBindGroup = null;
    let sceneCopyTexture = null;
    let focusCopyTexture = null;
    let velTileA = null;
    let velTileB = null;
    let velTileAltA = null;
    let velTileAltB = null;
    let gbufHit0 = null;
    let rigidSceneHit0 = null;
    let gbufHit1 = null;
    let gbufHit2 = null;
    let gbufHit3 = null;
    let litColorTexture = null;
    let fxColorTexture = null;
    let fxScratchTexture = null;
    let fxTempTexture = null;
    let fxTempReadbackReady = false;
    let characterDepthTexture = null;
    let viewPassIndex = 0;
    let currentViewSlot = 0;
    let glassTransport = null;
    let primaryGlassDemandOwner = null;
    let specularTransport = null;
    let directTransport = null;
    let glossyTransport = null;
    let aerialField = null;
    let aerialComparison = null, comparisonFrameSerial = 0;
    let tracePairOracle = rocketTracePairOracle && createPrimaryBufferBindGroup
      ? createRocketTracePairOracle({ device, createPrimaryBufferBindGroup }) : null;

    const state = {
      canvasTextureView: null,
      sceneTextureView: null,
      sceneCopyTextureView: null,
      gbufHit0View: null,
      gbufHit1View: null,
      gbufHit2View: null,
      gbufHit3View: null,
      litColorView: null,
      fxColorView: null,
      fxScratchView: null,
      fxTempView: null,
      characterDepthView: null,
      sceneStorageView: null,
      focusStorageView: null,
      focusTextureView: null,
      postTextureView: null,
      prevPostTextureView: null,
      accumTextureView: null,
      postBindGroup: null,
      postBindGroups: [],
      tileMaxBindGroup: null,
      tileMaxBindGroups: [],
      tileNeighborBindGroup: null,
      tileNeighborBindGroups: [],
      blitBindGroup: null,
      firstPass: true,
      get targetWidth() { return targetWidth; },
      get targetHeight() { return targetHeight; },
      get generation() { return generation; },
      get tileWidth() { return tileWidth; },
      get tileHeight() { return tileHeight; },
    };

    function destroyFrameTextures() {
      tracePairOracle?.abortUnsubmitted(Error('Frame targets reset'));
      fxTempReadbackReady = false;
      glassTransport?.dispose(); glassTransport = null;
      primaryGlassDemandOwner?.dispose(); primaryGlassDemandOwner = null;
      specularTransport?.dispose(); specularTransport = null;
      directTransport?.dispose(); directTransport = null;
      glossyTransport?.dispose(); glossyTransport = null;
      aerialField?.dispose(); aerialField = null;
      if (sceneTexture) sceneTexture.destroy();
      if (focusTexture) focusTexture.destroy();
      if (postTexture) postTexture.destroy();
      if (prevPostTexture) prevPostTexture.destroy();
      if (accumTexture) accumTexture.destroy();
      admittedPostTexture?.destroy(); admittedPostTexture = null;
      admittedAccumTexture?.destroy(); admittedAccumTexture = null;
      admittedBlitBindGroup = null;
      if (sceneCopyTexture) sceneCopyTexture.destroy();
      if (focusCopyTexture) {
        focusCopyTexture.destroy();
        focusCopyTexture = null;
      }
      if (velTileA) velTileA.destroy();
      if (velTileB) velTileB.destroy();
      if (velTileAltA) velTileAltA.destroy();
      if (velTileAltB) velTileAltB.destroy();
      if (gbufHit0) gbufHit0.destroy();
      if (rigidSceneHit0) {rigidSceneHit0.destroy();rigidSceneHit0=null;}
      if (gbufHit1) gbufHit1.destroy();
      if (gbufHit2) gbufHit2.destroy();
      if (gbufHit3) gbufHit3.destroy();
      if (litColorTexture) litColorTexture.destroy();
      if (fxColorTexture) fxColorTexture.destroy();
      if (fxScratchTexture) fxScratchTexture.destroy();
      if (fxTempTexture) fxTempTexture.destroy();
      if (characterDepthTexture) characterDepthTexture.destroy();
    }

    function createProStorageTexture(width, height, format, renderAttachment = false, extraUsage = 0) {
      return device.createTexture({
        size: [width, height],
        format,
        usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING
          | (renderAttachment ? GPUTextureUsage.RENDER_ATTACHMENT : 0) | extraUsage,
      });
    }

    function ensurePostTextures(width, height) {
      if (width === targetWidth && height === targetHeight && sceneTexture && postTexture) return;
      targetWidth = width;
      targetHeight = height;
      generation++;
      tileWidth = Math.max(1, Math.ceil(width / TILE_SIZE));
      tileHeight = Math.max(1, Math.ceil(height / TILE_SIZE));
      destroyFrameTextures();
      sceneTexture = device.createTexture({
        size: [width, height],
        format: sceneFormat,
        usage: GPUTextureUsage.RENDER_ATTACHMENT
          | GPUTextureUsage.TEXTURE_BINDING
          | GPUTextureUsage.COPY_SRC
          | GPUTextureUsage.STORAGE_BINDING,
      });
      focusTexture = device.createTexture({
        size: [width, height],
        format: 'rgba16float',
        usage: GPUTextureUsage.RENDER_ATTACHMENT
          | GPUTextureUsage.TEXTURE_BINDING
          | GPUTextureUsage.STORAGE_BINDING
          | GPUTextureUsage.COPY_SRC,
      });
      postTexture = device.createTexture({
        size: [width, height],
        format: 'rgba16float',
        usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST,
      });
      prevPostTexture = device.createTexture({
        size: [width, height],
        format: 'rgba16float',
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC,
      });
      accumTexture = device.createTexture({
        size: [width, height],
        format: 'rgba16float',
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.COPY_SRC,
      });
      sceneCopyTexture = device.createTexture({
        size: [width, height],
        format: sceneFormat,
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
      });
      // Low-res dual velocity tiles (ceil(res/16)): dominant + non-collinear second.
      // Lifetime matches other frame targets; never allocate full-res extras.
      velTileA = device.createTexture({
        size: [tileWidth, tileHeight],
        format: 'rgba16float',
        usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
      });
      velTileB = device.createTexture({
        size: [tileWidth, tileHeight],
        format: 'rgba16float',
        usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
      });
      velTileAltA = device.createTexture({
        size: [tileWidth, tileHeight],
        format: 'rgba16float',
        usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
      });
      velTileAltB = device.createTexture({
        size: [tileWidth, tileHeight],
        format: 'rgba16float',
        usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
      });
      gbufHit0 = createProStorageTexture(width, height, 'rgba32float', true, GPUTextureUsage.COPY_SRC);
      gbufHit1 = createProStorageTexture(width, height, 'rgba16float', true,
        primaryReadback ? GPUTextureUsage.COPY_SRC : 0);
      gbufHit2 = createProStorageTexture(width, height, 'rgba16float', true,
        primaryReadback ? GPUTextureUsage.COPY_SRC : 0);
      gbufHit3 = createProStorageTexture(width, height, 'rgba16float', true);
      litColorTexture = createProStorageTexture(width, height, 'rgba16float');
      fxColorTexture = createProStorageTexture(width, height, 'rgba16float', true, GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST);
      characterDepthTexture = device.createTexture({
        size: [width, height], format: 'depth32float', usage: GPUTextureUsage.RENDER_ATTACHMENT,
      });
      state.characterDepthView = characterDepthTexture.createView();
      const transferUsage = GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST;
      fxScratchTexture = createProStorageTexture(width, height, 'rgba16float', false, transferUsage);
      fxTempTexture = createProStorageTexture(width, height, 'rgba16float', false, transferUsage);
      fxTempReadbackReady = true;
      state.sceneTextureView = sceneTexture.createView();
      state.sceneCopyTextureView = sceneCopyTexture.createView();
      state.sceneStorageView = sceneTexture.createView();
      state.focusStorageView = focusTexture.createView();
      state.gbufHit0View = gbufHit0.createView();
      state.gbufHit1View = gbufHit1.createView();
      state.gbufHit2View = gbufHit2.createView();
      state.gbufHit3View = gbufHit3.createView();
      state.litColorView = litColorTexture.createView();
      state.fxColorView = fxColorTexture.createView();
      state.fxScratchView = fxScratchTexture.createView();
      state.fxTempView = fxTempTexture.createView();
      state.focusTextureView = focusTexture.createView();
      // Depth sample for monolithic character must not alias the focus color attachment.
      focusCopyTexture = device.createTexture({
        size: [width, height],
        format: 'rgba16float',
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
      });
      state.focusCopyTextureView = focusCopyTexture.createView();
      state.postTextureView = postTexture.createView();
      state.prevPostTextureView = prevPostTexture.createView();
      state.accumTextureView = accumTexture.createView();
      const velTileAView = velTileA.createView();
      const velTileBView = velTileB.createView();
      const velTileAltAView = velTileAltA.createView();
      const velTileAltBView = velTileAltB.createView();
      state.postBindGroups = postBuffers.map((buf) => device.createBindGroup({
        layout: postBindGroupLayout,
        entries: [
          { binding: 0, resource: state.sceneTextureView },
          { binding: 1, resource: state.postTextureView },
          { binding: 2, resource: { buffer: buf } },
          { binding: 3, resource: state.prevPostTextureView },
          { binding: 4, resource: state.accumTextureView },
          { binding: 5, resource: state.focusTextureView },
          { binding: 6, resource: velTileBView },
          { binding: 7, resource: velTileAltBView },
        ],
      }));
      state.postBindGroup = state.postBindGroups[0];
      state.tileMaxBindGroups = postBuffers.map((buf) => device.createBindGroup({
        layout: tileBindGroupLayout,
        entries: [
          { binding: 0, resource: state.focusTextureView },
          { binding: 1, resource: velTileAView },
          { binding: 2, resource: { buffer: buf } },
          { binding: 3, resource: state.focusTextureView },
          { binding: 4, resource: velTileAltAView },
        ],
      }));
      state.tileMaxBindGroup = state.tileMaxBindGroups[0];
      state.tileNeighborBindGroups = postBuffers.map((buf) => device.createBindGroup({
        layout: tileBindGroupLayout,
        entries: [
          { binding: 0, resource: velTileAView },
          { binding: 1, resource: velTileBView },
          { binding: 2, resource: { buffer: buf } },
          { binding: 3, resource: velTileAltAView },
          { binding: 4, resource: velTileAltBView },
        ],
      }));
      state.tileNeighborBindGroup = state.tileNeighborBindGroups[0];
      state.blitBindGroup = device.createBindGroup({
        layout: blitBindGroupLayout,
        entries: [
          { binding: 0, resource: blitSampler },
          { binding: 1, resource: state.postTextureView },
          { binding: 2, resource: { buffer: blitUniformBuffer } },
        ],
      });
    }

    return {
      requestAerialComparison() {
        aerialComparison ||= window.EngineWebGPUAerialComparison.create({ device,
          createFieldOwner: () => window.EngineWebGPUAerialField.create({ device }),
          analyze: window.EngineHDRPairStats.analyze });
        return aerialComparison.request();
      },
      getAerialComparisonStatus() { return aerialComparison?.getStatus() ?? { state: 'unrequested' }; },
      afterAerialComparisonSubmit() { aerialComparison?.submitted(); },
      abortAerialComparison(error) { aerialComparison?.abortUnsubmitted(error); },
      closeAerialComparison() { return aerialComparison?.close(); },
      requestRocketTracePairOracle() {
        if (!tracePairOracle) return Promise.reject(Error('Trace pair oracle is disabled'));
        return tracePairOracle.request();
      },
      getRocketTracePairOracleStatus() { return tracePairOracle?.getStatus() ?? { state: 'disabled', error: null, published: false }; },
      encodeRocketTracePairOracle(args) { return tracePairOracle?.encode(args) ?? false; },
      afterRocketTracePairOracleSubmit() { tracePairOracle?.submitted(); },
      abortRocketTracePairOracle(error) { tracePairOracle?.abortUnsubmitted(error); },
      closeRocketTracePairOracle() { return tracePairOracle?.close(); },
      getRocketTracePairOraclePublished() { return tracePairOracle?.getPublished() ?? null; },
      getFxTempReadbackTexture() {
        if (!fxTempReadback || !fxTempReadbackReady) throw Error('FX temp readback is not enabled/ready');
        return { texture: fxTempTexture, width: targetWidth, height: targetHeight, generation, format: 'rgba16float' };
      },
      getPrimaryReadbackTextures() {
        if (!primaryReadback || !gbufHit0 || !gbufHit2) throw Error('Primary hit readback is not enabled/ready');
        return { hit0: gbufHit0, hit1: gbufHit1, hit2: gbufHit2, width: targetWidth, height: targetHeight, generation };
      },
      copyMetricDepthForCharacter(encoder) {
        if(!rigidSceneHit0)rigidSceneHit0=device.createTexture({label:'rigid-scene-hit0',
          size:[targetWidth,targetHeight],format:'rgba32float',usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST});
        encoder.copyTextureToTexture({texture:gbufHit0},{texture:rigidSceneHit0},[targetWidth,targetHeight]);
        return rigidSceneHit0.createView();
      },
      state,
      ensurePostTextures,
      beginFrame(frame) {
        comparisonFrameSerial++;
        ensurePostTextures(frame.renderWidth || canvas.width, frame.renderHeight || canvas.height);
        state.canvasTextureView = context.getCurrentTexture().createView();
        state.firstPass = true;
        viewPassIndex = 0;
        glassTransport?.beginFrame();
        primaryGlassDemandOwner?.beginFrame();
        specularTransport?.beginFrame();
        directTransport?.beginFrame();
        glossyTransport?.beginFrame();
      },
      nextViewSlot(uniformBufferCount) {
        const slot = viewPassIndex % uniformBufferCount;
        currentViewSlot = slot;
        viewPassIndex++;
        return slot;
      },
      markViewDrawn() {
        state.firstPass = false;
      },
      copySceneForCharacter(encoder) {
        encoder.copyTextureToTexture(
          { texture: sceneTexture },
          { texture: sceneCopyTexture },
          [targetWidth, targetHeight],
        );
      },
      copyFocusForCharacter(encoder) {
        encoder.copyTextureToTexture(
          { texture: focusTexture },
          { texture: focusCopyTexture },
          [targetWidth, targetHeight],
        );
      },
      getWaterAdmissionViews() {
        if (!admittedPostTexture) {
          const create = label => device.createTexture({ label, size: [targetWidth, targetHeight], format: 'rgba16float',
            usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC });
          let output, history;
          try {
            output = create('frame-admitted-post'); history = create('frame-admitted-accum');
            admittedBlitBindGroup = device.createBindGroup({ layout: blitBindGroupLayout, entries: [
              { binding: 0, resource: blitSampler }, { binding: 1, resource: output.createView() },
              { binding: 2, resource: { buffer: blitUniformBuffer } },
            ] });
          } catch (error) { output?.destroy(); history?.destroy(); throw error; }
          admittedPostTexture = output; admittedAccumTexture = history;
        }
        return { candidate: state.postTextureView, previous: state.prevPostTextureView,
          accumulated: state.accumTextureView, output: admittedPostTexture.createView(),
          history: admittedAccumTexture.createView(), blitBindGroup: admittedBlitBindGroup };
      },
      copyPostToHistory(encoder, admitted = false) {
        if (admitted && (!admittedPostTexture || !admittedAccumTexture)) throw new Error('Frame admission targets required');
        encoder.copyTextureToTexture({ texture: admitted ? admittedPostTexture : postTexture }, { texture: prevPostTexture }, [targetWidth, targetHeight]);
        encoder.copyTextureToTexture({ texture: admitted ? admittedAccumTexture : postTexture }, { texture: accumTexture }, [targetWidth, targetHeight]);
      },
      getProBufferViews() {
        return {
          gbufHit0View: state.gbufHit0View,
          gbufHit1View: state.gbufHit1View,
          gbufHit2View: state.gbufHit2View,
          gbufHit3View: state.gbufHit3View,
          litColorView: state.litColorView,
          fxColorView: state.fxColorView,
          fxScratchView: state.fxScratchView,
          fxTempView: state.fxTempView,
          sceneOutView: state.sceneStorageView,
          focusOutView: state.focusStorageView,
        };
      },
      getLocalFogTextures() { return { color: fxColorTexture, depth: gbufHit0 }; },
      copyLateRasterAtmosphereInput(encoder,{x,y,width,height}) {
        if(![x,y,width,height].every(Number.isSafeInteger)||x<0||y<0||width<1||height<1||x+width>targetWidth||y+height>targetHeight)
          throw RangeError('Late raster atmosphere viewport');
        encoder.copyTextureToTexture({texture:fxColorTexture,origin:[x,y,0]},
          {texture:fxTempTexture,origin:[x,y,0]},[width,height]);
      },
      dispatchProRender(encoder, proPipelines, sceneBindGroup, proBufferBindGroups, proPassOptions = {}) {
        if(proPassOptions.deferOutput!==undefined&&typeof proPassOptions.deferOutput!=='boolean')throw TypeError('Pro deferOutput must be boolean');
        if(proPassOptions.deferOutput&&proPassOptions.outputOnly)throw Error('Cannot defer output-only dispatch');
        const plan = proPassOptions.outputOnly
          ? { passes: [proPassOptions.outputPassId || 'output'], atmosphereInput: null }
          : proPipelines.getDispatchPlan?.(proPassOptions)
            ?? { passes: proPipelines.getDispatchOrder(proPassOptions), atmosphereInput: 'fxTemp' };
        const passOrder = plan.passes;
        if (!proPassOptions.outputOnly && aerialComparison?.getStatus().state === 'requested'
            && !passOrder.includes('atmosphere')) {
          aerialComparison.abortUnsubmitted(Error('Aerial comparison needs a canonical atmosphere view'));
        }
        // Constrain every Pro pass to the active view rectangle (stereo/compare).
        // Shader proPixelCoord maps local gid → shared pixel via uEyeOffsetX.
        const viewWidth = Math.max(1, proPassOptions.viewWidth ?? targetWidth);
        const viewHeight = Math.max(1, proPassOptions.viewHeight ?? targetHeight);
        const viewOffsetX = proPassOptions.viewOffsetX ?? 0;
        const glossyCopyWidth = proPassOptions.viewWidth ?? targetWidth;
        const glossyCopyHeight = proPassOptions.viewHeight ?? targetHeight;
        if (passOrder.includes('glossyCopy') || passOrder.includes('indirectCopy')) {
          for (const [name, value] of [
            ['viewOffsetX', viewOffsetX], ['viewWidth', glossyCopyWidth], ['viewHeight', glossyCopyHeight],
          ]) {
            const minimum = name === 'viewOffsetX' ? 0 : 1;
            if (!Number.isSafeInteger(value) || value < minimum) throw new RangeError(`glossyCopy: invalid ${name}`);
          }
          if (viewOffsetX + glossyCopyWidth > targetWidth || glossyCopyHeight > targetHeight) {
            throw new RangeError('glossyCopy: view outside target');
          }
        }
        const wgX = Math.ceil(viewWidth / 8);
        const wgY = Math.ceil(viewHeight / 8);
        for (const passId of passOrder) {
          if(proPassOptions.deferOutput&&['output','outputDof'].includes(passId))continue;
          if (passId === 'direct') {
            directTransport ||= proPipelines.createDirectTransportResources(targetWidth, targetHeight);
            directTransport.encode(encoder, proPipelines.pipelines, sceneBindGroup, proBufferBindGroups.direct,
              viewWidth, viewHeight, currentViewSlot);
            continue;
          }
          if (passId === 'glass') {
            glassTransport ||= proPipelines.createGlassTransportResources(targetWidth, targetHeight);
            // Without Specular's full write, atmosphereGlass reads the Glass
            // passthrough on ordinary pixels. Keep that path unchanged.
            const safePlan = !proPassOptions.midPassIds && passOrder.slice(0, 4).join() === 'trace,direct,glass,specular';
            let prepareIndirect;
            if (safePlan && proPipelines.primaryGlassDemandRuntime) {
              primaryGlassDemandOwner ||= window.EnginePrimaryGlassDemand.create({ device,
                runtime: proPipelines.primaryGlassDemandRuntime, targetWidth, targetHeight,
                waterEnabled: proPipelines.primaryGlassDemandWater });
              prepareIndirect = plan => primaryGlassDemandOwner.prepare({ encoder, plan, slot: currentViewSlot,
                hit0: state.gbufHit0View, hit2: state.gbufHit2View, viewOffsetX });
            }
            glassTransport.encode(encoder, proPipelines.pipelines, sceneBindGroup, proBufferBindGroups.glass,
              viewWidth, viewHeight, currentViewSlot, { prepareIndirect,
                indirectDepths: proPipelines.primaryGlassDemandRuntime?.dispatchDepths });
            continue;
          }
          if (passId === 'specular') {
            specularTransport ||= proPipelines.createSpecularTransportResources(targetWidth, targetHeight);
            specularTransport.encode(encoder, proPipelines.pipelines, sceneBindGroup, proBufferBindGroups.specular,
              viewWidth, viewHeight, currentViewSlot);
            continue;
          }
          if (passId === 'glossyCopy' || passId === 'indirectCopy') {
            const forward = passId === 'glossyCopy';
            encoder.copyTextureToTexture(
              { texture: forward ? fxTempTexture : fxScratchTexture, origin: [viewOffsetX, 0, 0] },
              { texture: forward ? fxScratchTexture : fxTempTexture, origin: [viewOffsetX, 0, 0] },
              [glossyCopyWidth, glossyCopyHeight],
            );
            continue;
          }
          if (passId === 'glossy') {
            glossyTransport ||= proPipelines.createGlossyTransportResources(targetWidth, targetHeight);
            glossyTransport.encode(encoder, proPipelines.pipelines, sceneBindGroup, proBufferBindGroups.glossy,
              viewWidth, viewHeight, currentViewSlot);
            continue;
          }
          if (passId === 'atmosphere' && aerialComparison?.getStatus().state === 'requested') {
            try {
              const view = proPassOptions.aerialFieldView;
              if (!view?.atmosphereEnabled || view.cloudsEnabled || view.waterEnabled) {
                throw Error('Aerial comparison frame no longer has clear dry atmosphere');
              }
              aerialComparison.encode({ encoder, canonicalPipeline: proPipelines.pipelines.atmosphere,
                runtime: proPipelines.getAerialFieldComparisonRuntime(), sceneBindGroup,
                views: this.getProBufferViews(), input: plan.atmosphereInput,
                targetWidth, targetHeight, viewWidth, viewHeight, viewOffsetX,
                metadata: { serial: comparisonFrameSerial, generation, viewSlot: currentViewSlot,
                  source: proPipelines.reliefSourceCapability, view: proPassOptions.aerialFieldView } });
            } catch (error) { aerialComparison.abortUnsubmitted(error); }
          }
          const fieldRuntime = passId === 'atmosphere' ? proPipelines.getAerialFieldRuntime?.(proPassOptions.aerialFieldView) : null;
          if (fieldRuntime) {
            aerialField ||= window.EngineWebGPUAerialField.create({ device });
            aerialField.encode({ encoder, runtime: fieldRuntime, sceneBindGroup, views: this.getProBufferViews(),
              input: plan.atmosphereInput, targetWidth, targetHeight, viewWidth, viewHeight, viewOffsetX });
            continue;
          }
          if(proPipelines.hasSunLens?.(passId)&&!proPassOptions.sunLensBindGroup)
            throw Error('Sun lens transmission binding required');
          const pass = encoder.beginComputePass({ label: `pro-${passId}` });
          pass.setPipeline(proPipelines.pipelines[passId]);
          pass.setBindGroup(0, sceneBindGroup);
          const atmospherePass = passId === 'atmosphere' || passId === 'atmosphereClouds';
          pass.setBindGroup(1, atmospherePass && plan.atmosphereInput === 'litColor'
            ? proBufferBindGroups.atmosphereDirect : atmospherePass && plan.atmosphereInput === 'fxScratch'
              ? proBufferBindGroups.atmosphereGlass : proBufferBindGroups[atmospherePass ? 'atmosphere' : passId]);
          if(proPipelines.hasSunLens?.(passId))pass.setBindGroup(2,proPassOptions.sunLensBindGroup);
          if (passId === 'atmosphere' && proPipelines.cooperativeAtmosphere) {
            const grid = window.EngineShaderChunks.webgpuRay.getAtmosphereCooperativeDispatch(
              viewWidth, viewHeight, device.limits.maxComputeWorkgroupsPerDimension);
            pass.dispatchWorkgroups(grid.groupsX, grid.groupsY, grid.groupsZ);
          } else {
            pass.dispatchWorkgroups(wgX, wgY);
          }
          pass.end();
          if (passId === 'trace') {
            const traceContext = {
              hit0: state.gbufHit0View, hit2: state.gbufHit2View,
              targetWidth, targetHeight, viewWidth, viewHeight, viewOffsetX,
            };
            proPassOptions.afterPrimaryTrace?.(traceContext);
            if (tracePairOracle?.getStatus().state === 'requested') {
              proPassOptions.encodeTracePairOracle?.({
                encoder,
                sceneBindGroup,
                viewWidth,
                viewHeight,
                viewOffsetX,
                targetWidth,
                targetHeight,
                generation,
              });
            }
          }
        }
      },
      dispose: destroyFrameTextures,
    };
  }

  window.EngineWebGPUFrameTargets = {
    createWebGPUFrameTargets,
    createRocketTracePairOracle,
    admitRocketTracePairOracleCapture,
    TRACE_PAIR_ORACLE_CONTRACT: Object.freeze({
      sampleCount: TRACE_PAIR_ORACLE_SAMPLE_COUNT,
      rowBytes: TRACE_PAIR_ORACLE_ROW_BYTES,
      stagingByteBudget: TRACE_PAIR_ORACLE_STAGING_BYTE_BUDGET,
      reportByteBudget: TRACE_PAIR_ORACLE_REPORT_BYTE_BUDGET,
      hit2FlagsF16Offset: TRACE_PAIR_ORACLE_HIT2_FLAGS_F16_OFFSET,
    }),
  };
})();
