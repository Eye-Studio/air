import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const PLANET_RADIUS = 6371000;
const PLAYER_RADIUS = 0.36;
const CONTACT_M = 0.005;

function loadApis() {
  const context = vm.createContext({ window: {}, console, Math });
  for (const file of [
    'engine/ring.js',
    'engine/physics/ring-shell.js',
    'engine/physics/orbital-mesh.js',
    'engine/physics/jolt-body.js',
    'shaders/webgpu/ray-intersections.js',
  ]) {
    vm.runInContext(readFileSync(new URL('../' + file, import.meta.url), 'utf8'), context, { filename: file });
  }
  return context.window;
}

async function runOrbit(t, center, travel) {
  // Import/init failure must fail, not silently skip or substitute a mock solver.
  const Jolt = await (await import('jolt-physics')).default();
  const api = loadApis();
  const shell = api.EngineRingShell;
  const wasm = await import('../pkg/physics_wasm.js');
  await wasm.default({module_or_path:readFileSync(new URL('../pkg/physics_wasm_bg.wasm', import.meta.url))});
  const adapter = api.EngineJoltBody.createJoltBodyAdapter(Jolt, {
    ringMeshFactory: api.EngineOrbitalMeshCore.createMeshFactory(wasm.OrbitalShellMesh),
  });
  try {
    assert.equal(adapter.ready, true);
    assert.equal(adapter.stub, false);
    assert.equal(adapter.packageName, 'jolt-physics');
    assert.equal(adapter.version, '1.1.0');
    const ring = api.EngineRing.createOrbitalRing({ center, radius: PLANET_RADIUS, mass: 5.9722e24 });
    const player = {
      pos: api.EngineRing.spawnInside(ring, PLAYER_RADIUS),
      vel: { x: 0, y: 0, z: 0 },
      radius: PLAYER_RADIUS, mass: 1, restitution: 0, friction: 0.85,
    };
    const getBodyUp = p => {
      const x = p.x - center.x, y = p.y - center.y, z = p.z - center.z;
      const length = Math.hypot(x, y, z);
      return { x: x / length, y: y / length, z: z / length };
    };
    const args = {
      player, spheres: [player], playerIndex: 0, sceneObjects: [],
      bodyCenter: center, bodyRadius: PLANET_RADIUS, flatGravity: false,
      getBodyUp, orbitalRing: ring, dt: 1 / 60, g: 9.81,
      locoDelta: { deltaVx: 0, deltaVy: 0, deltaVz: 0 },
    };
    const descriptor = adapter.describeColliders(args);
    const wgsl = api.EngineShaderChunks.webgpuRay.createRayIntersectionsWGSL();
    const radiusMatch = wgsl.match(/fn orbitalRingTubeRadius\(\) -> f32 \{\s*return ([\d.]+);/);
    assert.ok(radiusMatch, 'generated render tube-radius descriptor must be readable');
    const renderedRadius = Number(radiusMatch[1]);
    assert.equal(renderedRadius, 125, 'production tube is 250 m in diameter');
    assert.equal(descriptor.orbitalRing.tubeRadius, renderedRadius, 'Jolt/render radius mismatch');
    assert.equal(descriptor.orbitalRing.majorRadius, PLANET_RADIUS + 200000);
    assert.deepEqual({ ...descriptor.orbitalRing.center }, center);
    assert.equal(descriptor.includePlanetGround, false, 'planet tangent must not provide fake orbit support');
    assert.equal(descriptor.limitations.orbitalRing, 'jolt-shell');
    assert.equal(shell.CONTACT_ERROR_BUDGET, CONTACT_M, 'do not silently relax the contact gate');
    const gap = () => renderedRadius - shell.tubeDistance(ring, player.pos) - PLAYER_RADIUS;
    assert.ok(Math.abs(gap() - 0.08) < 0.0001, 'authored spawn has 8 cm floor clearance');

    let contactCallbacks = 0;
    let groundedSteps = 0;
    let maxAbsGap = 0;
    let worstGapState = '';
    let last;
    let stepIndex = 0;
    function step(dt, supported) {
      args.dt = dt;
      args.playerUp = getBodyUp(player.pos);
      last = adapter.stepBody(args);
      assert.equal(last.backend, 'jolt');
      assert.equal(last.shellOwned, true);
      assert.equal(last.limitations.orbitalRing, 'jolt-shell');
      assert.ok(last.ringPatchCount > 0);
      for (const v of [...Object.values(player.pos), ...Object.values(player.vel)]) {
        assert.ok(Number.isFinite(v), 'solver position/velocity must remain finite');
      }
      // World positions stay doubles; only differences from the Jolt anchor are local.
      const anchor = adapter.getAnchor();
      const localDistance = Math.hypot(player.pos.x - anchor.x, player.pos.y - anchor.y, player.pos.z - anchor.z);
      assert.ok(localDistance < adapter.rebaseLimit + 1, 'Jolt local coordinates must stay bounded');
      const clearance = gap();
      const state = `step=${stepIndex++}, dt=${dt}, arc=${shell.ringAngle(ring, player.pos) * ring.majorRadius} m, grounded=${last.grounded}, rebuilt=${last.rebuilt}, ringRebuilds=${last.ringRebuildCount}`;
      assert.ok(clearance >= -CONTACT_M, `fell through rendered shell: gap=${clearance} m; ${state}`);
      if (supported) {
        if (Math.abs(clearance) > maxAbsGap) {
          maxAbsGap = Math.abs(clearance);
          worstGapState = `gap=${clearance} m; ${state}`;
        }
        if (last.grounded) groundedSteps++;
      }
      contactCallbacks += last.contacts.filter(c => c.playerHit).length;
      return last;
    }

    for (let i = 0; i < 240; i++) step(1 / 60, i >= 60);
    assert.equal(last.grounded, true, 'settled sphere needs actual Jolt support');
    assert.equal(groundedSteps, 180, 'sustained floor support, including sleeping contact cache');
    const settledStats = adapter.getStats();
    const startAngle = shell.ringAngle(ring, player.pos);
    let elapsed = 0;
    let travelSteps = 0;
    groundedSteps = 0;
    if (travel) {
      // Ordinary 8 m/s travel crosses a major-arc cell and the 180 m rebase limit.
      for (let i = 0; i < 2400; i++) {
        const dt = [1 / 120, 1 / 60, 1 / 30][i % 3];
        const angle = shell.ringAngle(ring, player.pos);
        const tx = -Math.sin(angle), tz = Math.cos(angle);
        const speed = player.vel.x * tx + player.vel.z * tz;
        args.locoDelta = { deltaVx: tx * (8 - speed), deltaVy: 0, deltaVz: tz * (8 - speed) };
        step(dt, true);
        elapsed += dt;
        travelSteps++;
      }
      const endAngle = shell.unwrapRingAngle(ring, startAngle, player.pos);
      const distance = (endAngle - startAngle) * ring.majorRadius;
      assert.ok(distance > 8 * elapsed * 0.9 && distance < 8 * elapsed * 1.05, `tangential travel=${distance} m`);
      assert.notEqual(shell.arcIndexAtAngle(ring.majorRadius, endAngle), shell.arcIndexAtAngle(ring.majorRadius, startAngle));
      assert.ok(adapter.getStats().rebuildCount > settledStats.rebuildCount, 'travel must exercise anchor rebase');
      assert.ok(adapter.getStats().ringRebuildCount > settledStats.ringRebuildCount, 'travel must rebuild real shell patches');
      assert.ok(groundedSteps >= travelSteps * 0.99, `grounded ${groundedSteps}/${travelSteps} travel steps`);
      assert.equal(last.grounded, true);
      t.diagnostic(`travel=${distance.toFixed(3)} m in ${elapsed.toFixed(3)} s; grounded=${groundedSteps}/${travelSteps}`);
    }
    const stats = adapter.getStats();
    assert.ok(contactCallbacks > 0, 'real WASM player contact callbacks are required');
    assert.equal(stats.shellCreateFailures, 0);
    assert.equal(stats.shellError, null);
    assert.equal(stats.contactPolicyError, null);
    assert.equal(stats.liveTemps, 0);
    assert.ok(stats.shellFloat3Destroyed > 0, 'welded mesh vertex temporaries are released');
    assert.ok(stats.shellTrianglesDestroyed > 0, 'welded mesh triangle temporaries are released');
    assert.ok(stats.shellSettingsDestroyed > 0 && stats.shellResultsDestroyed > 0);
    t.diagnostic(`max supported gap=${maxAbsGap.toFixed(6)} m (budget ${CONTACT_M} m); contact callbacks=${contactCallbacks}`);
    assert.ok(maxAbsGap <= CONTACT_M, `floor support exceeds ${CONTACT_M} m budget: ${worstGapState}`);
  } finally {
    adapter.destroy();
    assert.equal(adapter.ready, false);
    assert.throws(() => adapter.stepBody({}), /disposed/);
  }
}

test('real Jolt WASM supports ordinary production orbital floor spawn', async t => {
  await runOrbit(t, { x: 0, y: -PLANET_RADIUS, z: 0 }, false);
});

test('real Jolt WASM retains orbital floor contact during translated tangential travel and rebasing', async t => {
  await runOrbit(t, { x: 1.5e11, y: -7e10, z: 9e10 }, true);
});

test('real Jolt WASM retains ordinary orbital floor contact during tangential travel and rebasing', async t => {
  await runOrbit(t, { x: 0, y: -PLANET_RADIUS, z: 0 }, true);
});
