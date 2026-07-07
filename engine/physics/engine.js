(function () {
  const BodyPhysics = window.EngineBodyPhysics;

  const BACKEND_ORDER = ['jolt', 'wasm', 'js'];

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
      return !!(jolt.body?.ready && jolt.body.stepBody);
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
        const mod = await import('https://cdn.jsdelivr.net/npm/jolt-physics/dist/jolt-physics.wasm-compat.js');
        jolt.module = mod;
        jolt.body = window.EngineJoltBody?.createJoltBodyAdapter(mod) ?? { ready: false };
        jolt.ready = true;
      } catch (e) {
        jolt.error = e;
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

      if (backend === 'jolt') {
        const hit = runJoltBodyStep({
          ...args,
          locoDelta,
          sphereFloats,
        });
        if (hit?.contacts) contacts.push(...hit.contacts);
        playerCtrl.isGrounded = playerCtrl.isOnBodySurface(player);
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
        playerCtrl.applyLocomotion(
          dt, player, playerUp, dirX, dirY, dirZ, dirLen, playerHasMoveInput, playerIsSprinting, true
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

      const orbitalRing = args.orbitalRing;
      if (orbitalRing && window.EngineRing) {
        const ringHit = window.EngineRing.collideSphereWithRing(player, orbitalRing, playerUp, dot3);
        if (ringHit.grounded) playerCtrl.isGrounded = true;
      }

      playerCtrl.pushOffDecorativeSpheres();
      playerCtrl.finalizeGroundContact(playerUp);

      return {
        contacts,
        playerGrounded: playerCtrl.isGrounded,
        backendUsed: activeBackend,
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
    };
  }

  window.EnginePhysics = {
    LAYER: 'physics',
    createPhysicsEngine,
  };
})();
