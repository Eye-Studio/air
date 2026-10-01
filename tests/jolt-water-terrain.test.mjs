import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '..');
const LAYER_MOVING = 1;
const RADIUS = 0.35;
const CONTACT_M = 0.008;
const IDENTITY = { x: 0, y: 0, z: 0, w: 1 };

function loadApis() {
  const context = vm.createContext({ window: {}, console, Math });
  vm.runInContext(readFileSync(join(root, 'engine/water/basin.js'), 'utf8'), context);
  vm.runInContext(readFileSync(join(root, 'engine/physics/water-terrain.js'), 'utf8'), context);
  return {
    Basin: context.window.EngineWaterBasin,
    Terrain: context.window.EngineWaterTerrain,
  };
}

function joltFree(Jolt) {
  if (typeof Jolt._emscripten_bind_JoltInterface_sGetFreeMemory_0 === 'function') {
    return Jolt._emscripten_bind_JoltInterface_sGetFreeMemory_0();
  }
  return null;
}

function setupWorld(Jolt) {
  const settings = new Jolt.JoltSettings();
  settings.mMaxWorkerThreads = 0;
  const objectFilter = new Jolt.ObjectLayerPairFilterTable(2);
  objectFilter.EnableCollision(0, LAYER_MOVING);
  objectFilter.EnableCollision(LAYER_MOVING, LAYER_MOVING);
  const bpNonMoving = new Jolt.BroadPhaseLayer(0);
  const bpMoving = new Jolt.BroadPhaseLayer(1);
  const bpInterface = new Jolt.BroadPhaseLayerInterfaceTable(2, 2);
  bpInterface.MapObjectToBroadPhaseLayer(0, bpNonMoving);
  bpInterface.MapObjectToBroadPhaseLayer(LAYER_MOVING, bpMoving);
  settings.mObjectLayerPairFilter = objectFilter;
  settings.mBroadPhaseLayerInterface = bpInterface;
  settings.mObjectVsBroadPhaseLayerFilter = new Jolt.ObjectVsBroadPhaseLayerFilterTable(
    settings.mBroadPhaseLayerInterface,
    2,
    settings.mObjectLayerPairFilter,
    2
  );
  const jolt = new Jolt.JoltInterface(settings);
  Jolt.destroy(settings);
  const system = jolt.GetPhysicsSystem();
  if (typeof system.GetPhysicsSettings === 'function') {
    const phys = system.GetPhysicsSettings();
    phys.mPenetrationSlop = 0.002;
    phys.mLinearCastThreshold = 0.05;
    phys.mLinearCastMaxPenetration = 0.001;
    system.SetPhysicsSettings(phys);
  }
  const g = new Jolt.Vec3(0, -9.81, 0);
  system.SetGravity(g);
  Jolt.destroy(g);
  return { jolt, system, bodyInterface: system.GetBodyInterface() };
}

function destroyWorld(Jolt, world) {
  if (!world?.jolt) return;
  Jolt.destroy(world.jolt);
  world.jolt = null;
}

function addSphere(Jolt, bi, x, y, z) {
  const shape = new Jolt.SphereShape(RADIUS);
  const pos = new Jolt.RVec3(x, y, z);
  const rot = Jolt.Quat.prototype.sIdentity();
  const bcs = new Jolt.BodyCreationSettings(
    shape,
    pos,
    rot,
    Jolt.EMotionType_Dynamic,
    LAYER_MOVING
  );
  bcs.mFriction = 0.95;
  bcs.mRestitution = 0;
  if (Jolt.EMotionQuality_LinearCast != null) {
    bcs.mMotionQuality = Jolt.EMotionQuality_LinearCast;
  }
  bcs.mOverrideMassProperties = Jolt.EOverrideMassProperties_CalculateInertia;
  bcs.mMassPropertiesOverride.mMass = 1;
  const body = bi.CreateBody(bcs);
  bi.AddBody(body.GetID(), Jolt.EActivation_Activate);
  Jolt.destroy(bcs);
  Jolt.destroy(pos);
  Jolt.destroy(rot);
  return body;
}

function bodyPos(body) {
  const p = body.GetPosition();
  return { x: p.GetX(), y: p.GetY(), z: p.GetZ() };
}

function assertRestsOnMesh(label, basin, origin, pos) {
  const lx = pos.x - origin.x;
  const lz = pos.z - origin.z;
  const h = basin.sampleHeight(lx, lz);
  const expectY = origin.y + h + RADIUS;
  assert.ok(
    Math.abs(pos.y - expectY) <= CONTACT_M,
    `${label} y=${pos.y} expect ${expectY} from mesh h=${h} at local (${lx},${lz})`
  );
  return { lx, lz, h };
}

