(function () {
  const LAYER_NON_MOVING = 0;
  const LAYER_MOVING = 1;
  const REBASE_LIMIT = 180;
  const GROUND_EXTENT = 400;
  const GROUND_HALF_THICK = 0.5;
  const GROUND_NORMAL_MIN = 0.35;
  /** Omit planet-tangent ground above this altitude (orbit ~200 km). */
  const PLANET_GROUND_ALT_MAX = 40;
  const POS_SYNC_EPS = 1e-4;
  const VEL_SYNC_EPS = 1e-4;
  const DEFAULT_CONVEX_RADIUS = 0.05;
  const PACKAGE_VERSION = '1.1.0';
  /** Body UserData roles — must match native jolt-settings.h / jolt.rs. */
  const ROLE_PLAYER = 1;
  const ROLE_DYNAMIC = 2;
  const ROLE_GROUND = 3;
  const ROLE_STATIC_WALL = 4;
  const ROLE_RING = 5;
  const terrainIds = new WeakMap();
  let nextTerrainId = 1;

  function activeIndices(args) {
    const interest = args.physicsInterest;
    if (interest == null) return null;
    function indices(value, count, name) {
      if (!Array.isArray(value)) throw new Error(`physicsInterest.${name} must be an array`);
      let previous = -1;
      for (const index of value) {
        if (!Number.isInteger(index) || index <= previous || index >= count) {
          throw new Error(`physicsInterest.${name} requires sorted unique source indices`);
        }
        previous = index;
      }
      return value;
    }
    const sphereIndices = indices(interest.sphereIndices, args.spheres?.length || 0, 'sphereIndices');
    const objectIndices = indices(interest.objectIndices, args.sceneObjects?.length || 0, 'objectIndices');
    if (!sphereIndices.includes(args.playerIndex)) throw new Error('physicsInterest must retain player');
    return { sphereIndices, objectIndices };
  }

  function terrainGeometryKey(args) {
    const patch = args.terrainPatch;
    if (!patch) return '|terrain:none';
    if (!patch.mesh || !patch.transform || typeof patch.queryWorld !== 'function') {
      throw new Error('Jolt terrain requires a validated runtime patch');
    }
    if (!terrainIds.has(patch)) terrainIds.set(patch, nextTerrainId++);
    return `|terrain:${terrainIds.get(patch)}:${args.terrainRevision ?? 0}`;
  }

  function clamp01(v) {
    return Math.max(0, Math.min(1, v));
  }

  /** Resolve authored static role; never infer from dimensions. */
  function resolveStaticRole(desc) {
    const authored = desc?.physicsRole || desc?.physics_role;
    if (authored === 'ground' || desc?.role === 'planet-tangent') return ROLE_GROUND;
    if (authored === 'static-wall' || authored === 'staticWall') return ROLE_STATIC_WALL;
    if (authored === 'ring') return ROLE_RING;
    return ROLE_STATIC_WALL;
  }

  function isJoltRuntime(Jolt) {
    return !!(Jolt && typeof Jolt.JoltInterface === 'function' && typeof Jolt.SphereShape === 'function');
  }

  function toLocal(world, anchor) {
    return {
      x: world.x - anchor.x,
      y: world.y - anchor.y,
      z: world.z - anchor.z,
    };
  }

  function toWorld(local, anchor) {
    return {
      x: local.x + anchor.x,
      y: local.y + anchor.y,
      z: local.z + anchor.z,
    };
  }

  function quant3(v, digits = 4) {
    if (!v) return '0,0,0';
    return `${(+v.x).toFixed(digits)},${(+v.y).toFixed(digits)},${(+v.z).toFixed(digits)}`;
  }

  function boxConvexRadius(half) {
    const minHalf = Math.min(
      Math.abs(half?.x || 0),
      Math.abs(half?.y || 0),
      Math.abs(half?.z || 0)
    );
    if (!(minHalf > 0)) return 0;
    // Jolt requires convex radius strictly below the smallest half-extent.
    return Math.min(DEFAULT_CONVEX_RADIUS, minHalf * 0.5);
  }

  /**
   * Max radial gap between a planet-tangent plane and the true sphere
   * at horizontal distance `d` from the tangent point: R - sqrt(R^2 - d^2).
   */
  function planetTangentError(bodyRadius, horizontalDistance) {
    const R = bodyRadius;
    const d = Math.min(Math.abs(horizontalDistance), R);
    if (!(R > 0)) return 0;
    return R - Math.sqrt(Math.max(0, R * R - d * d));
  }

  function playerAltitude(args, player) {
    if (!args?.bodyCenter || !(args.bodyRadius > 1) || !player?.pos) return 0;
    const dx = player.pos.x - args.bodyCenter.x;
    const dy = player.pos.y - args.bodyCenter.y;
    const dz = player.pos.z - args.bodyCenter.z;
    return Math.hypot(dx, dy, dz) - args.bodyRadius;
  }

  function shouldIncludePlanetGround(args, player) {
    if (args.flatGravity || !(args.bodyRadius > 1)) return false;
    return playerAltitude(args, player) < PLANET_GROUND_ALT_MAX;
  }

  function includeGroundForCoverage(args,player){
    if(!shouldIncludePlanetGround(args,player))return false;
    if(!args.terrainPatch)return true;
    if(args.terrainExteriorPlanetGround!==true)return false;
    const local=args.terrainPatch.worldToLocal(player.pos),grid=args.terrainPatch.grid;
    if(!grid||![local.x,local.z].every(Number.isFinite))throw Error('Terrain exterior requires a finite local grid');
    return local.x<grid.minX||local.x>grid.maxX||local.z<grid.minZ||local.z>grid.maxZ;
  }

  function ringShellApi() {
    return typeof window !== 'undefined' ? window.EngineRingShell : null;
  }

  function resolveOrbitalRing(args) {
    const RS = ringShellApi();
    if (!RS) return null;
    return RS.descFromOrbitalRing(args?.orbitalRing || args?.ringShell || null);
  }

  function axesToQuat(Jolt, axisX, axisY, axisZ, own) {
    const mat = new Jolt.Mat44();
    const x = new Jolt.Vec3(axisX.x, axisX.y, axisX.z);
    const y = new Jolt.Vec3(axisY.x, axisY.y, axisY.z);
    const z = new Jolt.Vec3(axisZ.x, axisZ.y, axisZ.z);
    const t = new Jolt.Vec3(0, 0, 0);
    own.temps += 5;
    mat.SetAxisX(x);
    mat.SetAxisY(y);
    mat.SetAxisZ(z);
    mat.SetTranslation(t);
    const quat = mat.GetQuaternion();
    const out = new Jolt.Quat(quat.GetX(), quat.GetY(), quat.GetZ(), quat.GetW());
    own.temps += 1;
    Jolt.destroy(x); own.temps -= 1;
    Jolt.destroy(y); own.temps -= 1;
    Jolt.destroy(z); own.temps -= 1;
    Jolt.destroy(t); own.temps -= 1;
    Jolt.destroy(mat); own.temps -= 1;
    return out;
  }

  function orthonormalBasis(up) {
    const len = Math.hypot(up.x, up.y, up.z) || 1;
    const y = { x: up.x / len, y: up.y / len, z: up.z / len };
    const tmp = Math.abs(y.y) < 0.9 ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 };
    const x = {
      x: tmp.y * y.z - tmp.z * y.y,
      y: tmp.z * y.x - tmp.x * y.z,
      z: tmp.x * y.y - tmp.y * y.x,
    };
    const xLen = Math.hypot(x.x, x.y, x.z) || 1;
    x.x /= xLen;
    x.y /= xLen;
    x.z /= xLen;
    const z = {
      x: x.y * y.z - x.z * y.y,
      y: x.z * y.x - x.x * y.z,
      z: x.x * y.y - x.y * y.x,
    };
    return { axisX: x, axisY: y, axisZ: z };
  }

  /**
   * Shared collider description contract (browser + future native Jolt).
   * Positions stay double/world; consumers convert to a local float frame.
   * Distant planetary ground is omitted — keep the sim anchor near the player.
   */
  function describeColliders({
    sceneObjects = [],
    spheres = [],
    playerIndex = 0,
    bodyCenter,
    bodyRadius = 0,
    flatGravity = false,
    getBodyUp,
    includePlanetGround,
    orbitalRing = null,
    ringShell = null,
    terrainPatch = null,
    terrainExteriorPlanetGround = false,
    physicsInterest = null,
  }) {
    const colliders = [];
    const interest = activeIndices({ spheres, sceneObjects, playerIndex, physicsInterest });
    const player = spheres[playerIndex];
    const coverageGround=includeGroundForCoverage({flatGravity,bodyRadius,bodyCenter,terrainPatch,terrainExteriorPlanetGround},player);
    const needsPlanetGround=terrainPatch?coverageGround&&includePlanetGround!==false
      :includePlanetGround!=null?!!includePlanetGround:coverageGround;
    if (terrainPatch) {
      terrainGeometryKey({ terrainPatch });
      colliders.push({ type: 'mesh', role: 'geographic-terrain', physicsRole: 'ground',
        motion: 'static', mesh: terrainPatch.mesh, transform: terrainPatch.transform });
    }
    if (needsPlanetGround) {
      const sample = player?.pos || { x: 0, y: 0, z: 0 };
      const up = getBodyUp ? getBodyUp(sample) : { x: 0, y: 1, z: 0 };
      const basis = orthonormalBasis(up);
      const surface = {
        x: bodyCenter.x + up.x * bodyRadius,
        y: bodyCenter.y + up.y * bodyRadius,
        z: bodyCenter.z + up.z * bodyRadius,
      };
      colliders.push({
        type: 'box',
        role: 'planet-tangent',
        physicsRole: 'ground',
        motion: 'static',
        center: {
          x: surface.x - up.x * GROUND_HALF_THICK,
          y: surface.y - up.y * GROUND_HALF_THICK,
          z: surface.z - up.z * GROUND_HALF_THICK,
        },
        axes: [basis.axisX, basis.axisY, basis.axisZ],
        half: { x: GROUND_EXTENT, y: GROUND_HALF_THICK, z: GROUND_EXTENT },
        restitution: 0.0,
        friction: 0.9,
      });
    }
    for (const objectIndex of interest?.objectIndices || sceneObjects.keys()) {
      const obj = sceneObjects[objectIndex];
      if (obj?.type !== 'box') continue;
      colliders.push({
        type: 'box',
        role: 'scene',
        name: obj.name || null,
        physicsRole: obj.physicsRole || obj.physics_role || 'static-wall',
        motion: 'static',
        center: { x: obj.center.x, y: obj.center.y, z: obj.center.z },
        axes: [obj.axisX, obj.axisY, obj.axisZ],
        half: { x: obj.half.x, y: obj.half.y, z: obj.half.z },
        convexRadius: boxConvexRadius(obj.half),
        restitution: obj.restitution ?? 0.25,
        friction: obj.friction ?? 0.4,
      });
    }
    for (let i = 0; i < spheres.length; i++) {
      if (interest && !interest.sphereIndices.includes(i)) continue;
      const s = spheres[i];
      colliders.push({
        type: 'sphere',
        role: i === playerIndex ? 'player' : 'dynamic',
        motion: 'dynamic',
        index: i,
        center: { x: s.pos.x, y: s.pos.y, z: s.pos.z },
        radius: s.radius,
        mass: s.mass,
        restitution: s.restitution,
        friction: s.friction,
      });
    }
    const ringDesc = resolveOrbitalRing({ orbitalRing, ringShell });
    const ringOwned = !!(ringDesc && ringShellApi());
    return {
      version: 2,
      flatGravity: !!flatGravity,
      bodyCenter: bodyCenter ? { x: bodyCenter.x, y: bodyCenter.y, z: bodyCenter.z } : null,
      bodyRadius,
      includePlanetGround: needsPlanetGround,
      orbitalRing: ringDesc,
      colliders,
      limitations: {
        orbitalRing: ringOwned ? 'jolt-shell' : (ringDesc ? 'missing-ring-shell-helper' : 'n/a'),
        planetCurvature: terrainPatch ? 'terrain-mesh' : (needsPlanetGround ? 'tangent-plane-bounded' : 'omitted-or-n/a'),
        maxTangentErrorAtRebase: needsPlanetGround
          ? planetTangentError(bodyRadius, REBASE_LIMIT)
          : 0,
      },
    };
  }

  /**
   * Explicit scene/collider revision contract.
   * Prefer caller revisions; otherwise fingerprint geometry (not dynamic world positions).
   */
  function sceneGeometryKey(args) {
    const interest = activeIndices(args);
    const interestKey = interest
      ? `|interest:s${interest.sphereIndices.join(',')}:o${interest.objectIndices.join(',')}` : '';
    const terrainKey = terrainGeometryKey(args);
    const ring = resolveOrbitalRing(args);
    const ringKey = ring
      ? `|ring:${(+ring.majorRadius).toFixed(3)}|t:${(+ring.tubeRadius).toFixed(4)}|c:${quant3(ring.center, 1)}`
      : '|ring:none';
    if (args.sceneRevision != null || args.colliderRevision != null) {
      const player = args.player || args.spheres?.[args.playerIndex];
      const planet = includeGroundForCoverage(args, player) ? 1 : 0;
      return `rev:${args.sceneRevision ?? 0}|col:${args.colliderRevision ?? 0}|n:${args.spheres?.length || 0}|pg:${planet}|fg:${!!args.flatGravity}|R:${args.bodyRadius || 0}${ringKey}${interestKey}${terrainKey}`;
    }
    const objs = args.sceneObjects || [];
    const player = args.player || args.spheres?.[args.playerIndex];
    const planet = includeGroundForCoverage(args, player) ? 1 : 0;
    let key = `fg:${!!args.flatGravity}|R:${args.bodyRadius || 0}|pg:${planet}|boxes:${objs.length}|sph:${args.spheres?.length || 0}${ringKey}`;
    for (let i = 0; i < objs.length; i++) {
      const o = objs[i];
      if (o?.type !== 'box') continue;
      key += `|b:${o.name || i}@${quant3(o.center, 2)}|h:${quant3(o.half, 4)}|x:${quant3(o.axisX, 4)}|y:${quant3(o.axisY, 4)}|z:${quant3(o.axisZ, 4)}`;
    }
    const spheres = args.spheres || [];
    for (let i = 0; i < spheres.length; i++) {
      const s = spheres[i];
      key += `|s${i}:r${(+s.radius).toFixed(4)},m${(+s.mass).toFixed(4)}`;
    }
    return key + interestKey + terrainKey;
  }

  function resolveGravity(args) {
    let g = Number.isFinite(args.g) ? args.g : 9.81;
    if (Number.isFinite(args.gravityScale)) g *= args.gravityScale;
    return g;
  }

  function createJoltBodyAdapter(Jolt) {
    if (!isJoltRuntime(Jolt)) {
      return {
        ready: false,
        stepBody: null,
        destroy: null,
        describeColliders,
        sceneGeometryKey,
        planetTangentError,
        version: PACKAGE_VERSION,
        stub: true,
      };
    }

    const own = { temps: 0 };

    const state = {
      jolt: null,
      physicsSystem: null,
      bodyInterface: null,
      anchor: { x: 0, y: 0, z: 0 },
      up: { x: 0, y: 1, z: 0 },
      sphereBodies: [],
      sphereIds: [],
      staticBodies: [],
      staticIds: [],
      terrainBody: null,
      sceneFingerprint: null,
      contactScratch: [],
      playerGrounded: false,
      sleepSupport: false,
      supportKeys: new Set(),
      tmpVec3: null,
      tmpRVec3: null,
      tmpQuat: null,
      contactListener: null,
      playerBodyIdValue: -1,
      floorBounce: 0.6,
      objectBounce: 0.8,
      contactPolicyError: null,
      lastCombinedRestitution: 0,
      lastRestitutionPersisted: false,
      lastSupportFloor: false,
      addedRestitutionApplies: 0,
      persistedRestitutionApplies: 0,
      rebuildCount: 0,
      staticRebuildCount: 0,
      dynamicRebuildCount: 0,
      posSyncCount: 0,
      velSyncCount: 0,
      identityQuat: null,
      ringDesc: null,
      ringPatches: [],
      ringAngle: 0,
      ringRebuildCount: 0,
      shellOwned: false,
      shellError: null,
      // Shell lifetime counters (native WASM / RefTarget, not JS wrapper counts).
      shellSettingsDestroyed: 0,
      shellResultsDestroyed: 0,
      shellVec3Destroyed: 0,
      shellCreateFailures: 0,
      lastShellShapeRefAtHandoff: 0,
      terrainSwapCount: 0,
      terrainFatalError: null,
      terrainTxnGeneration: 0,
      pendingTerrainTxn: null,
    };

    function bodyIdSnapshot(id) {
      if (!id || typeof id.GetIndexAndSequenceNumber !== 'function') return null;
      return id.GetIndexAndSequenceNumber();
    }

    function stripTerrainGeometryKey(key) {
      if (!key) return '';
      return String(key).replace(/\|terrain:[^|]*/g, '');
    }

    function invalidatePendingTerrainTxn(reason) {
      const txn = state.pendingTerrainTxn;
      if (!txn) return;
      txn._invalidate(reason || 'terrain transaction invalidated');
      state.pendingTerrainTxn = null;
    }

    function joltFreeMemory() {
      if (state.jolt && typeof state.jolt.sGetFreeMemory === 'function') {
        return state.jolt.sGetFreeMemory();
      }
      if (typeof Jolt._emscripten_bind_JoltInterface_sGetFreeMemory_0 === 'function') {
        return Jolt._emscripten_bind_JoltInterface_sGetFreeMemory_0();
      }
      return null;
    }

    function joltTotalMemory() {
      if (state.jolt && typeof state.jolt.sGetTotalMemory === 'function') {
        return state.jolt.sGetTotalMemory();
      }
      if (typeof Jolt._emscripten_bind_JoltInterface_sGetTotalMemory_0 === 'function') {
        return Jolt._emscripten_bind_JoltInterface_sGetTotalMemory_0();
      }
      return null;
    }

    function setupFiltering(settings) {
      const objectFilter = new Jolt.ObjectLayerPairFilterTable(2);
      objectFilter.EnableCollision(LAYER_NON_MOVING, LAYER_MOVING);
      objectFilter.EnableCollision(LAYER_MOVING, LAYER_MOVING);
      const bpNonMoving = new Jolt.BroadPhaseLayer(0);
      const bpMoving = new Jolt.BroadPhaseLayer(1);
      const bpInterface = new Jolt.BroadPhaseLayerInterfaceTable(2, 2);
      bpInterface.MapObjectToBroadPhaseLayer(LAYER_NON_MOVING, bpNonMoving);
      bpInterface.MapObjectToBroadPhaseLayer(LAYER_MOVING, bpMoving);
      settings.mObjectLayerPairFilter = objectFilter;
      settings.mBroadPhaseLayerInterface = bpInterface;
      settings.mObjectVsBroadPhaseLayerFilter = new Jolt.ObjectVsBroadPhaseLayerFilterTable(
        settings.mBroadPhaseLayerInterface,
        2,
        settings.mObjectLayerPairFilter,
        2
      );
      // Filters are owned by JoltSettings / JoltInterface after construction.
    }

    function destroyBodies(list, ids) {
      const bi = state.bodyInterface;
      if (!bi) return;
      for (let i = 0; i < ids.length; i++) {
        const id = ids[i];
        if (!id) continue;
        bi.RemoveBody(id);
        bi.DestroyBody(id);
      }
      list.length = 0;
      ids.length = 0;
    }

    function destroyRingPatchBody(patch) {
      const bi = state.bodyInterface;
      if (!bi || !patch?.bodyId) return;
      bi.RemoveBody(patch.bodyId);
      bi.DestroyBody(patch.bodyId);
      // Body Release()s its Shape RefTarget. Construction settings / ShapeResult
      // were already destroyed at handoff in addRingShellCompound.
      patch.bodyId = null;
      patch.body = null;
    }

    function destroyRingPatches() {
      if (!state.bodyInterface) {
        state.ringPatches = [];
        return;
      }
      for (const patch of state.ringPatches) {
        destroyRingPatchBody(patch);
      }
      state.ringPatches = [];
    }

    function destroyWorld() {
      if (!state.jolt) return;
      invalidatePendingTerrainTxn('world destroyed');
      state.terrainBody?.destroy();
      state.terrainBody = null;
      destroyRingPatches();
      destroyBodies(state.sphereBodies, state.sphereIds);
      destroyBodies(state.staticBodies, state.staticIds);
      if (state.contactListener) {
        state.physicsSystem.SetContactListener(null);
        Jolt.destroy(state.contactListener);
        state.contactListener = null;
      }
      if (state.tmpVec3) Jolt.destroy(state.tmpVec3);
      if (state.tmpRVec3) Jolt.destroy(state.tmpRVec3);
      if (state.tmpQuat) Jolt.destroy(state.tmpQuat);
      if (state.identityQuat) Jolt.destroy(state.identityQuat);
      state.tmpVec3 = null;
      state.tmpRVec3 = null;
      state.tmpQuat = null;
      state.identityQuat = null;
      Jolt.destroy(state.jolt);
      state.jolt = null;
      state.physicsSystem = null;
      state.bodyInterface = null;
      state.sceneFingerprint = null;
      state.playerBodyIdValue = -1;
      state.supportKeys.clear();
      state.sleepSupport = false;
      state.anchor = { x: 0, y: 0, z: 0 };
      state.ringDesc = null;
      state.ringAngle = 0;
      state.shellOwned = false;
      state.shellError = null;
      state.terrainTxnGeneration += 1;
      state.terrainFatalError = null;
      if (own.temps !== 0) {
        console.warn(`Jolt adapter temp leak on destroy: liveTemps=${own.temps}`);
      }
    }

    function createWorld(args = {}) {
      destroyWorld();
      const settings = new Jolt.JoltSettings();
      settings.mMaxWorkerThreads = 0;
      setupFiltering(settings);
      state.jolt = new Jolt.JoltInterface(settings);
      Jolt.destroy(settings);
      state.physicsSystem = state.jolt.GetPhysicsSystem();
      state.bodyInterface = state.physicsSystem.GetBodyInterface();
      state.tmpVec3 = new Jolt.Vec3(0, 0, 0);
      state.tmpRVec3 = new Jolt.RVec3(0, 0, 0);
      state.tmpQuat = Jolt.Quat.prototype.sIdentity();
      state.identityQuat = Jolt.Quat.prototype.sIdentity();
      // Match native contact budget: tessellation + convex + numeric.
      const RS = ringShellApi();
      if ((RS || args.terrainPatch) && typeof state.physicsSystem.GetPhysicsSettings === 'function') {
        const physSettings = state.physicsSystem.GetPhysicsSettings();
        const slop = Math.min(0.02, Math.max(1e-4, (RS?.CONTACT_ERROR_BUDGET ?? 0.005) * 0.4));
        physSettings.mPenetrationSlop = slop;
        physSettings.mLinearCastThreshold = 0.05;
        physSettings.mLinearCastMaxPenetration = 0.001;
        state.physicsSystem.SetPhysicsSettings(physSettings);
        const actual = state.physicsSystem.GetPhysicsSettings();
        if (Math.abs(actual.mPenetrationSlop - slop) > 1e-6
            || Math.abs(actual.mLinearCastThreshold - 0.05) > 1e-6
            || Math.abs(actual.mLinearCastMaxPenetration - 0.001) > 1e-6) {
          throw new Error('Jolt contact CCD/settings readback mismatch');
        }
      }
      state.contactListener = new Jolt.ContactListenerJS();
      state.contactListener.OnContactValidate = () => Jolt.ValidateResult_AcceptAllContactsForThisBodyPair;
      state.contactListener.OnContactAdded = (body1, body2, manifold, settings) => {
        handleContact(body1, body2, manifold, true);
        applyContactRestitution(body1, body2, manifold, settings, false);
      };
      state.contactListener.OnContactPersisted = (body1, body2, manifold, settings) => {
        handleContact(body1, body2, manifold, false);
        applyContactRestitution(body1, body2, manifold, settings, true);
      };
      state.contactListener.OnContactRemoved = (subShapePair) => {
        try {
          const pair = Jolt.wrapPointer(subShapePair, Jolt.SubShapeIDPair);
          const id1 = pair.GetBody1ID().GetIndexAndSequenceNumber();
          const id2 = pair.GetBody2ID().GetIndexAndSequenceNumber();
          const playerId = state.playerBodyIdValue;
          if (playerId < 0) return;
          const key = id1 === playerId ? id2 : (id2 === playerId ? id1 : -1);
          if (key < 0) return;
          state.supportKeys.delete(key);
          // Do not clear sleepSupport here: sleep often emits ContactRemoved.
          // Active frames refresh sleepSupport after the step.
        } catch (_) {
          // Defensive: removal bookkeeping must not abort the step.
        }
      };
      state.physicsSystem.SetContactListener(state.contactListener);
    }

    function isSupportFloor(roleA, roleB, b1, b2, manifold) {
      const aDyn = roleA === ROLE_DYNAMIC;
      const bDyn = roleB === ROLE_DYNAMIC;
      if (aDyn === bDyn) return false;
      const man = Jolt.wrapPointer(manifold, Jolt.ContactManifold);
      const n = man.mWorldSpaceNormal;
      let nx = n.GetX();
      let ny = n.GetY();
      let nz = n.GetZ();
      // Jolt's manifold normal moves body 2 out of collision.
      if (aDyn) {
        nx = -nx;
        ny = -ny;
        nz = -nz;
      }
      const up = state.up;
      return nx * up.x + ny * up.y + nz * up.z > GROUND_NORMAL_MIN;
    }

    function applyContactRestitution(body1, body2, manifold, settingsPtr, persisted) {
      try {
        const b1 = Jolt.wrapPointer(body1, Jolt.Body);
        const b2 = Jolt.wrapPointer(body2, Jolt.Body);
        const settings = Jolt.wrapPointer(settingsPtr, Jolt.ContactSettings);
        const roleA = Number(b1.GetUserData());
        const roleB = Number(b2.GetUserData());
        const ra = b1.GetRestitution();
        const rb = b2.GetRestitution();
        const obj = clamp01(state.objectBounce);
        const floor = clamp01(state.floorBounce);
        let combined = 0;
        let supportFloor = false;
        if (roleA === ROLE_PLAYER || roleB === ROLE_PLAYER) {
          combined = 0;
        } else if (roleA === ROLE_DYNAMIC && roleB === ROLE_DYNAMIC) {
          // Legacy sphere-sphere average (not max).
          combined = obj * 0.5 * (ra + rb);
        } else if (
          (roleA === ROLE_DYNAMIC && roleB === ROLE_GROUND)
          || (roleB === ROLE_DYNAMIC && roleA === ROLE_GROUND)
          || (roleA === ROLE_DYNAMIC && roleB === ROLE_RING)
          || (roleB === ROLE_DYNAMIC && roleA === ROLE_RING)
        ) {
          // Only supporting Ground/Ring faces use floorBounce.
          if (isSupportFloor(roleA, roleB, b1, b2, manifold)) {
            const dyn = roleA === ROLE_DYNAMIC ? ra : rb;
            combined = dyn * obj * floor;
            supportFloor = true;
          } else {
            combined = obj * ra * rb;
          }
        } else if (
          (roleA === ROLE_DYNAMIC && roleB === ROLE_STATIC_WALL)
          || (roleB === ROLE_DYNAMIC && roleA === ROLE_STATIC_WALL)
        ) {
          combined = obj * ra * rb;
        } else {
          combined = obj * 0.5 * (ra + rb);
        }
        combined = clamp01(combined);
        settings.mCombinedRestitution = combined;
        if (persisted) state.persistedRestitutionApplies += 1;
        else state.addedRestitutionApplies += 1;
        // Probe snapshot: ignore player pairs so sphere/floor policy stays visible.
        if (roleA !== ROLE_PLAYER && roleB !== ROLE_PLAYER) {
          state.lastCombinedRestitution = combined;
          state.lastRestitutionPersisted = !!persisted;
          state.lastSupportFloor = supportFloor;
        }
      } catch (error) {
        // Never throw through WASM: report after Step returns instead.
        state.contactPolicyError ||= `Jolt contact restitution failed: ${error?.message || error}`;
      }
    }

    function handleContact(body1, body2, manifold, isNew) {
      const b1 = Jolt.wrapPointer(body1, Jolt.Body);
      const b2 = Jolt.wrapPointer(body2, Jolt.Body);
      const id1 = b1.GetID().GetIndexAndSequenceNumber();
      const id2 = b2.GetID().GetIndexAndSequenceNumber();
      const playerId = state.playerBodyIdValue;
      if (playerId < 0 || (id1 !== playerId && id2 !== playerId)) return;
      const man = Jolt.wrapPointer(manifold, Jolt.ContactManifold);
      const n = man.mWorldSpaceNormal;
      const nx = n.GetX();
      const ny = n.GetY();
      const nz = n.GetZ();
      const fromPlayerIs1 = id1 === playerId;
      const px = fromPlayerIs1 ? -nx : nx;
      const py = fromPlayerIs1 ? -ny : ny;
      const pz = fromPlayerIs1 ? -nz : nz;
      const up = state.up;
      const support = px * up.x + py * up.y + pz * up.z;
      const otherId = fromPlayerIs1 ? id2 : id1;
      if (support > GROUND_NORMAL_MIN) {
        state.playerGrounded = true;
        state.supportKeys.add(otherId);
        state.sleepSupport = true;
      } else {
        state.supportKeys.delete(otherId);
      }
      if (!isNew && !state.playerGrounded) return;
      const pen = man.mPenetrationDepth || 0;
      state.contactScratch.push({
        position: toWorld({
          x: man.mBaseOffset.GetX(),
          y: man.mBaseOffset.GetY(),
          z: man.mBaseOffset.GetZ(),
        }, state.anchor),
        impact: Math.min(1, Math.abs(pen) * 2),
        playerHit: true,
        normal: { x: px, y: py, z: pz },
      });
    }

    function addStaticBox(desc) {
      const bi = state.bodyInterface;
      const local = toLocal(desc.center, state.anchor);
      state.tmpRVec3.Set(local.x, local.y, local.z);
      const rot = axesToQuat(Jolt, desc.axes[0], desc.axes[1], desc.axes[2], own);
      const halfVec = new Jolt.Vec3(desc.half.x, desc.half.y, desc.half.z);
      own.temps += 1;
      const convex = desc.convexRadius != null ? desc.convexRadius : boxConvexRadius(desc.half);
      const shape = new Jolt.BoxShape(halfVec, convex, null);
      Jolt.destroy(halfVec);
      own.temps -= 1;
      const settings = new Jolt.BodyCreationSettings(
        shape,
        state.tmpRVec3,
        rot,
        Jolt.EMotionType_Static,
        LAYER_NON_MOVING
      );
      settings.mFriction = desc.friction ?? 0.4;
      settings.mRestitution = desc.restitution ?? 0.25;
      settings.mUserData = resolveStaticRole(desc);
      const body = bi.CreateBody(settings);
      bi.AddBody(body.GetID(), Jolt.EActivation_DontActivate);
      Jolt.destroy(settings);
      Jolt.destroy(rot);
      own.temps -= 1;
      state.staticBodies.push(body);
      state.staticIds.push(body.GetID());
      return body;
    }

    function addRingShellCompound(ringDesc, range, patchId) {
      const RS = ringShellApi();
      if (!RS) throw new Error('EngineRingShell helper missing');
      const bi = state.bodyInterface;
      const hulls = RS.tessellateRingShellHulls(ringDesc, range, state.anchor);
      if (!hulls.length) return null;

      // Ownership (jolt-physics / Jolt RefTarget):
      // - ArrayVec3::push_back copies Vec3 by value → destroy temps after push.
      // - CompoundShapeSettings::AddShape AddRefs child ShapeSettings; origin is
      //   copied → destroy origin Vec3; do NOT destroy/Release hull settings
      //   while the compound settings still hold them.
      // - ShapeSettings::Create returns ShapeResult holding Ref<Shape>; Get()
      //   borrows that pointer (no extra Release). BodyCreationSettings AddRefs.
      // - After CreateBody: destroy BodyCreationSettings, ShapeResult, then
      //   compound settings (Releases child hull settings + cached shape Ref).
      //   Body retains the live Shape. Never Jolt.destroy a RefTarget Shape.
      const compound = new Jolt.StaticCompoundShapeSettings();
      let compoundAlive = true;
      let result = null;
      let bodySettings = null;
      let pendingHull = null;
      let body = null;
      let bodyAdded = false;
      try {
        for (let h = 0; h < hulls.length; h++) {
          const hull = hulls[h];
          const hullSettings = new Jolt.ConvexHullShapeSettings();
          pendingHull = hullSettings;
          hullSettings.mMaxConvexRadius = RS.CONVEX_RADIUS;
          const pts = hullSettings.mPoints;
          pts.reserve(hull.points.length);
          for (let p = 0; p < hull.points.length; p++) {
            const pt = hull.points[p];
            const v = new Jolt.Vec3(pt[0], pt[1], pt[2]);
            try {
              pts.push_back(v);
            } finally {
              Jolt.destroy(v);
              state.shellVec3Destroyed += 1;
            }
          }
          const origin = new Jolt.Vec3(
            hull.originLocal.x,
            hull.originLocal.y,
            hull.originLocal.z
          );
          try {
            compound.AddShape(origin, state.identityQuat, hullSettings, 0);
            pendingHull = null;
          } finally {
            Jolt.destroy(origin);
            state.shellVec3Destroyed += 1;
          }
          // hullSettings Ref now owned by compound — do not destroy/Release here.
        }

        result = compound.Create();
        if (result.HasError()) {
          state.shellCreateFailures += 1;
          const err = result.GetError().c_str();
          throw new Error(`ring shell compound failed: ${err}`);
        }
        const shape = result.Get();
        state.lastShellShapeRefAtHandoff = typeof shape.GetRefCount === 'function'
          ? shape.GetRefCount()
          : 0;
        state.tmpRVec3.Set(0, 0, 0);
        bodySettings = new Jolt.BodyCreationSettings(
          shape,
          state.tmpRVec3,
          state.identityQuat,
          Jolt.EMotionType_Static,
          LAYER_NON_MOVING
        );
        bodySettings.mFriction = 0.55;
        bodySettings.mRestitution = 0.0;
        bodySettings.mUserData = ROLE_RING;
        body = bi.CreateBody(bodySettings);
        if (!body) {
          state.shellCreateFailures += 1;
          throw new Error('ring shell CreateBody failed');
        }
        bi.AddBody(body.GetID(), Jolt.EActivation_DontActivate);
        bodyAdded = true;
        Jolt.destroy(bodySettings);
        bodySettings = null;
        // Drop ShapeResult + compound settings; body keeps the Shape RefTarget.
        Jolt.destroy(result);
        result = null;
        state.shellResultsDestroyed += 1;
        Jolt.destroy(compound);
        compoundAlive = false;
        state.shellSettingsDestroyed += 1;

        return {
          id: patchId,
          i0: range.i0,
          i1: range.i1,
          body,
          bodyId: body.GetID(),
        };
      } catch (error) {
        if (body) {
          if (bodyAdded) bi.RemoveBody(body.GetID());
          bi.DestroyBody(body.GetID());
        }
        // Before AddShape succeeds the compound has no Ref to this setting.
        if (pendingHull) Jolt.destroy(pendingHull);
        if (bodySettings) {
          try { Jolt.destroy(bodySettings); } catch (_) { /* best-effort */ }
          bodySettings = null;
        }
        if (result) {
          try { Jolt.destroy(result); } catch (_) { /* best-effort */ }
          result = null;
          state.shellResultsDestroyed += 1;
        }
        if (compoundAlive) {
          // Releases AddRef'd ConvexHullShapeSettings; safe on Create failure too.
          try { Jolt.destroy(compound); } catch (_) { /* best-effort */ }
          compoundAlive = false;
          state.shellSettingsDestroyed += 1;
        }
        throw error;
      }
    }

    function liveRingBodyArcs(args, dt) {
      const RS = ringShellApi();
      const ring = state.ringDesc;
      if (!RS || !ring || !args?.spheres) return [];
      const arcs = [];
      for (let i = 0; i < args.spheres.length; i++) {
        const s = args.spheres[i];
        const body = state.sphereBodies[i];
        let pos = s.pos;
        let vel = s.vel;
        if (body) {
          const p = body.GetPosition();
          const v = body.GetLinearVelocity();
          pos = toWorld({ x: p.GetX(), y: p.GetY(), z: p.GetZ() }, state.anchor);
          vel = { x: v.GetX(), y: v.GetY(), z: v.GetZ() };
        }
        const angle = RS.unwrapRingAngle(ring, state.ringAngle, pos);
        if (i === (args.playerIndex ?? 0)) state.ringAngle = angle;
        const tangent = { x: -Math.sin(angle), y: 0, z: Math.cos(angle) };
        const arcSpeed = vel.x * tangent.x + vel.y * tangent.y + vel.z * tangent.z;
        arcs.push({
          angle,
          radius: s.radius,
          arcSpeed,
        });
      }
      // Keep absolute unwrap reference near any body if player missing.
      if (arcs.length && (args.playerIndex == null || !args.spheres[args.playerIndex])) {
        state.ringAngle = arcs[0].angle;
      }
      return arcs;
    }

    function authoredRingBodyArcs(args) {
      const RS = ringShellApi();
      const ring = state.ringDesc;
      if (!RS || !ring || !args?.spheres) return [];
      const sample = args.player?.pos || args.spheres[args.playerIndex]?.pos || args.spheres[0]?.pos;
      if (sample) state.ringAngle = RS.ringAngle(ring, sample);
      return args.spheres.map((s) => ({
        angle: RS.unwrapRingAngle(ring, state.ringAngle, s.pos),
        radius: s.radius,
        arcSpeed: 0,
      }));
    }

    function rangesEqual(a, b) {
      if (a.length !== b.length) return false;
      for (let i = 0; i < a.length; i++) {
        if (a[i].i0 !== b[i].i0 || a[i].i1 !== b[i].i1) return false;
      }
      return true;
    }

    function ensureRingPatches(args, dt, force) {
      const RS = ringShellApi();
      const ring = state.ringDesc;
      if (!RS || !ring) {
        if (state.ringPatches.length) destroyRingPatches();
        state.shellOwned = false;
        return false;
      }
      const bodies = force
        ? authoredRingBodyArcs(args)
        : liveRingBodyArcs(args, dt);
      const desired = RS.patchClustersForBodies(ring.majorRadius, bodies, dt);
      if (!force) {
        const active = state.ringPatches.map((p) => ({ i0: p.i0, i1: p.i1 }));
        if (rangesEqual(active, desired)) return false;
        const activeCovers = active.length > 0
          && RS.allBodiesCovered(ring.majorRadius, active, bodies, dt);
        const desiredCovers = RS.allBodiesCovered(ring.majorRadius, desired, bodies, dt);
        if (activeCovers && !desiredCovers) return false;
        if (activeCovers && desiredCovers && rangesEqual(active, desired)) return false;
      }

      const desiredWithIds = desired.map((r) => ({
        id: RS.patchStableId(r),
        range: r,
      }));

      let created = 0;
      for (const item of desiredWithIds) {
        const existing = state.ringPatches.find(
          (p) => p.id === item.id && p.i0 === item.range.i0 && p.i1 === item.range.i1
        );
        if (existing) continue;
        const staleIdx = state.ringPatches.findIndex((p) => p.id === item.id);
        if (staleIdx >= 0) {
          const stale = state.ringPatches[staleIdx];
          destroyRingPatchBody(stale);
          state.ringPatches.splice(staleIdx, 1);
        }
        const patch = addRingShellCompound(ring, item.range, item.id);
        if (patch) {
          state.ringPatches.push(patch);
          created += 1;
        }
      }

      const desiredIds = new Set(desiredWithIds.map((d) => d.id));
      const kept = [];
      for (const patch of state.ringPatches) {
        if (desiredIds.has(patch.id)) {
          kept.push(patch);
        } else {
          destroyRingPatchBody(patch);
        }
      }
      kept.sort((a, b) => a.id - b.id);
      const dedup = [];
      for (const p of kept) {
        if (dedup.length && dedup[dedup.length - 1].id === p.id) continue;
        dedup.push(p);
      }
      state.ringPatches = dedup;
      if (force || created > 0) {
        state.ringRebuildCount += 1;
        state.staticRebuildCount += 1;
      }
      state.shellOwned = state.ringPatches.length > 0;
      return created > 0 || force;
    }

    function addDynamicSphere(sphere, index, playerIndex) {
      const bi = state.bodyInterface;
      const local = toLocal(sphere.pos, state.anchor);
      state.tmpRVec3.Set(local.x, local.y, local.z);
      const shape = new Jolt.SphereShape(Math.max(1e-3, sphere.radius), null);
      const settings = new Jolt.BodyCreationSettings(
        shape,
        state.tmpRVec3,
        state.identityQuat,
        Jolt.EMotionType_Dynamic,
        LAYER_MOVING
      );
      settings.mFriction = sphere.friction ?? 0.4;
      // Preserve authored restitution; multipliers apply in ContactListener.
      settings.mRestitution = sphere.restitution ?? 0.2;
      settings.mUserData = index === playerIndex ? ROLE_PLAYER : ROLE_DYNAMIC;
      settings.mOverrideMassProperties = Jolt.EOverrideMassProperties_CalculateInertia;
      settings.mMassPropertiesOverride.mMass = Math.max(1e-3, sphere.mass || 1);
      if (index === playerIndex) {
        settings.mLinearDamping = 0.05;
      }
      // Hollow shell walls need CCD for player and props (high-speed ceiling/side).
      if (index === playerIndex || state.ringDesc) {
        settings.mMotionQuality = Jolt.EMotionQuality_LinearCast;
      }
      const body = bi.CreateBody(settings);
      bi.AddBody(body.GetID(), Jolt.EActivation_Activate);
      Jolt.destroy(settings);
      state.sphereBodies[index] = body;
      state.sphereIds[index] = body.GetID();
      if (index === playerIndex) {
        state.playerBodyIdValue = body.GetID().GetIndexAndSequenceNumber();
      }
      return body;
    }

    function rebuildStatics(args) {
      invalidatePendingTerrainTxn('statics rebuilt');
      state.terrainTxnGeneration += 1;
      state.terrainBody?.destroy();
      state.terrainBody = null;
      destroyBodies(state.staticBodies, state.staticIds);
      destroyRingPatches();
      const player = args.player || args.spheres[args.playerIndex];
      const desc = describeColliders({
        ...args,
        includePlanetGround: includeGroundForCoverage(args, player),
      });
      for (const c of desc.colliders) {
        if (c.type === 'box' && c.motion === 'static') addStaticBox(c);
        if (c.type === 'mesh' && c.role === 'geographic-terrain') {
          const factory = window.EngineWaterTerrain;
          if (!factory) throw new Error('EngineWaterTerrain mesh factory required for geographic terrain');
          if (!ringShellApi() && typeof state.physicsSystem.GetPhysicsSettings === 'function') {
            const settings = state.physicsSystem.GetPhysicsSettings();
            settings.mPenetrationSlop = 0.002;
            settings.mLinearCastThreshold = 0.05;
            settings.mLinearCastMaxPenetration = 0.001;
            state.physicsSystem.SetPhysicsSettings(settings);
          }
          state.terrainBody = createTerrainBodyFromArgs(args, { addToWorld: true });
        }
      }
      state.ringDesc = resolveOrbitalRing(args);
      if (state.ringDesc && !ringShellApi()) {
        state.shellError = 'EngineRingShell helper missing — cannot own orbital shell';
        state.shellOwned = false;
      } else if (state.ringDesc) {
        state.shellError = null;
        ensureRingPatches(args, 1 / 60, true);
      } else {
        state.shellOwned = false;
        state.shellError = null;
      }
      state.staticRebuildCount += 1;
      return desc;
    }

    function rebuildDynamics(args) {
      destroyBodies(state.sphereBodies, state.sphereIds);
      state.sphereBodies = new Array(args.spheres.length);
      state.sphereIds = new Array(args.spheres.length);
      const interest = activeIndices(args);
      for (const i of interest?.sphereIndices || args.spheres.keys()) {
        addDynamicSphere(args.spheres[i], i, args.playerIndex);
      }
      state.dynamicRebuildCount += 1;
      state.supportKeys.clear();
      state.sleepSupport = false;
    }

    /** Always keep the simulation origin near the player (orbit / high-altitude safe). */
    function chooseAnchor(args) {
      const player = args.player || args.spheres[args.playerIndex];
      return { x: player.pos.x, y: player.pos.y, z: player.pos.z };
    }

    function createTerrainBodyFromArgs(args, { addToWorld }) {
      const factory = typeof window !== 'undefined' ? window.EngineWaterTerrain : null;
      if (!factory || typeof factory.createStaticTerrainBody !== 'function') {
        throw new Error('EngineWaterTerrain mesh factory required for geographic terrain');
      }
      const patch = args.terrainPatch;
      if (!patch) {
        throw new Error('prepareTerrainPatch: terrain null / removal unsupported');
      }
      terrainGeometryKey(args);
      const f = patch.transform;
      if (!f || !patch.mesh) {
        throw new Error('Jolt terrain requires a validated runtime patch');
      }
      const rot = axesToQuat(Jolt, f.east, f.up, f.south, own);
      try {
        return factory.createStaticTerrainBody({
          Jolt,
          bodyInterface: state.bodyInterface,
          mesh: patch.mesh,
          origin: toLocal(f.origin, state.anchor),
          quaternion: { x: rot.GetX(), y: rot.GetY(), z: rot.GetZ(), w: rot.GetW() },
          groundRole: ROLE_GROUND,
          addToWorld,
        });
      } finally {
        Jolt.destroy(rot);
        own.temps -= 1;
      }
    }

    /**
     * One-shot terrain-only MeshShape replacement.
     * Stages an inactive body at the current anchor without rebuilding dynamics
     * or static boxes. Commit swaps membership between Steps; rollback keeps the
     * live terrain. Stale after rebase/world/scene rebuild.
     */
    function prepareTerrainPatch(args) {
      if (!state.jolt || !state.bodyInterface || !state.physicsSystem) {
        throw new Error('prepareTerrainPatch: live world required');
      }
      if (!state.terrainBody || !state.terrainBody.bodyId) {
        throw new Error('prepareTerrainPatch: existing terrain ownership required');
      }
      if (!args?.terrainPatch) {
        throw new Error('prepareTerrainPatch: terrain null / removal unsupported');
      }
      if (state.pendingTerrainTxn) {
        throw new Error('prepareTerrainPatch: pending terrain transaction exists');
      }
      if (!state.sceneFingerprint) {
        throw new Error('prepareTerrainPatch: scene fingerprint required (step once first)');
      }

      const nextFingerprint = sceneGeometryKey(args);
      if (stripTerrainGeometryKey(nextFingerprint) !== stripTerrainGeometryKey(state.sceneFingerprint)) {
        throw new Error('prepareTerrainPatch: non-terrain scene/world changes unsupported');
      }
      if (nextFingerprint === state.sceneFingerprint) {
        throw new Error('prepareTerrainPatch: next terrain fingerprint equals live fingerprint');
      }

      const generation = state.terrainTxnGeneration;
      const anchorSnapshot = { x: state.anchor.x, y: state.anchor.y, z: state.anchor.z };
      const liveTerrain = state.terrainBody;
      const previousFingerprint = state.sceneFingerprint;
      const worldToken = state.jolt;

      let staged;
      try {
        staged = createTerrainBodyFromArgs(args, { addToWorld: false });
      } catch (error) {
        // Staging failure must leave the live terrain membership untouched.
        throw error;
      }
      if (staged.inWorld) {
        staged.destroy();
        throw new Error('prepareTerrainPatch: staged terrain must remain inactive until commit');
      }

      let status = 'staged'; // staged | committed | rolledback | invalidated
      let invalidateReason = null;
      let replacedOld = null;
      let disposed = false;

      function assertOpen(action) {
        if (status === 'invalidated') {
          throw new Error(`prepareTerrainPatch.${action}: ${invalidateReason || 'invalidated'}`);
        }
        if (disposed) throw new Error(`prepareTerrainPatch.${action}: disposed`);
        if (status !== 'staged') {
          throw new Error(`prepareTerrainPatch.${action}: one-shot already ${status}`);
        }
        if (state.jolt !== worldToken || !state.bodyInterface) {
          throw new Error(`prepareTerrainPatch.${action}: world changed`);
        }
        if (state.terrainTxnGeneration !== generation) {
          throw new Error(`prepareTerrainPatch.${action}: stale after rebuild/rebase`);
        }
        if (state.anchor.x !== anchorSnapshot.x
            || state.anchor.y !== anchorSnapshot.y
            || state.anchor.z !== anchorSnapshot.z) {
          throw new Error(`prepareTerrainPatch.${action}: anchor changed`);
        }
        if (state.terrainBody !== liveTerrain) {
          throw new Error(`prepareTerrainPatch.${action}: live terrain ownership changed`);
        }
      }

      const txn = {
        get status() { return status; },
        get stagedInWorld() { return !!(staged && staged.inWorld); },
        get nextFingerprint() { return nextFingerprint; },
        _invalidate(reason) {
          txn.dispose();
          status = 'invalidated';
          invalidateReason = reason || 'invalidated';
        },
        commit() {
          assertOpen('commit');
          // Synchronous membership swap between physics Steps.
          try {
            liveTerrain.removeFromWorld();
            staged.addToWorld();
            if (!staged.inWorld || liveTerrain.inWorld) throw new Error('terrain membership swap failed');
            for (const id of state.sphereIds) {
              if (id) state.bodyInterface.ActivateBody(id);
            }
          } catch (error) {
            try {
              if (staged.inWorld) staged.removeFromWorld();
              if (!liveTerrain.inWorld) liveTerrain.addToWorld();
            } catch (restoreError) {
              state.terrainFatalError = new AggregateError([error, restoreError], 'terrain swap and restoration failed');
              throw state.terrainFatalError;
            }
            throw error;
          }
          replacedOld = liveTerrain;
          state.terrainBody = staged;
          state.sceneFingerprint = nextFingerprint;
          state.terrainSwapCount += 1;
          // Drop cached support against the replaced mesh and wake dynamics so
          // they re-acquire contacts on the new inactive-started MeshShape.
          state.supportKeys.clear();
          state.sleepSupport = false;
          status = 'committed';
          return {
            terrainOwned: true,
            fingerprint: state.sceneFingerprint,
            terrainSwapCount: state.terrainSwapCount,
          };
        },
        rollback() {
          if (status === 'committed') {
            if (disposed || state.jolt !== worldToken || state.terrainBody !== staged
              || state.terrainTxnGeneration !== generation) throw new Error('terrain rollback stale');
            staged.removeFromWorld();
            try { liveTerrain.addToWorld(); }
            catch (error) {
              try { staged.addToWorld(); }
              catch (restoreError) {
                state.terrainFatalError = new AggregateError([error, restoreError], 'terrain rollback and restoration failed');
                throw state.terrainFatalError;
              }
              throw error;
            }
            state.terrainBody = liveTerrain;
            state.sceneFingerprint = previousFingerprint;
            state.terrainSwapCount -= 1;
            state.supportKeys.clear();
            state.sleepSupport = false;
            replacedOld = null;
            status = 'staged';
          }
          assertOpen('rollback');
          // Staged body never joined the world; live membership unchanged.
          status = 'rolledback';
          staged.destroy();
          staged = null;
          if (state.pendingTerrainTxn === txn) state.pendingTerrainTxn = null;
          return {
            terrainOwned: !!state.terrainBody,
            fingerprint: state.sceneFingerprint,
          };
        },
        dispose() {
          if (disposed) return;
          disposed = true;
          if (state.pendingTerrainTxn === txn) state.pendingTerrainTxn = null;
          if (status === 'committed') {
            if (replacedOld) {
              replacedOld.destroy();
              replacedOld = null;
            }
            staged = state.terrainBody === staged ? null : staged;
            if (staged) {
              staged.destroy();
              staged = null;
            }
            return;
          }
          // staged / rolledback / invalidated: free the unused MeshShape body.
          if (staged) {
            staged.destroy();
            staged = null;
          }
          replacedOld = null;
        },
      };
      state.pendingTerrainTxn = txn;
      return txn;
    }

    function ensureSim(args) {
      if (!state.jolt) createWorld(args);
      const fingerprint = sceneGeometryKey(args);
      const player = args.player || args.spheres[args.playerIndex];
      const dx = player.pos.x - state.anchor.x;
      const dy = player.pos.y - state.anchor.y;
      const dz = player.pos.z - state.anchor.z;
      const needRebase = !state.sceneFingerprint
        || Math.hypot(dx, dy, dz) > REBASE_LIMIT;
      const sceneChanged = fingerprint !== state.sceneFingerprint;
      let ringRefreshed = false;
      if (sceneChanged || needRebase) {
        state.anchor = chooseAnchor(args);
        state.up = args.playerUp || (args.getBodyUp ? args.getBodyUp(player.pos) : { x: 0, y: 1, z: 0 });
        rebuildStatics(args);
        rebuildDynamics(args);
        state.sceneFingerprint = fingerprint;
        state.rebuildCount += 1;
      } else if (state.ringDesc && ringShellApi()) {
        // Coverage check uses live poses after sync; deferred to stepBody.
        ringRefreshed = false;
      }
      return { rebuilt: sceneChanged || needRebase, needRebase, sceneChanged, ringRefreshed };
    }

    function syncSpheresToJolt(args) {
      const bi = state.bodyInterface;
      const { spheres, playerIndex, locoDelta } = args;
      for (let i = 0; i < spheres.length; i++) {
        const body = state.sphereBodies[i];
        const id = state.sphereIds[i];
        if (!body || !id) continue;
        const s = spheres[i];
        s.prevPos = { x: s.pos.x, y: s.pos.y, z: s.pos.z };

        if (i === playerIndex && locoDelta) {
          s.vel.x += locoDelta.deltaVx;
          s.vel.y += locoDelta.deltaVy;
          s.vel.z += locoDelta.deltaVz;
        }

        const jp = body.GetPosition();
        const joltWorld = toWorld({ x: jp.GetX(), y: jp.GetY(), z: jp.GetZ() }, state.anchor);
        const pdx = s.pos.x - joltWorld.x;
        const pdy = s.pos.y - joltWorld.y;
        const pdz = s.pos.z - joltWorld.z;
        const posErr = Math.hypot(pdx, pdy, pdz);

        if (posErr > POS_SYNC_EPS) {
          // External mutation, teleport, or analytic ring correction.
          const local = toLocal(s.pos, state.anchor);
          state.tmpRVec3.Set(local.x, local.y, local.z);
          bi.SetPosition(id, state.tmpRVec3, Jolt.EActivation_Activate);
          state.tmpVec3.Set(s.vel.x, s.vel.y, s.vel.z);
          bi.SetLinearVelocity(id, state.tmpVec3);
          state.posSyncCount += 1;
          state.velSyncCount += 1;
          continue;
        }

        const jv = body.GetLinearVelocity();
        const vdx = s.vel.x - jv.GetX();
        const vdy = s.vel.y - jv.GetY();
        const vdz = s.vel.z - jv.GetZ();
        const velErr = Math.hypot(vdx, vdy, vdz);
        if (velErr > VEL_SYNC_EPS) {
          // Jump / locomotion intent — write velocity and wake if needed.
          state.tmpVec3.Set(s.vel.x, s.vel.y, s.vel.z);
          bi.SetLinearVelocity(id, state.tmpVec3);
          if (!body.IsActive()) bi.ActivateBody(id);
          state.velSyncCount += 1;
        }
      }
    }

    function syncSpheresFromJolt(args) {
      const { spheres, playerIndex, player } = args;
      for (let i = 0; i < spheres.length; i++) {
        const body = state.sphereBodies[i];
        if (!body) continue;
        const s = spheres[i];
        const p = body.GetPosition();
        const v = body.GetLinearVelocity();
        const world = toWorld({ x: p.GetX(), y: p.GetY(), z: p.GetZ() }, state.anchor);
        s.pos.x = world.x;
        s.pos.y = world.y;
        s.pos.z = world.z;
        s.vel.x = v.GetX();
        s.vel.y = v.GetY();
        s.vel.z = v.GetZ();
        if (i === playerIndex && player && player !== s) {
          player.pos.x = s.pos.x;
          player.pos.y = s.pos.y;
          player.pos.z = s.pos.z;
          player.vel.x = s.vel.x;
          player.vel.y = s.vel.y;
          player.vel.z = s.vel.z;
        }
      }
    }

    function setGravity(args) {
      const up = args.playerUp || state.up;
      state.up = up;
      const g = resolveGravity(args);
      if (args.flatGravity) {
        state.tmpVec3.Set(0, -g, 0);
      } else {
        state.tmpVec3.Set(-up.x * g, -up.y * g, -up.z * g);
      }
      state.physicsSystem.SetGravity(state.tmpVec3);
    }

    /**
     * Exact local sphere query: push the player out of the true planet surface
     * without a flat Y snap that would invalidate supported box contacts.
     */
    function correctPlanetPenetration(args) {
      // A resident DEM may be below the authored sphere (valleys/lake floors).
      // Never move a solver-supported body back onto that invisible sphere.
      if (state.terrainBody && args.terrainPatch?.queryWorld((args.player || args.spheres[args.playerIndex]).pos)) return;
      if (args.flatGravity || !(args.bodyRadius > 1) || !args.bodyCenter) return;
      const player = args.player || args.spheres[args.playerIndex];
      if (!player) return;
      const c = args.bodyCenter;
      const dx = player.pos.x - c.x;
      const dy = player.pos.y - c.y;
      const dz = player.pos.z - c.z;
      const dist = Math.hypot(dx, dy, dz);
      if (!(dist > 1e-8)) return;
      const minDist = args.bodyRadius + player.radius;
      if (dist >= minDist - 1e-6) return;
      const s = minDist / dist;
      player.pos.x = c.x + dx * s;
      player.pos.y = c.y + dy * s;
      player.pos.z = c.z + dz * s;
      const up = { x: dx / dist, y: dy / dist, z: dz / dist };
      const radial = player.vel.x * up.x + player.vel.y * up.y + player.vel.z * up.z;
      if (radial < 0) {
        player.vel.x -= up.x * radial;
        player.vel.y -= up.y * radial;
        player.vel.z -= up.z * radial;
      }
      const body = state.sphereBodies[args.playerIndex];
      const id = state.sphereIds[args.playerIndex];
      if (body && id) {
        const local = toLocal(player.pos, state.anchor);
        state.tmpRVec3.Set(local.x, local.y, local.z);
        state.bodyInterface.SetPosition(id, state.tmpRVec3, Jolt.EActivation_Activate);
        state.tmpVec3.Set(player.vel.x, player.vel.y, player.vel.z);
        state.bodyInterface.SetLinearVelocity(id, state.tmpVec3);
        state.posSyncCount += 1;
      }
    }

    function stepBody(args) {
      if (state.terrainFatalError) throw new Error('Jolt terrain is unusable; destroy and recreate adapter', { cause: state.terrainFatalError });
      if (state.contactPolicyError) throw new Error(state.contactPolicyError);
      if (state.shellError) throw new Error(state.shellError);
      if (!args?.spheres || args.playerIndex == null) {
        return { contacts: [], grounded: false, backend: 'jolt' };
      }
      const ensured = ensureSim(args);
      // Live bounce multipliers — no world rebuild / velocity reset.
      state.floorBounce = Number.isFinite(args.floorBounceGlobal)
        ? clamp01(args.floorBounceGlobal)
        : state.floorBounce;
      state.objectBounce = Number.isFinite(args.objBounceGlobal)
        ? clamp01(args.objBounceGlobal)
        : state.objectBounce;
      state.contactScratch.length = 0;
      state.playerGrounded = false;
      setGravity(args);
      syncSpheresToJolt(args);

      const dt = Math.max(0, Math.min(args.dt || 0, 1 / 20));
      let ringRefreshed = false;
      if (state.ringDesc && ringShellApi() && !ensured.rebuilt) {
        const RS = ringShellApi();
        const bodies = liveRingBodyArcs(args, dt);
        const actives = state.ringPatches.map((p) => ({ i0: p.i0, i1: p.i1 }));
        if (!RS.allBodiesCovered(state.ringDesc.majorRadius, actives, bodies, dt)) {
          ringRefreshed = ensureRingPatches(args, dt, false);
        }
      }

      if (dt > 0) {
        const steps = dt > 1 / 55 ? 2 : 1;
        state.jolt.Step(dt, steps);
        if (state.contactPolicyError) throw new Error(state.contactPolicyError);
      }
      syncSpheresFromJolt(args);
      correctPlanetPenetration(args);

      const playerBody = state.sphereBodies[args.playerIndex];
      if (playerBody && !playerBody.IsActive()) {
        // Sleeping: reuse cached support (ContactRemoved often fires on sleep).
        state.playerGrounded = state.sleepSupport || state.playerGrounded || state.supportKeys.size > 0;
      } else {
        const supported = state.playerGrounded || state.supportKeys.size > 0;
        state.playerGrounded = supported;
        state.sleepSupport = supported;
      }

      const player = args.player || args.spheres[args.playerIndex];
      const includePlanet = includeGroundForCoverage(args, player);
      const shellActive = !!(state.shellOwned && state.ringDesc && state.ringPatches.length);
      // Never report jolt ownership without live ROLE_RING patches.
      if (args.orbitalRing && !shellActive) {
        throw new Error(
          state.shellError
            || 'orbital shell requested but Jolt shell ownership is inactive'
        );
      }
      return {
        contacts: state.contactScratch.slice(),
        grounded: state.playerGrounded,
        backend: 'jolt',
        anchor: { ...state.anchor },
        rebuilt: ensured.rebuilt || ringRefreshed,
        rebuildCount: state.rebuildCount,
        ringRebuildCount: state.ringRebuildCount,
        ringPatchCount: state.ringPatches.length,
        shellOwned: shellActive,
        terrainOwned: !!state.terrainBody,
        limitations: {
          orbitalRing: shellActive ? 'jolt-shell' : (args.orbitalRing ? 'inactive' : 'n/a'),
          planetCurvature: state.terrainBody ? 'terrain-mesh' : (includePlanet ? 'tangent-plane-bounded' : 'omitted-or-n/a'),
          maxTangentErrorAtRebase: includePlanet
            ? planetTangentError(args.bodyRadius, REBASE_LIMIT)
            : 0,
        },
      };
    }

    return {
      ready: true,
      stepBody,
      destroy: destroyWorld,
      prepareTerrainPatch,
      describeColliders,
      sceneGeometryKey,
      planetTangentError,
      boxConvexRadius,
      resolveStaticRole,
      ROLE_PLAYER,
      ROLE_DYNAMIC,
      ROLE_GROUND,
      ROLE_STATIC_WALL,
      ROLE_RING,
      rebaseLimit: REBASE_LIMIT,
      planetGroundAltMax: PLANET_GROUND_ALT_MAX,
      version: PACKAGE_VERSION,
      packageName: 'jolt-physics',
      stub: false,
      getAnchor: () => ({ ...state.anchor }),
      getStats: () => ({
        contactPolicyError: state.contactPolicyError,
        shellError: state.shellError,
        rebuildCount: state.rebuildCount,
        staticRebuildCount: state.staticRebuildCount,
        dynamicRebuildCount: state.dynamicRebuildCount,
        ringRebuildCount: state.ringRebuildCount,
        ringPatchCount: state.ringPatches.length,
        shellOwned: state.shellOwned,
        terrainOwned: !!state.terrainBody,
        terrainSwapCount: state.terrainSwapCount,
        terrainFatalError: state.terrainFatalError?.message ?? null,
        terrainBodyId: bodyIdSnapshot(state.terrainBody?.bodyId),
        sphereBodyIds: state.sphereIds.map((id) => bodyIdSnapshot(id)),
        staticBodyIds: state.staticIds.map((id) => bodyIdSnapshot(id)),
        pendingTerrainTxn: !!(state.pendingTerrainTxn),
        posSyncCount: state.posSyncCount,
        velSyncCount: state.velSyncCount,
        liveTemps: own.temps,
        supportKeys: state.supportKeys.size,
        sleepSupport: state.sleepSupport,
        lastCombinedRestitution: state.lastCombinedRestitution,
        lastRestitutionPersisted: state.lastRestitutionPersisted,
        lastSupportFloor: state.lastSupportFloor,
        addedRestitutionApplies: state.addedRestitutionApplies,
        persistedRestitutionApplies: state.persistedRestitutionApplies,
        floorBounce: state.floorBounce,
        objectBounce: state.objectBounce,
        shellSettingsDestroyed: state.shellSettingsDestroyed,
        shellResultsDestroyed: state.shellResultsDestroyed,
        shellVec3Destroyed: state.shellVec3Destroyed,
        shellCreateFailures: state.shellCreateFailures,
        lastShellShapeRefAtHandoff: state.lastShellShapeRefAtHandoff,
        joltFreeMemory: joltFreeMemory(),
        joltTotalMemory: joltTotalMemory(),
      }),
    };
  }

  window.EngineJoltBody = {
    createJoltBodyAdapter,
    describeColliders,
    sceneGeometryKey,
    planetTangentError,
    boxConvexRadius,
    resolveStaticRole,
    resolveOrbitalRing,
    PACKAGE_VERSION,
    isJoltRuntime,
    ROLE_PLAYER,
    ROLE_DYNAMIC,
    ROLE_GROUND,
    ROLE_STATIC_WALL,
    ROLE_RING,
  };
})();
