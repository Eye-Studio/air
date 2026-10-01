import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { cookTerrainPatch } from '../tools/cook-terrain-patch.mjs';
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
  vm.runInContext(readFileSync(join(root, 'engine/world.js'), 'utf8'), context);
  vm.runInContext(readFileSync(join(root, 'engine/terrain/height-grid.js'), 'utf8'), context);
  vm.runInContext(readFileSync(join(root, 'engine/terrain/runtime-patch.js'), 'utf8'), context);
  vm.runInContext(readFileSync(join(root, 'engine/physics/water-terrain.js'), 'utf8'), context);
  return {
    World: context.window.EngineWorld,
    HeightGrid: context.window.EngineTerrainHeightGrid,
    RuntimePatch: context.window.EngineTerrainRuntimePatch,
    Terrain: context.window.EngineWaterTerrain,
  };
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

function settle(jolt, steps = 240) {
  for (let i = 0; i < steps; i++) jolt.Step(1 / 60, 2);
}

function contactGap(patch, p) {
  const { spacing, cells } = patch.grid;
  const u = (p.x - patch.grid.minX) / spacing;
  const v = (p.z - patch.grid.minZ) / spacing;
  assert.ok(u >= 0 && u <= cells && v >= 0 && v <= cells, 'body remains inside terrain');
  const i = Math.min(cells - 1, Math.floor(u));
  const j = Math.min(cells - 1, Math.floor(v));
  const triangle = (j * cells + i) * 2 + ((u - i) + (v - j) <= 1 ? 0 : 1);
  const positions = patch.mesh.positions;
  const vertex = n => {
    const k = patch.mesh.indices[triangle * 3 + n] * 3;
    return [positions[k], positions[k + 1], positions[k + 2]];
  };
  const [a, b, c] = [vertex(0), vertex(1), vertex(2)];
  const ab = b.map((x, k) => x - a[k]);
  const ac = c.map((x, k) => x - a[k]);
  const n = [ab[1]*ac[2]-ab[2]*ac[1], ab[2]*ac[0]-ab[0]*ac[2], ab[0]*ac[1]-ab[1]*ac[0]];
  const len = Math.hypot(...n);
  assert.ok(n[1] > 0);
  const distance = ((p.x-a[0])*n[0] + (p.y-a[1])*n[1] + (p.z-a[2])*n[2]) / len;
  return distance - RADIUS;
}

async function runContactTest(patch, t) {
  const Jolt = await (await import('jolt-physics')).default();
  const { Terrain } = loadApis();
  const world = setupWorld(Jolt);
  let terrain;
  const bodies = [];
  try {
    terrain = Terrain.createStaticTerrainBody({
      Jolt, bodyInterface: world.bodyInterface, mesh: patch.mesh,
      origin: { x: 0, y: 0, z: 0 }, quaternion: IDENTITY, groundRole: 3,
    });
    for (const [x, z] of [[0, 0], [-24, 16], [24, -16]]) {
      const height = patch.queryLocal ? patch.queryLocal(x, z).height : patch.sampleMeshHeight(x, z);
      bodies.push(addSphere(Jolt, world.bodyInterface, x, height + RADIUS + 2, z));
    }
    settle(world.jolt);
    const gaps = bodies.map(body => contactGap(patch, bodyPos(body)));
    for (const gap of gaps) assert.ok(Math.abs(gap) <= CONTACT_M, 'triangle normal contact gap ' + gap);
    assert.equal(terrain.stats.settingsDestroyed, 1);
    assert.equal(terrain.stats.resultsDestroyed, 1);
    assert.equal(terrain.stats.float3Destroyed, patch.mesh.vertexCount);
    assert.equal(terrain.stats.triangleDestroyed, patch.mesh.triangleCount);
    t.diagnostic('actual WASM triangle-normal contact gaps (m): ' + JSON.stringify(gaps));
  } finally {
    for (const body of bodies) {
      world.bodyInterface.RemoveBody(body.GetID());
      world.bodyInterface.DestroyBody(body.GetID());
    }
    terrain?.destroy();
    terrain?.destroy();
    destroyWorld(Jolt, world);
  }
}

test('real WASM contacts with shared curved geographic mesh at a translated planet', async t => {
  const { World, HeightGrid } = loadApis();
  const patch = HeightGrid.createGeographicPatch({
    world: World,
    body: { center: { x: 1.5e11, y: -7e10, z: 9e10 }, radius: 6371000 },
    lat: 23, lon: 0, halfExtent: 64, spacing: 8,
    sampleHeight: (lat, lon) => 9000 + lat * 8 + lon * 5,
  });
  await runContactTest(patch, t);
});

test('real WASM contacts with permanent downloaded Earth DEM, when present', async t => {
  const sourceDir = join(root, 'assets/world/terrain/regions/earth-spawn');
  if (!existsSync(join(sourceDir, 'region.json'))) {
    t.skip('permanent local geographic assets absent');
    return;
  }
  const outDir = mkdtempSync(join(tmpdir(), 'air-dem-contact-'));
  try {
    const { patch, manifest, meshPath } = cookTerrainPatch({
      lat: 23, lon: 0, zoom: 14, halfExtent: 64, spacing: 8,
      sourceDir, outDir, name: 'dem-contact',
    });
    assert.ok(patch.descriptor.anchorHeight > 300, 'actual elevation, not zero fallback');
    const { RuntimePatch } = loadApis();
    const runtime = RuntimePatch.load(manifest, readFileSync(meshPath));
    const surface = runtime.queryLocal(0, 0);
    const down = { x: -runtime.frame.up.x, y: -runtime.frame.up.y, z: -runtime.frame.up.z };
    const ray = runtime.intersectRay(runtime.localToWorld({ x: 0, y: 10, z: 0 }), down, 0, 100);
    assert.ok(ray, 'actual cooked mesh ray hit');
    assert.ok(Math.abs(ray.localPoint.y-surface.height) < 1e-6);
    await runContactTest(runtime, t);
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
});