function settle(jolt, steps = 240) {
  for (let i = 0; i < steps; i++) jolt.Step(1 / 60, 2);
}

function wasmBasin(Basin) {
  return Basin.createBasin({
    halfExtent: 64,
    spacing: 2,
    lakeRadius: 48,
    islandRadius: 12,
    islandTop: 3,
    waterLevel: -1,
    maxDepth: 12,
    groundHeight: 0,
    islandCenter: { x: 0, z: 0 },
  });
}

test('real WASM: shore / lake floor / island contacts; water is not a collider', async () => {
  const Jolt = await (await import('jolt-physics')).default();
  const { Basin, Terrain } = loadApis();
  const basin = wasmBasin(Basin);
  const world = setupWorld(Jolt);
  const t0 = performance.now();
  const terrain = Terrain.createStaticTerrainBody({
    Jolt,
    bodyInterface: world.bodyInterface,
    mesh: basin.mesh,
    origin: { x: 0, y: 0, z: 0 },
    quaternion: IDENTITY,
    groundRole: Terrain.ROLE_GROUND,
  });
  const constructMs = performance.now() - t0;
  assert.equal(terrain.groundRole, 3);
  assert.equal(terrain.stats.settingsDestroyed, 1);
  assert.equal(terrain.stats.resultsDestroyed, 1);
  assert.equal(terrain.stats.float3Destroyed, basin.mesh.vertexCount);
  assert.equal(terrain.stats.triangleDestroyed, basin.mesh.triangleCount);
  assert.ok(terrain.body.GetUserData() === 3 || terrain.body.GetUserData() === 3n);

  const shoreX = 62;
  const lakeX = (12 + 48) * 0.5;
  const islandX = 0;
  const waterlineH = basin.sampleHeight(48, 0);
  const hShore = basin.sampleHeight(shoreX, 0);
  const hLake = basin.sampleHeight(lakeX, 0);
  const hIsland = basin.sampleHeight(islandX, 0);
  assert.equal(waterlineH, -1);
  assert.equal(hShore, Basin.profileHeight(basin.descriptor, shoreX, 0));
  assert.ok(hShore > -1, `dry shore height ${hShore} must be above water`);
  assert.equal(basin.sampleWetDepth(shoreX, 0), 0);
  assert.equal(hIsland, 3);
  assert.ok(hLake < -1, `lake floor must be below water, h=${hLake}`);
  assert.equal(hLake, Basin.profileHeight(basin.descriptor, lakeX, 0));

  const shore = addSphere(Jolt, world.bodyInterface, shoreX, hShore + RADIUS + 1.2, 0);
  const lake = addSphere(Jolt, world.bodyInterface, lakeX, 1.0, 0);
  const island = addSphere(Jolt, world.bodyInterface, islandX, hIsland + RADIUS + 1.2, 0);
  settle(world.jolt);

  const origin0 = { x: 0, y: 0, z: 0 };
  const ps = bodyPos(shore);
  const pl = bodyPos(lake);
  const pi = bodyPos(island);
  const shoreHit = assertRestsOnMesh('shore', basin, origin0, ps);
  const lakeHit = assertRestsOnMesh('lake', basin, origin0, pl);
  const islandHit = assertRestsOnMesh('island', basin, origin0, pi);
  assert.equal(basin.sampleWetDepth(shoreHit.lx, shoreHit.lz), 0);
  assert.ok(lakeHit.h < -1, `lake mesh h=${lakeHit.h} must be below water`);
  assert.ok(pl.y < -1, `lake rest ${pl.y} must be below water plane y=-1`);
  assert.ok(pl.y < waterlineH + RADIUS - 0.5, 'lake must not rest on an invisible water collider');
  assert.equal(islandHit.h, 3);
  assert.ok(Math.hypot(islandHit.lx, islandHit.lz) < 12);

  world.bodyInterface.RemoveBody(shore.GetID());
  world.bodyInterface.DestroyBody(shore.GetID());
  world.bodyInterface.RemoveBody(lake.GetID());
  world.bodyInterface.DestroyBody(lake.GetID());
  world.bodyInterface.RemoveBody(island.GetID());
  world.bodyInterface.DestroyBody(island.GetID());
  terrain.destroy();
  assert.equal(terrain.body, null, 'destroyed handles must not expose borrowed WASM body');
  assert.equal(terrain.bodyId, null);
  terrain.destroy();
  destroyWorld(Jolt, world);
  assert.ok(constructMs < 8000, `constructMs=${constructMs}`);
});

