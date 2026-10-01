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
  }) {
    const colliders = [];
    const player = spheres[playerIndex];
    const needsPlanetGround = includePlanetGround != null
      ? !!includePlanetGround
      : shouldIncludePlanetGround({ flatGravity, bodyRadius, bodyCenter }, player);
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
    for (const obj of sceneObjects) {
      if (obj?.type !== 'box') continue;
      colliders.push({
        type: 'box',
        role: 'scene',
        name: obj.name || null,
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
    return {
      version: 2,
      flatGravity: !!flatGravity,
      bodyCenter: bodyCenter ? { x: bodyCenter.x, y: bodyCenter.y, z: bodyCenter.z } : null,
      bodyRadius,
      includePlanetGround: needsPlanetGround,
      colliders,
      limitations: {
        orbitalRing: 'not-in-jolt',
        planetCurvature: needsPlanetGround ? 'tangent-plane-bounded' : 'omitted-or-n/a',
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
    if (args.sceneRevision != null || args.colliderRevision != null) {
      const player = args.player || args.spheres?.[args.playerIndex];
      const planet = shouldIncludePlanetGround(args, player) ? 1 : 0;
      return `rev:${args.sceneRevision ?? 0}|col:${args.colliderRevision ?? 0}|n:${args.spheres?.length || 0}|pg:${planet}|fg:${!!args.flatGravity}|R:${args.bodyRadius || 0}`;
    }
    const objs = args.sceneObjects || [];
    const player = args.player || args.spheres?.[args.playerIndex];
    const planet = shouldIncludePlanetGround(args, player) ? 1 : 0;
    let key = `fg:${!!args.flatGravity}|R:${args.bodyRadius || 0}|pg:${planet}|boxes:${objs.length}|sph:${args.spheres?.length || 0}`;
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
    return key;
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
      rebuildCount: 0,
      staticRebuildCount: 0,
      dynamicRebuildCount: 0,
      posSyncCount: 0,
      velSyncCount: 0,
      identityQuat: null,
    };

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

    function destroyWorld() {
      if (!state.jolt) return;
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
      if (own.temps !== 0) {
        console.warn(`Jolt adapter temp leak on destroy: liveTemps=${own.temps}`);
      }
    }

    function createWorld() {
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
      state.contactListener = new Jolt.ContactListenerJS();
      state.contactListener.OnContactValidate = () => Jolt.ValidateResult_AcceptAllContactsForThisBodyPair;
      state.contactListener.OnContactAdded = (body1, body2, manifold, _settings) => {
        handleContact(body1, body2, manifold, true);
      };
      state.contactListener.OnContactPersisted = (body1, body2, manifold, _settings) => {
        handleContact(body1, body2, manifold, false);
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
      const body = bi.CreateBody(settings);
      bi.AddBody(body.GetID(), Jolt.EActivation_DontActivate);
      Jolt.destroy(settings);
      Jolt.destroy(rot);
      own.temps -= 1;
      state.staticBodies.push(body);
      state.staticIds.push(body.GetID());
      return body;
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
      settings.mRestitution = sphere.restitution ?? 0.2;
      settings.mOverrideMassProperties = Jolt.EOverrideMassProperties_CalculateInertia;
      settings.mMassPropertiesOverride.mMass = Math.max(1e-3, sphere.mass || 1);
      if (index === playerIndex) {
        settings.mLinearDamping = 0.05;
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
      destroyBodies(state.staticBodies, state.staticIds);
      const player = args.player || args.spheres[args.playerIndex];
      const desc = describeColliders({
        ...args,
        includePlanetGround: shouldIncludePlanetGround(args, player),
      });
      for (const c of desc.colliders) {
        if (c.type === 'box' && c.motion === 'static') addStaticBox(c);
      }
      state.staticRebuildCount += 1;
      return desc;
    }

    function rebuildDynamics(args) {
      destroyBodies(state.sphereBodies, state.sphereIds);
      state.sphereBodies = new Array(args.spheres.length);
      state.sphereIds = new Array(args.spheres.length);
      for (let i = 0; i < args.spheres.length; i++) {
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

    function ensureSim(args) {
      if (!state.jolt) createWorld();
      const fingerprint = sceneGeometryKey(args);
      const player = args.player || args.spheres[args.playerIndex];
      const dx = player.pos.x - state.anchor.x;
      const dy = player.pos.y - state.anchor.y;
      const dz = player.pos.z - state.anchor.z;
      const needRebase = !state.sceneFingerprint
        || Math.hypot(dx, dy, dz) > REBASE_LIMIT;
      const sceneChanged = fingerprint !== state.sceneFingerprint;
      if (sceneChanged || needRebase) {
        state.anchor = chooseAnchor(args);
        state.up = args.playerUp || (args.getBodyUp ? args.getBodyUp(player.pos) : { x: 0, y: 1, z: 0 });
        rebuildStatics(args);
        rebuildDynamics(args);
        state.sceneFingerprint = fingerprint;
        state.rebuildCount += 1;
      }
      return { rebuilt: sceneChanged || needRebase, needRebase, sceneChanged };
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
      if (!args?.spheres || args.playerIndex == null) {
        return { contacts: [], grounded: false, backend: 'jolt' };
      }
      const ensured = ensureSim(args);
      state.contactScratch.length = 0;
      state.playerGrounded = false;
      setGravity(args);
      syncSpheresToJolt(args);
      const dt = Math.max(0, Math.min(args.dt || 0, 1 / 20));
      if (dt > 0) {
        const steps = dt > 1 / 55 ? 2 : 1;
        state.jolt.Step(dt, steps);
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
      const includePlanet = shouldIncludePlanetGround(args, player);
      return {
        contacts: state.contactScratch.slice(),
        grounded: state.playerGrounded,
        backend: 'jolt',
        anchor: { ...state.anchor },
        rebuilt: ensured.rebuilt,
        rebuildCount: state.rebuildCount,
        limitations: {
          orbitalRing: 'post-step-js',
          planetCurvature: includePlanet ? 'tangent-plane-bounded' : 'omitted-or-n/a',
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
      describeColliders,
      sceneGeometryKey,
      planetTangentError,
      boxConvexRadius,
      rebaseLimit: REBASE_LIMIT,
      planetGroundAltMax: PLANET_GROUND_ALT_MAX,
      version: PACKAGE_VERSION,
      packageName: 'jolt-physics',
      stub: false,
      getAnchor: () => ({ ...state.anchor }),
      getStats: () => ({
        rebuildCount: state.rebuildCount,
        staticRebuildCount: state.staticRebuildCount,
        dynamicRebuildCount: state.dynamicRebuildCount,
        posSyncCount: state.posSyncCount,
        velSyncCount: state.velSyncCount,
        liveTemps: own.temps,
        supportKeys: state.supportKeys.size,
        sleepSupport: state.sleepSupport,
      }),
    };
  }

  window.EngineJoltBody = {
    createJoltBodyAdapter,
    describeColliders,
    sceneGeometryKey,
    planetTangentError,
    boxConvexRadius,
    PACKAGE_VERSION,
    isJoltRuntime,
  };
})();
