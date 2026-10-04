(function () {
  /**
   * Static Jolt MeshShape terrain from EngineWaterBasin mesh data.
   * Does not own a PhysicsSystem. Water is not a collider.
   *
   * Pinned jolt-physics@1.1.0 / Jolt RefTarget (same rules as ring-shell):
   * - Float3 / IndexedTriangle push_back copies POD → destroy temps after push.
   * - Fill MeshShapeSettings.mTriangleVertices / mIndexedTriangles in place
   *   (owned by settings; do not destroy those lists separately).
   * - ShapeSettings::Create ShapeResult holds Ref<Shape>; Get() borrows.
   * - BodyCreationSettings AddRefs the shape. After CreateBody: destroy
   *   BodyCreationSettings, ShapeResult, then MeshShapeSettings.
   * - Body keeps the live Shape. Teardown is RemoveBody + DestroyBody only.
   * - Failures throw and free every owned allocation from this call.
   */
  const LAYER_NON_MOVING = 0;
  const ROLE_GROUND = 3;
  const MAX_LOCAL_METERS = 4096;
  const MAX_ORIGIN_M = 10000;

  function finite(n, label) {
    const v = +n;
    if (!Number.isFinite(v)) throw new Error(`EngineWaterTerrain: ${label} must be finite`);
    return v;
  }

  function requireMesh(mesh) {
    if (!mesh || !mesh.positions || !mesh.indices) {
      throw new Error('EngineWaterTerrain: mesh positions and indices required');
    }
    const positions = mesh.positions;
    const indices = mesh.indices;
    if (positions.length % 3 !== 0 || positions.length < 9) {
      throw new Error('EngineWaterTerrain: mesh positions must be xyz triplets');
    }
    if (indices.length % 3 !== 0 || indices.length < 3) {
      throw new Error('EngineWaterTerrain: mesh indices must be triangles');
    }
    let minX = Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < positions.length; i += 3) {
      const x = finite(positions[i], 'position.x');
      const y = finite(positions[i + 1], 'position.y');
      const z = finite(positions[i + 2], 'position.z');
      if (Math.max(Math.abs(x), Math.abs(y), Math.abs(z)) > MAX_LOCAL_METERS) {
        throw new Error('EngineWaterTerrain: mesh vertex exceeds local-meter patch (no globe f32)');
      }
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (z < minZ) minZ = z;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      if (z > maxZ) maxZ = z;
    }
    const vertCount = positions.length / 3;
    for (let t = 0; t < indices.length; t++) {
      const idx = indices[t];
      if (!Number.isInteger(idx) || idx < 0 || idx >= vertCount) {
        throw new Error(`EngineWaterTerrain: index ${idx} out of range`);
      }
    }
    return { positions, indices, bounds: { min: { x: minX, y: minY, z: minZ }, max: { x: maxX, y: maxY, z: maxZ } } };
  }

  function destroyQuiet(Jolt, obj) {
    if (!obj || typeof Jolt.destroy !== 'function') return;
    try {
      Jolt.destroy(obj);
    } catch (_err) {
      /* already released */
    }
  }

  function createStaticTerrainBody(args) {
    const Jolt = args?.Jolt;
    const bodyInterface = args?.bodyInterface;
    if (!Jolt || typeof Jolt.MeshShapeSettings !== 'function') {
      throw new Error('EngineWaterTerrain: Jolt MeshShapeSettings runtime required');
    }
    if (!bodyInterface || typeof bodyInterface.CreateBody !== 'function') {
      throw new Error('EngineWaterTerrain: BodyInterface required');
    }
    const mesh = requireMesh(args.mesh);
    const originIn = args.origin;
    const quatIn = args.quaternion;
    if (!originIn || !quatIn) {
      throw new Error('EngineWaterTerrain: explicit local origin and quaternion required');
    }
    const ox = finite(originIn.x, 'origin.x');
    const oy = finite(originIn.y, 'origin.y');
    const oz = finite(originIn.z, 'origin.z');
    if (Math.hypot(ox, oy, oz) > MAX_ORIGIN_M) {
      throw new Error('EngineWaterTerrain: origin exceeds local simulation range');
    }
    const qx = finite(quatIn.x, 'quaternion.x');
    const qy = finite(quatIn.y, 'quaternion.y');
    const qz = finite(quatIn.z, 'quaternion.z');
    const qw = finite(quatIn.w, 'quaternion.w');
    const qn = Math.hypot(qx, qy, qz, qw);
    if (!(qn > 0.5) || !Number.isFinite(qn)) throw new Error('EngineWaterTerrain: quaternion must be finite and non-zero');
    const role = args.groundRole;
    if (!Number.isInteger(role)) {
      throw new Error('EngineWaterTerrain: explicit integer groundRole required');
    }

    const stats = {
      float3Destroyed: 0,
      triangleDestroyed: 0,
      settingsDestroyed: 0,
      resultsDestroyed: 0,
      tempsDestroyed: 0,
    };

    let meshSettings = null;
    let result = null;
    let bodySettings = null;
    let pos = null;
    let rot = null;
    let body = null;
    let bodyAdded = false;

    try {
      // Fill settings-owned lists. 2-arg MeshShapeSettings(VertexList, IndexedTriangleList)
      // is not the reliable JS overload (materials / borrowed lists).
      meshSettings = new Jolt.MeshShapeSettings();
      const vertexList = meshSettings.mTriangleVertices;
      const triangleList = meshSettings.mIndexedTriangles;
      const positions = mesh.positions;
      vertexList.reserve(positions.length / 3);
      for (let i = 0; i < positions.length; i += 3) {
        const f = new Jolt.Float3(positions[i], positions[i + 1], positions[i + 2]);
        try {
          vertexList.push_back(f);
        } finally {
          Jolt.destroy(f);
          stats.float3Destroyed += 1;
        }
      }
      const indices = mesh.indices;
      triangleList.reserve(indices.length / 3);
      for (let t = 0; t < indices.length; t += 3) {
        const tri = new Jolt.IndexedTriangle(indices[t], indices[t + 1], indices[t + 2], 0);
        try {
          triangleList.push_back(tri);
        } finally {
          Jolt.destroy(tri);
          stats.triangleDestroyed += 1;
        }
      }

      result = meshSettings.Create();
      if (!result || result.HasError()) {
        const err = result && typeof result.GetError === 'function'
          ? result.GetError().c_str()
          : 'unknown';
        throw new Error(`EngineWaterTerrain: MeshShapeSettings.Create failed: ${err}`);
      }
      const shape = result.Get();
      if (!shape) throw new Error('EngineWaterTerrain: ShapeResult.Get returned empty');

      pos = new Jolt.RVec3(ox, oy, oz);
      rot = new Jolt.Quat(qx / qn, qy / qn, qz / qn, qw / qn);
      bodySettings = new Jolt.BodyCreationSettings(
        shape,
        pos,
        rot,
        Jolt.EMotionType_Static,
        LAYER_NON_MOVING
      );
      bodySettings.mFriction = Number.isFinite(args.friction) ? args.friction : 0.9;
      bodySettings.mRestitution = Number.isFinite(args.restitution) ? args.restitution : 0;
      bodySettings.mUserData = role;

      body = bodyInterface.CreateBody(bodySettings);
      if (!body) throw new Error('EngineWaterTerrain: CreateBody failed');
      // Optional inactive stage: CreateBody without broadphase membership so a
      // live terrain can stay owned until an adapter commit swaps worlds.
      const joinWorld = args.addToWorld !== false;
      if (joinWorld) {
        bodyInterface.AddBody(body.GetID(), Jolt.EActivation_DontActivate);
        bodyAdded = true;
      }

      Jolt.destroy(bodySettings);
      bodySettings = null;
      Jolt.destroy(result);
      result = null;
      stats.resultsDestroyed += 1;
      Jolt.destroy(meshSettings);
      meshSettings = null;
      stats.settingsDestroyed += 1;
      Jolt.destroy(pos);
      pos = null;
      Jolt.destroy(rot);
      rot = null;
      stats.tempsDestroyed += 2;

      const bodyId = body.GetID();
      return {
        get body() { return body; },
        get bodyId() { return body ? bodyId : null; },
        get inWorld() { return !!(body && bodyAdded); },
        origin: { x: ox, y: oy, z: oz },
        quaternion: { x: qx / qn, y: qy / qn, z: qz / qn, w: qw / qn },
        groundRole: role,
        bounds: mesh.bounds,
        stats,
        addToWorld() {
          if (!body || bodyAdded) return;
          bodyInterface.AddBody(bodyId, Jolt.EActivation_DontActivate);
          bodyAdded = true;
        },
        removeFromWorld() {
          if (!body || !bodyAdded) return;
          bodyInterface.RemoveBody(bodyId);
          bodyAdded = false;
        },
        destroy() {
          if (!body) return;
          if (bodyAdded) bodyInterface.RemoveBody(bodyId);
          bodyInterface.DestroyBody(bodyId);
          body = null;
          bodyAdded = false;
        },
      };
    } catch (error) {
      if (body) {
        try {
          if (bodyAdded) bodyInterface.RemoveBody(body.GetID());
          bodyInterface.DestroyBody(body.GetID());
        } catch (_err) {
          /* best-effort */
        }
        body = null;
      }
      destroyQuiet(Jolt, bodySettings);
      destroyQuiet(Jolt, result);
      destroyQuiet(Jolt, meshSettings);
      destroyQuiet(Jolt, pos);
      destroyQuiet(Jolt, rot);
      throw error;
    }
  }

  const api = {
    ROLE_GROUND,
    LAYER_NON_MOVING,
    MAX_LOCAL_METERS,
    createStaticTerrainBody,
  };

  if (typeof window !== 'undefined') window.EngineWaterTerrain = api;
})();