test('real WASM: translated local anchor, drop, teardown repeat', async () => {
  const Jolt = await (await import('jolt-physics')).default();
  const { Basin, Terrain } = loadApis();
  const basin = wasmBasin(Basin);
  const origin = { x: 18, y: -4, z: 7 };
  const lakeX = (12 + 48) * 0.5;

  const world = setupWorld(Jolt);
  const freeWarm = joltFree(Jolt);
  const frees = [];
  const t0 = performance.now();
  for (let cycle = 0; cycle < 4; cycle++) {
    const terrain = Terrain.createStaticTerrainBody({
      Jolt,
      bodyInterface: world.bodyInterface,
      mesh: basin.mesh,
      origin,
      quaternion: IDENTITY,
      groundRole: 3,
    });
    assert.equal(terrain.origin.x, origin.x);
    assert.equal(terrain.origin.y, origin.y);
    assert.equal(terrain.origin.z, origin.z);
    const ball = addSphere(
      Jolt,
      world.bodyInterface,
      origin.x + lakeX,
      origin.y + 1.5,
      origin.z
    );
    settle(world.jolt, 200);
    const p = bodyPos(ball);
    const hit = assertRestsOnMesh(`cycle ${cycle}`, basin, origin, p);
    assert.ok(hit.h < -1, `translated floor h=${hit.h}`);
    assert.ok(p.y < origin.y + -1, 'translated floor stays below water level');
    world.bodyInterface.RemoveBody(ball.GetID());
    world.bodyInterface.DestroyBody(ball.GetID());
    terrain.destroy();
    frees.push(joltFree(Jolt));
  }
  const cycleMs = performance.now() - t0;
  destroyWorld(Jolt, world);
  const recovered = frees[frees.length - 1];
  assert.ok(Number.isFinite(freeWarm) && Number.isFinite(recovered)
    && frees.every(Number.isFinite), 'native free memory instrumentation required');
  {
    const afterFirst = frees[0];
    const laterDrift = afterFirst - recovered;
    assert.ok(
      laterDrift <= 4096,
      `post-first-cycle leak ${laterDrift} bytes (warm=${freeWarm} after1=${afterFirst} last=${recovered} samples=${frees.join(',')})`
    );
  }
  assert.ok(cycleMs < 20000, `4 cycles ${cycleMs}ms`);
});

test('real WASM: construction failure frees owned allocations', async () => {
  const Jolt = await (await import('jolt-physics')).default();
  const { Basin, Terrain } = loadApis();
  const basin = wasmBasin(Basin);
  const world = setupWorld(Jolt);
  Terrain.createStaticTerrainBody({
    Jolt,
    bodyInterface: world.bodyInterface,
    mesh: basin.mesh,
    origin: { x: 0, y: 0, z: 0 },
    quaternion: IDENTITY,
    groundRole: 3,
  }).destroy();

  assert.throws(() => Terrain.createStaticTerrainBody({ Jolt,
    bodyInterface: world.bodyInterface, mesh: basin.mesh,
    origin: { x: 0, y: 0, z: 0 },
    quaternion: { x: 1e308, y: 1e308, z: 1e308, w: 1e308 }, groundRole: 3 }), /quaternion/);

  const before = joltFree(Jolt);
  const original = Jolt.BodyInterface.prototype.CreateBody;
  Jolt.BodyInterface.prototype.CreateBody = function () {
    throw new Error('injected CreateBody');
  };
  try {
    assert.throws(
      () => Terrain.createStaticTerrainBody({
        Jolt,
        bodyInterface: world.bodyInterface,
        mesh: basin.mesh,
        origin: { x: 2, y: 0, z: -1 },
        quaternion: IDENTITY,
        groundRole: 3,
      }),
      /injected CreateBody/
    );
  } finally {
    Jolt.BodyInterface.prototype.CreateBody = original;
  }
  const after = joltFree(Jolt);
  assert.ok(Number.isFinite(before) && Number.isFinite(after), 'native memory evidence required');
  {
    assert.ok(before - after <= 256, `CreateBody fault residual ${before - after} bytes`);
  }
  const recovered = Terrain.createStaticTerrainBody({
    Jolt,
    bodyInterface: world.bodyInterface,
    mesh: basin.mesh,
    origin: { x: 0, y: 0, z: 0 },
    quaternion: IDENTITY,
    groundRole: 3,
  });
  recovered.destroy();
  destroyWorld(Jolt, world);
});
