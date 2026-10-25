(function () {
  /**
   * Per-view presented motion history. Commit only after an actual scene render
   * submission — never on frame-gen skips. Stereo/compare views are independent.
   */
  function createMotionHistory() {
    const views = new Map();

    function keyFor(viewId) {
      return viewId == null ? 'mono' : String(viewId);
    }

    function get(viewId) {
      const key = keyFor(viewId);
      if (!views.has(key)) {
        views.set(key, {
          camera: null,
          sphereWorld: null,
          character: null,
          motionValid: false,
        });
      }
      return views.get(key);
    }

    function snapshotCharacter(character) {
      if (!character?.viewProj || !character?.model) return null;
      return {
        viewProj: character.viewProj instanceof Float32Array
          ? new Float32Array(character.viewProj)
          : Float32Array.from(character.viewProj),
        model: character.model instanceof Float32Array
          ? new Float32Array(character.model)
          : Float32Array.from(character.model),
      };
    }

    return {
      getCamera(viewId) {
        return get(viewId).camera;
      },
      getSphereWorld(viewId) {
        return get(viewId).sphereWorld;
      },
      getCharacter(viewId) {
        return get(viewId).character;
      },
      isValid(viewId) {
        return get(viewId).motionValid;
      },
      reset(viewId) {
        if (viewId == null) {
          views.clear();
          return;
        }
        views.delete(keyFor(viewId));
      },
      resetAll() {
        views.clear();
      },
      /**
       * Snapshot previous camera + sphere + optional character matrices after a
       * real present. sphereWorld should be Float64Array absolute centers.
       * character: { viewProj, model } Float32Array[16] per view.
       */
      commit(viewId, camera, sphereWorld, character) {
        const slot = get(viewId);
        slot.camera = camera ? { ...camera } : null;
        if (sphereWorld) {
          if (!slot.sphereWorld || slot.sphereWorld.length !== sphereWorld.length) {
            slot.sphereWorld = new Float64Array(sphereWorld.length);
          }
          slot.sphereWorld.set(sphereWorld);
        } else {
          slot.sphereWorld = null;
        }
        if (character !== undefined) {
          slot.character = snapshotCharacter(character);
        }
        slot.motionValid = !!(slot.camera && slot.sphereWorld);
      },
      commitCharacter(viewId, character) {
        const slot = get(viewId);
        slot.character = snapshotCharacter(character);
      },
    };
  }

  /**
   * Production per-view character matrix history used by engine/character.
   * Skin prevPositions stay once/frame; projection/model are per viewId.
   */
  function createCharacterViewMotion({
    getModelMatrix,
    getPositions,
    getPrevPositions,
    getNormals,
    getUvs,
    getIndexCount,
    getBounds,
    buildViewProj,
  }) {
    const viewMotion = new Map();
    const pendingViewCommits = [];
    let motionPoseValid = false;

    function viewMotionKey(view) {
      if (view?.viewId != null) return String(view.viewId);
      if (view?.id != null) return String(view.id);
      return 'mono';
    }

    function snapshotEyeModel(camPos) {
      const eyeModel = new Float32Array(getModelMatrix());
      const eye = camPos || { x: 0, y: 0, z: 0 };
      eyeModel[12] -= eye.x || 0;
      eyeModel[13] -= eye.y || 0;
      eyeModel[14] -= eye.z || 0;
      return eyeModel;
    }

    return {
      get motionPoseValid() {
        return motionPoseValid;
      },
      set motionPoseValid(value) {
        motionPoseValid = !!value;
      },
      createViewDrawState(view) {
        const key = viewMotionKey(view);
        const viewProj = new Float32Array(16);
        buildViewProj(viewProj, view);
        const eyeModel = snapshotEyeModel(view.camPos);
        const slot = viewMotion.get(key);
        const prevView = slot?.viewProj ? new Float32Array(slot.viewProj) : new Float32Array(viewProj);
        const prevModel = slot?.model ? new Float32Array(slot.model) : new Float32Array(eyeModel);
        const width = Math.max(1, view.width ?? view.resolutionWidth ?? 1);
        const height = Math.max(1, view.height ?? view.resolutionHeight ?? 1);
        return {
          modelMatrix: eyeModel,
          viewProjMatrix: viewProj,
          prevModelMatrix: prevModel,
          prevViewProjMatrix: prevView,
          motionValid: motionPoseValid && !!slot?.valid,
          rasterVisible: window.EngineVisibility?.boundsVisible(
            getBounds?.(), eyeModel, viewProj, { width, height },
          ) ?? true,
          screenYBias: 0,
          positions: getPositions(),
          prevPositions: getPrevPositions(),
          normals: getNormals(),
          uvs: getUvs(),
          indexCount: getIndexCount(),
          viewId: key,
          viewport: {
            x: view.x || 0,
            y: view.y || 0,
            width,
            height,
          },
        };
      },
      notePresentedView(drawState) {
        if (!drawState?.viewProjMatrix || !drawState?.modelMatrix) return;
        pendingViewCommits.push({
          id: drawState.viewId != null ? String(drawState.viewId) : 'mono',
          viewProj: drawState.viewProjMatrix,
          model: drawState.modelMatrix,
        });
      },
      noteCulledView(drawState) {
        if (!drawState) return;
        pendingViewCommits.push({
          id: drawState.viewId != null ? String(drawState.viewId) : 'mono',
          culled: true,
        });
      },
      /**
       * Apply queued per-view matrix commits. Caller advances skin prevPositions.
       * Returns the last commit (or null) so shared prev* matrices can track it.
       */
      commitPresentedViews() {
        if (pendingViewCommits.length === 0) {
          motionPoseValid = true;
          return null;
        }
        let last = null;
        for (const entry of pendingViewCommits) {
          if (entry.culled) {
            // Re-entry has no presented previous matrix for this eye.
            viewMotion.delete(entry.id);
            continue;
          }
          viewMotion.set(entry.id, {
            viewProj: new Float32Array(entry.viewProj),
            model: new Float32Array(entry.model),
            valid: true,
          });
          last = entry;
        }
        pendingViewCommits.length = 0;
        motionPoseValid = true;
        return last;
      },
      resetMotionCorrespondence() {
        motionPoseValid = false;
        viewMotion.clear();
        pendingViewCommits.length = 0;
      },
      /** Test/debug access to per-view slots. */
      getViewMotion(viewId) {
        return viewMotion.get(viewMotionKey({ viewId }));
      },
    };
  }

  /**
   * CPU mirror of shader proPixelCoord + dispatch sizing for view rectangles.
   * Threads with local coords outside view resolution do not write.
   */
  function proViewPixelDomain({ gidX, gidY, viewWidth, viewHeight, eyeOffsetX = 0 }) {
    if (gidX >= viewWidth || gidY >= viewHeight) {
      return { pixelX: -1, pixelY: -1, inView: false };
    }
    return {
      pixelX: gidX + eyeOffsetX,
      pixelY: gidY,
      inView: true,
    };
  }

  function proViewDispatchSize(viewWidth, viewHeight, workgroup = 8) {
    return {
      wgX: Math.ceil(Math.max(1, viewWidth) / workgroup),
      wgY: Math.ceil(Math.max(1, viewHeight) / workgroup),
      threadsX: Math.ceil(Math.max(1, viewWidth) / workgroup) * workgroup,
      threadsY: Math.ceil(Math.max(1, viewHeight) / workgroup) * workgroup,
    };
  }

  window.EngineMotionHistory = {
    createMotionHistory,
    createCharacterViewMotion,
    proViewPixelDomain,
    proViewDispatchSize,
  };
})();
