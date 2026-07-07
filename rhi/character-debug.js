(function () {
  function enabled() {
    try {
      return new URLSearchParams(window.location.search).has('chardebug');
    } catch {
      return false;
    }
  }

  function transformPoint(m, x, y, z) {
    return {
      x: m[0] * x + m[4] * y + m[8] * z + m[12],
      y: m[1] * x + m[5] * y + m[9] * z + m[13],
      z: m[2] * x + m[6] * y + m[10] * z + m[14],
    };
  }

  function projectNdc(viewProj, x, y, z) {
    const cx = viewProj[0] * x + viewProj[4] * y + viewProj[8] * z + viewProj[12];
    const cy = viewProj[1] * x + viewProj[5] * y + viewProj[9] * z + viewProj[13];
    const cz = viewProj[2] * x + viewProj[6] * y + viewProj[10] * z + viewProj[14];
    const cw = viewProj[3] * x + viewProj[7] * y + viewProj[11] * z + viewProj[15];
    const w = Math.abs(cw) > 1e-6 ? cw : 1e-6;
    return { x: cx / w, y: cy / w, z: cz / w, w };
  }

  function boundsY(positions, count) {
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < count; i++) {
      const y = positions[i * 3 + 1];
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
    return { minY, maxY };
  }

  function createCharacterDebug() {
    let lastLogMs = 0;
    const state = {
      uploadOk: false,
      pipelineOk: false,
      bindGroupOk: false,
      drawCount: 0,
      skipReason: null,
      lastLighting: null,
      lastViewport: null,
    };

    function noteUpload(info) {
      Object.assign(state, info, { uploadOk: true });
      if (!enabled()) return;
      console.info('[CHAR_DEBUG] upload', info);
    }

    function noteDraw(info) {
      state.drawCount += 1;
      state.lastLighting = info.lighting || null;
      state.lastViewport = info.viewport || null;
      if (info.skipReason) state.skipReason = info.skipReason;
      if (!enabled()) return;
      const now = performance.now();
      if (now - lastLogMs < 2000) return;
      lastLogMs = now;
      console.info('[CHAR_DEBUG] draw', JSON.stringify({
        drawCount: state.drawCount,
        tris: Math.floor((info.indexCount || 0) / 3),
        verts: info.vertexCount,
        labMode: info.lighting?.labMode,
        lineLights: info.lighting?.lineLightCount,
        bindGroupOk: info.bindGroupOk,
        modelPos: info.modelPos,
        bakedY: info.bakedBoundsY,
        worldY: info.worldBoundsY,
        footNdc: info.footNdc,
        headNdc: info.headNdc,
        skipReason: info.skipReason || null,
      }));
    }

    function buildDrawProbe(drawState) {
      if (!drawState?.positions || !drawState.viewProjMatrix || !drawState.modelMatrix) return {};
      const n = Math.min(drawState.vertexCount || Math.floor(drawState.positions.length / 3), 50000);
      const baked = boundsY(drawState.positions, n);
      let wMinY = Infinity;
      let wMaxY = -Infinity;
      let foot = null;
      let head = null;
      const m = drawState.modelMatrix;
      const vp = drawState.viewProjMatrix;
      for (let i = 0; i < n; i++) {
        const px = drawState.positions[i * 3];
        const py = drawState.positions[i * 3 + 1];
        const pz = drawState.positions[i * 3 + 2];
        const wp = transformPoint(m, px, py, pz);
        wMinY = Math.min(wMinY, wp.y);
        wMaxY = Math.max(wMaxY, wp.y);
        if (py <= baked.minY + 1e-4) foot = projectNdc(vp, wp.x, wp.y, wp.z);
        if (py >= baked.maxY - 1e-4) head = projectNdc(vp, wp.x, wp.y, wp.z);
      }
      return {
        bakedBoundsY: baked,
        worldBoundsY: { minY: wMinY, maxY: wMaxY },
        modelPos: { x: m[12], y: m[13], z: m[14] },
        footNdc: foot,
        headNdc: head,
      };
    }

    function report() {
      return {
        enabled: enabled(),
        ...state,
        hint: enabled()
          ? 'Logs emit every 2s with prefix [CHAR_DEBUG]. Copy console output and send.'
          : 'Add ?chardebug=1 to URL and reload, then copy [CHAR_DEBUG] lines.',
      };
    }

    window.__CHAR_REPORT__ = report;
    if (enabled()) {
      console.info('[CHAR_DEBUG] enabled — logs every 2s. Run __CHAR_REPORT__() anytime.');
    }

    return { noteUpload, noteDraw, buildDrawProbe, report, enabled };
  }

  window.EngineCharacterDebug = { createCharacterDebug, enabled };
})();
