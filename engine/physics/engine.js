(function () {
  const BodyPhysics = window.EngineBodyPhysics;

  const BACKEND_ORDER = ['jolt', 'wasm', 'js'];
  /** Local vendor path — build/dev copy from node_modules/jolt-physics (no CDN). */
  const JOLT_MODULE_URL = '/vendor/jolt-physics/dist/jolt-physics.wasm-compat.js';

  /** Physics engine facade — Jolt / WASM / JS with auto-fallback. World coords always double in JS. */
  function createPhysicsEngine({
    maxSpheres,
    floatsPerSphere,
    useWasmBodyPhysics,
    surfaceFrameAnchor = null,
  }) {
    const sphereFloats = maxSpheres * floatsPerSphere;
    const wasm = {
      ready: false,
      loaded: false,
      step: null,
      stepBodyLocal: null,
      bufferView: null,
      memory: null,
      error: null,
    };
    const jolt = {
      ready: false,
      loading: false,
      error: null,
      module: null,
      body: null,
    };
    let preferredBackend = 'jolt';
    let activeBackend = 'js';

    function backendOrder() {
      if (preferredBackend === 'js') return ['js'];
      if (preferredBackend === 'wasm') return ['wasm', 'js'];
      if (preferredBackend === 'jolt') return BACKEND_ORDER;
      return BACKEND_ORDER;
    }

    function canUseJolt() {
      return !!(jolt.body?.ready && typeof jolt.body.stepBody === 'function' && !jolt.body.stub);
    }

    function canUseWasm() {
      if (!useWasmBodyPhysics || !wasm.loaded || !wasm.bufferView) return false;
      return Boolean(wasm.stepBodyLocal);
    }

    function resolveBackend() {
      for (const candidate of backendOrder()) {
        if (candidate === 'jolt' && canUseJolt()) {
          activeBackend = 'jolt';
          return 'jolt';
        }
        if (candidate === 'wasm' && canUseWasm()) {
          activeBackend = 'wasm';
          return 'wasm';
        }
        if (candidate === 'js') {
          activeBackend = 'js';
          return 'js';
        }
      }
      activeBackend = 'js';
      return 'js';
    }

    function getStatus() {
      resolveBackend();
      if (activeBackend === 'jolt') {
        return { text: 'Jolt body', active: true, backend: 'jolt' };
      }
      if (activeBackend === 'wasm') {
        return { text: 'WASM body (double anchor)', active: true, backend: 'wasm' };
      }
      if (preferredBackend === 'jolt' && jolt.loading) {
        return { text: 'Jolt loading…', active: false, backend: 'jolt-fallback' };
      }
      if (preferredBackend === 'jolt' && jolt.error) {
        return { text: 'Jolt unavailable, fallback', active: false, backend: 'jolt-fallback' };
      }
      if (preferredBackend !== 'js' && wasm.loaded && !canUseWasm()) {
        return { text: 'WASM unavailable, JS fallback', active: false, backend: 'wasm-fallback' };
      }
      return { text: 'JS (fallback)', active: true, backend: 'js' };
    }

    async function bootWasm() {
      try {
        const mod = await import('../../pkg/physics_wasm.js');
        await mod.default();
        const mem = (typeof mod.memory === 'function' ? mod.memory() : mod.memory)
          ?? (typeof mod.get_physics_memory === 'function' ? mod.get_physics_memory() : null);
        if (!mem?.buffer) {
          wasm.error = 'no memory';
          return false;
        }
        const ptr = mod.get_physics_buffer_ptr();
        const len = mod.physics_buffer_len();
        wasm.memory = mem;
        wasm.bufferView = new Float32Array(mem.buffer, ptr, len);
        wasm.step = mod.physics_step;
        wasm.stepBodyLocal = mod.physics_step_planet_local || null;
        wasm.loaded = Boolean(wasm.stepBodyLocal);
        wasm.ready = wasm.loaded && useWasmBodyPhysics;
        wasm.error = wasm.ready ? null : (wasm.loaded ? null : 'old wasm');
        return wasm.loaded;
      } catch (e) {
        wasm.error = e;
        console.warn('Physics WASM not loaded:', e);
        return false;
      }
    }

    async function loadJolt() {
      if (jolt.ready || jolt.loading) return jolt.ready;
      jolt.loading = true;
      jolt.error = null;
      try {
        const mod = await import(JOLT_MODULE_URL);
        const factory = mod.default;
        if (typeof factory !== 'function') {
          throw new Error('jolt-physics default export is not an async factory');
        }
        const Jolt = await factory();
        jolt.module = Jolt;
        const adapter = window.EngineJoltBody?.createJoltBodyAdapter(Jolt);
        jolt.body = adapter ?? { ready: false, stepBody: null, stub: true };
        jolt.ready = canUseJolt();
        if (!jolt.ready) {
          jolt.error = jolt.body?.stub ? 'stub adapter' : 'Jolt adapter not ready';
        }
      } catch (e) {
        jolt.error = e;
        jolt.ready = false;
        jolt.body = { ready: false, stepBody: null, stub: true };
        console.warn('Jolt physics module not loaded:', e);
      } finally {
        jolt.loading = false;
      }
      return jolt.ready;
    }

    function setBackendMode(mode) {
      preferredBackend = mode;
    }

    function runJoltBodyStep(args) {
      return jolt.body.stepBody(args);
    }

    function stepPlayer(args) {
      const {
        player,
        playerUp,
        playerCtrl,
        dirX,
        dirY,
        dirZ,
        dirLen,
        playerHasMoveInput,
        playerIsSprinting,
        bodyCenter,
        bodyRadius,
        floorBounceGlobal,
        objBounceGlobal,
        damping,
        getBodyUp,
        dot3,
        resolveSphereBoxCollisions,
        sceneObjects,
        playerIndex,
        spheres,
        queueCollisionAudio,
        dt,
        g,
      } = args;

      const locoDelta = playerCtrl.applyLocomotion(
        dt, player, playerUp, dirX, dirY, dirZ, dirLen, playerHasMoveInput, playerIsSprinting, false
      );
      const boxCollisionArgs = {
        spheres,
        sceneObjects,
        playerIndex,
        dot3,
        objBounceGlobal,
      };
      const contacts = [];
      const backend = resolveBackend();
      let solverOwnsRing = false;
      let solverOwnsTerrain = false;
      if (args.terrainPatch && backend !== 'jolt') {
        throw new Error('Resident DEM requires active Jolt; refusing base-sphere fallback');
      }

      if (backend === 'jolt') {
        const hit = runJoltBodyStep({
          ...args,
          locoDelta,
          sphereFloats,
          sceneRevision: args.sceneRevision,
          colliderRevision: args.colliderRevision,
          gravityScale: args.gravityScale,
        });
        if (hit?.contacts) contacts.push(...hit.contacts);
        solverOwnsRing = hit?.shellOwned === true;
        solverOwnsTerrain = hit?.terrainOwned === true;
        // Solver contacts own sphere/box support; do not apply legacy flat snap
        // or decorative-sphere push that would invalidate supported box contacts.
        playerCtrl.isGrounded = !!(hit?.grounded);
      } else if (backend === 'wasm') {
        const wasmHit = BodyPhysics.runWasmBodyStep({
          physicsWasm: { ...wasm, stepBodyLocal: wasm.stepBodyLocal },
          spheres,
          playerIndex,
          player,
          sphereFloats,
          dt,
          g,
          bodyCenter,
          bodyRadius,
          floorBounceGlobal,
          objBounceGlobal,
          locoDelta,
          damping,
          surfaceFrameAnchor,
          getBodyUp,
          getFeetOffset: () => playerCtrl.getFeetOffset(),
          characterReady: !!playerCtrl.characterLayer?.ready,
          playerHasMoveInput,
          dot3,
          queueCollisionAudio,
        });
        playerCtrl.snapToGround(player, playerUp);
        playerCtrl.isGrounded = playerCtrl.isOnBodySurface(player);
        if (resolveSphereBoxCollisions({ ...boxCollisionArgs, playerUp, dt })) {
          playerCtrl.isGrounded = true;
        }
        if (wasmHit.playerHit > 0 || wasmHit.impact > 0.01) {
          contacts.push({
            position: { x: wasmHit.cx, y: wasmHit.cy, z: wasmHit.cz },
            impact: wasmHit.impact,
            playerHit: wasmHit.playerHit > 0,
          });
        }
      } else {
        // The delta calculation above already advanced the speed ramp.
        playerCtrl.applyLocomotion(
          dt, player, playerUp, dirX, dirY, dirZ, dirLen, playerHasMoveInput, playerIsSprinting, true, false
        );
        const jsResult = BodyPhysics.runJsBodyStep({
          spheres,
          playerIndex,
          player,
          dt,
          g,
          bodyCenter,
          bodyRadius,
          floorBounceGlobal,
          objBounceGlobal,
          getPlayerFeetOffset: () => playerCtrl.getFeetOffset(),
          isPlayerOnBody: (body) => playerCtrl.isOnBodySurface(body),
          playerHasMoveInput,
          getBodyUp,
          dot3,
          queueCollisionAudio,
          flatGravity: !!args.flatGravity,
        });
        playerCtrl.isGrounded = jsResult.isGrounded;
        playerCtrl.snapToGround(player, playerUp);
        playerCtrl.isGrounded = playerCtrl.isOnBodySurface(player);
        if (resolveSphereBoxCollisions({ ...boxCollisionArgs, playerUp, dt })) {
          playerCtrl.isGrounded = true;
        }
      }

      // Only one owner may resolve the ring boundary during this step.
      const orbitalRing = args.orbitalRing;
      if (orbitalRing && window.EngineRing && !solverOwnsRing) {
        const ringHit = window.EngineRing.collideSphereWithRing(player, orbitalRing, playerUp, dot3);
        if (ringHit.grounded) playerCtrl.isGrounded = true;
      }

      if (backend !== 'jolt') {
        playerCtrl.pushOffDecorativeSpheres();
        playerCtrl.finalizeGroundContact(playerUp);
      }

      return {
        contacts,
        playerGrounded: playerCtrl.isGrounded,
        backendUsed: activeBackend,
        terrainCollisionOwner: args.terrainPatch ? (solverOwnsTerrain ? 'jolt' : 'none') : 'none',
        ringCollisionOwner: orbitalRing ? (solverOwnsRing ? 'jolt' : 'manual') : 'none',
      };
    }

    return {
      wasm,
      jolt,
      sphereFloats,
      getStatus,
      setBackendMode,
      getBackendMode: () => preferredBackend,
      getActiveBackend: () => {
        resolveBackend();
        return activeBackend;
      },
      bootWasm,
      loadJolt,
      stepPlayer,
      joltModuleUrl: JOLT_MODULE_URL,
    };
  }

  window.EnginePhysics = {
    LAYER: 'physics',
    createPhysicsEngine,
    JOLT_MODULE_URL,
  };
})();
