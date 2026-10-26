import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '..');
const require = createRequire(import.meta.url);

function loadAdapterScript(Jolt) {
  const context = vm.createContext({
    window: {},
    console,
    Math,
  });
  const src = readFileSync(join(root, 'engine/physics/jolt-body.js'), 'utf8');
  vm.runInContext(src, context);
  return context.window.EngineJoltBody.createJoltBodyAdapter(Jolt);
}

function loadEngineModules(Jolt) {
  const context = vm.createContext({
    window: {
      EngineBodyPhysics: {
        runWasmBodyStep: () => ({ playerHit: 0, impact: 0, cx: 0, cy: 0, cz: 0 }),
        runJsBodyStep: () => ({ isGrounded: false }),
      },
    },
    console,
    Math,
  });
  vm.runInContext(readFileSync(join(root, 'engine/physics/jolt-body.js'), 'utf8'), context);
  vm.runInContext(readFileSync(join(root, 'engine/physics/engine.js'), 'utf8'), context);
  const adapter = context.window.EngineJoltBody.createJoltBodyAdapter(Jolt);
  const Physics = context.window.EnginePhysics;
  return { context, adapter, Physics };
}

function floorBox(half = 20) {
  return {
    type: 'box',
    name: 'floor',
    center: { x: 0, y: -0.5, z: 0 },
    axisX: { x: 1, y: 0, z: 0 },
    axisY: { x: 0, y: 1, z: 0 },
    axisZ: { x: 0, y: 0, z: 1 },
    half: { x: half, y: 0.5, z: half },
    restitution: 0.05,
    friction: 0.9,
  };
}

function makePlayer(radius = 0.36) {
  return {
    pos: { x: 0, y: radius + 2.5, z: 0 },
    vel: { x: 0, y: 0, z: 0 },
    radius,
    mass: radius ** 3 * 2,
    restitution: 0,
    friction: 0.85,
  };
}

function stepArgs(player, spheres, sceneObjects, extra = {}) {
  return {
    spheres,
    player,
    playerIndex: 0,
    playerUp: { x: 0, y: 1, z: 0 },
    getBodyUp: () => ({ x: 0, y: 1, z: 0 }),
    bodyCenter: { x: 0, y: 0, z: 0 },
    bodyRadius: 0,
    flatGravity: true,
    sceneObjects,
    locoDelta: { deltaVx: 0, deltaVy: 0, deltaVz: 0 },
    dt: 1 / 60,
    g: 9.81,
    ...extra,
  };
}

test('official jolt-physics package is pinned and present', () => {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  assert.equal(pkg.dependencies['jolt-physics'], '1.1.0');
  const installed = require(join(root, 'node_modules/jolt-physics/package.json'));
  assert.equal(installed.version, '1.1.0');
  assert.ok(existsSync(join(root, 'node_modules/jolt-physics/dist/jolt-physics.wasm-compat.js')));
});

test('stub adapter is rejected (ready=false / no stepBody)', () => {
  const stub = loadAdapterScript(null);
  assert.equal(stub.ready, false);
  assert.equal(stub.stepBody, null);
  assert.equal(stub.stub, true);
});

test('real Jolt WASM falling sphere settles on ground', async () => {
  const initJolt = (await import('jolt-physics')).default;
  const Jolt = await initJolt();
  const adapter = loadAdapterScript(Jolt);
  assert.equal(adapter.ready, true);
  assert.equal(typeof adapter.stepBody, 'function');
  assert.equal(adapter.stub, false);
  assert.equal(adapter.version, '1.1.0');
  assert.equal(adapter.packageName, 'jolt-physics');

  const player = makePlayer(0.4);
  const spheres = [player];
  const sceneObjects = [floorBox(20)];

  let grounded = false;
  for (let i = 0; i < 120; i++) {
    const hit = adapter.stepBody(stepArgs(player, spheres, sceneObjects));
    grounded = grounded || hit.grounded;
  }

  assert.ok(player.pos.y < 1.0, `expected land below 1m, got y=${player.pos.y}`);
  assert.ok(player.pos.y > 0.35, `expected above floor, got y=${player.pos.y}`);
  assert.ok(Math.abs(player.vel.y) < 0.5, `expected settle, vy=${player.vel.y}`);
  assert.ok(grounded, 'expected grounded contact flag from Jolt');
  assert.equal(adapter.getStats().liveTemps, 0, 'no leftover temp WASM objects');
  adapter.destroy();
});

test('real Jolt interest preserves source slots, pauses distant bodies and reactivates saved velocity', async () => {
  const Jolt = await (await import('jolt-physics')).default();
  const adapter = loadAdapterScript(Jolt);
  const player = makePlayer();
  const dormant = makePlayer(); dormant.pos.x = 1000; dormant.vel.x = 2;
  const active = makePlayer(); active.pos.x = 3; active.vel.x = 1;
  const spheres = [player, dormant, active];
  const boxes = [floorBox(2000), { ...floorBox(1), center: { x: 1000, y: -0.5, z: 0 } }];
  let physicsInterest = { sphereIndices: [0, 2], objectIndices: [0] };
  const saved = JSON.stringify(dormant);
  const args = () => stepArgs(player, spheres, boxes, { physicsInterest, g: 0 });
  try {
    const desc = adapter.describeColliders(args());
    assert.deepEqual(Array.from(desc.colliders.filter(c => c.type === 'sphere'), c => c.index), [0, 2]);
    assert.equal(desc.colliders.filter(c => c.role === 'scene').length, 1);
    for (let i = 0; i < 10; i++) adapter.stepBody(args());
    assert.equal(JSON.stringify(dormant), saved);
    assert.ok(active.pos.x > 3.1);
    const activeX = active.pos.x;
    const beforeKey = adapter.sceneGeometryKey(args());
    physicsInterest = { sphereIndices: [0, 1, 2], objectIndices: [0, 1] };
    assert.notEqual(adapter.sceneGeometryKey(args()), beforeKey);
    adapter.stepBody(args());
    assert.ok(dormant.pos.x > 1000, 'resumed source slot1 velocity');
    assert.ok(active.pos.x > activeX, 'source slot2 survived membership rebuild');
    assert.ok(dormant.vel.x > 1.9);
    assert.throws(() => adapter.stepBody(stepArgs(player, spheres, boxes, {
      physicsInterest: { sphereIndices: [2], objectIndices: [] },
    })), /retain player/);
    assert.throws(() => adapter.sceneGeometryKey(stepArgs(player, spheres, boxes, {
      physicsInterest: { sphereIndices: [0, 2, 2], objectIndices: [] },
    })), /sorted unique/);
  } finally { adapter.destroy(); }
});

test('oriented box blocks sphere and supports grounding', async () => {
  const initJolt = (await import('jolt-physics')).default;
  const Jolt = await initJolt();
  const adapter = loadAdapterScript(Jolt);
  const player = {
    pos: { x: 0, y: 0.4, z: 0 },
    vel: { x: 4, y: 0, z: 0 },
    radius: 0.4,
    mass: 1,
    restitution: 0,
    friction: 0.8,
  };
  const spheres = [player];
  const yaw = Math.PI / 6;
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const sceneObjects = [
    floorBox(30),
    {
      type: 'box',
      name: 'wall',
      center: { x: 2.0, y: 1.2, z: 0 },
      axisX: { x: c, y: 0, z: -s },
      axisY: { x: 0, y: 1, z: 0 },
      axisZ: { x: s, y: 0, z: c },
      half: { x: 0.6, y: 1.2, z: 3.0 },
      restitution: 0,
      friction: 0.8,
    },
  ];

  let blocked = false;
  let grounded = false;
  for (let i = 0; i < 180; i++) {
    const hit = adapter.stepBody(stepArgs(player, spheres, sceneObjects));
    grounded = grounded || hit.grounded;
    if (player.pos.x < 2.0 && Math.abs(player.vel.x) < 3.5) blocked = true;
  }

  assert.ok(player.pos.x < 2.5, `oriented box should obstruct, x=${player.pos.x}`);
  assert.ok(blocked || Math.abs(player.vel.x) < 1.0, `expected velocity reduced by wall, vx=${player.vel.x}`);
  assert.ok(grounded, 'ground contact required for jump/contact flags');
  adapter.destroy();
});

test('locomotion delta mutates player sphere in place', async () => {
  const initJolt = (await import('jolt-physics')).default;
  const Jolt = await initJolt();
  const adapter = loadAdapterScript(Jolt);
  const player = {
    pos: { x: 0, y: 0.4, z: 0 },
    vel: { x: 0, y: 0, z: 0 },
    radius: 0.4,
    mass: 1,
    restitution: 0,
    friction: 0.9,
  };
  const spheres = [player];
  const sceneObjects = [floorBox(40)];

  for (let i = 0; i < 30; i++) {
    adapter.stepBody(stepArgs(player, spheres, sceneObjects));
  }
  const x0 = player.pos.x;
  for (let i = 0; i < 60; i++) {
    adapter.stepBody(stepArgs(player, spheres, sceneObjects, {
      locoDelta: { deltaVx: 3.0, deltaVy: 0, deltaVz: 0 },
    }));
  }
  assert.ok(player.pos.x > x0 + 0.5, `locomotion should advance +X, x0=${x0} x=${player.pos.x}`);
  assert.equal(spheres[0], player);
  adapter.destroy();
});

test('scene rebase keeps local coords bounded and destroy cleans WASM world', async () => {
  const initJolt = (await import('jolt-physics')).default;
  const Jolt = await initJolt();
  const adapter = loadAdapterScript(Jolt);
  const player = {
    pos: { x: 0, y: 0.4, z: 0 },
    vel: { x: 0, y: 0, z: 0 },
    radius: 0.4,
    mass: 1,
    restitution: 0,
    friction: 0.8,
  };
  const spheres = [player];
  const sceneObjects = [floorBox(2000)];

  adapter.stepBody(stepArgs(player, spheres, sceneObjects));
  const a0 = adapter.getAnchor();
  player.pos.x = 500;
  player.pos.y = 0.4;
  adapter.stepBody(stepArgs(player, spheres, sceneObjects));
  const a1 = adapter.getAnchor();
  assert.ok(Math.hypot(a1.x - a0.x, a1.y - a0.y, a1.z - a0.z) > 100, 'anchor should rebase after large travel');
  assert.ok(Math.abs(player.pos.x - a1.x) < adapter.rebaseLimit, 'player stays near new anchor');
  adapter.destroy();
  assert.equal(adapter.getAnchor().x, 0);
});

test('facade load path requires async factory; CDN URL absent; default jolt', () => {
  const engineSrc = readFileSync(join(root, 'engine/physics/engine.js'), 'utf8');
  assert.equal(engineSrc.includes('cdn.jsdelivr.net'), false);
  assert.equal(engineSrc.includes('unpkg.com'), false);
  assert.ok(engineSrc.includes("await factory()"));
  assert.ok(engineSrc.includes('/vendor/jolt-physics/dist/jolt-physics.wasm-compat.js'));
  assert.ok(engineSrc.includes("backend !== 'jolt'"), 'Jolt path skips legacy push/snap');

  const appSrc = readFileSync(join(root, 'env/browser/app.js'), 'utf8');
  assert.equal(appSrc.includes("sceneMode === 'lab-room' ? 'js'"), false, 'lab must not force js backend');
  assert.ok(appSrc.includes('physicsEngine.setBackendMode(physicsBackendMode)'));

  const context = vm.createContext({
    window: {
      EngineBodyPhysics: {
        runWasmBodyStep: () => ({ playerHit: 0, impact: 0, cx: 0, cy: 0, cz: 0 }),
        runJsBodyStep: () => ({ isGrounded: false }),
      },
      EngineJoltBody: {
        createJoltBodyAdapter: () => ({ ready: false, stepBody: null, stub: true }),
      },
    },
    console,
    Math,
  });
  vm.runInContext(readFileSync(join(root, 'engine/physics/engine.js'), 'utf8'), context);
  const engine = context.window.EnginePhysics.createPhysicsEngine({
    maxSpheres: 4,
    floatsPerSphere: 10,
    useWasmBodyPhysics: false,
  });
  assert.equal(engine.getBackendMode(), 'jolt');
  assert.equal(engine.getActiveBackend(), 'js');
});

test('describeColliders omits distant planet ground; convex radius valid', async () => {
  const initJolt = (await import('jolt-physics')).default;
  const Jolt = await initJolt();
  const adapter = loadAdapterScript(Jolt);
  const player = makePlayer();
  const R = 6371000;
  const near = adapter.describeColliders({
    sceneObjects: [{
      type: 'box',
      name: 'lab.floor',
      center: { x: 0, y: -0.05, z: 0 },
      axisX: { x: 1, y: 0, z: 0 },
      axisY: { x: 0, y: 1, z: 0 },
      axisZ: { x: 0, y: 0, z: 1 },
      half: { x: 50, y: 0.05, z: 50 },
      restitution: 0.25,
      friction: 0.4,
    }],
    spheres: [player],
    playerIndex: 0,
    bodyCenter: { x: 0, y: -R, z: 0 },
    bodyRadius: R,
    flatGravity: false,
    getBodyUp: () => ({ x: 0, y: 1, z: 0 }),
  });
  assert.equal(near.version, 2);
  assert.ok(near.colliders.some((c) => c.role === 'planet-tangent'));
  assert.ok(near.limitations.maxTangentErrorAtRebase < 0.01);

  const orbitPlayer = {
    ...makePlayer(),
    pos: { x: 0, y: R + 200000, z: 0 },
  };
  const orbit = adapter.describeColliders({
    sceneObjects: [],
    spheres: [orbitPlayer],
    playerIndex: 0,
    bodyCenter: { x: 0, y: 0, z: 0 },
    bodyRadius: R,
    flatGravity: false,
    getBodyUp: (p) => {
      const len = Math.hypot(p.x, p.y, p.z) || 1;
      return { x: p.x / len, y: p.y / len, z: p.z / len };
    },
  });
  assert.equal(orbit.includePlanetGround, false);
  assert.ok(!orbit.colliders.some((c) => c.role === 'planet-tangent'));

  const tiny = adapter.boxConvexRadius({ x: 0.01, y: 2, z: 2 });
  assert.ok(tiny > 0 && tiny < 0.01, `convex radius must fit half-extent, got ${tiny}`);
  adapter.destroy();
});

test('orbit 200km anchor stays near player without per-frame rebuild', async () => {
  const initJolt = (await import('jolt-physics')).default;
  const Jolt = await initJolt();
  const adapter = loadAdapterScript(Jolt);
  const R = 6371000;
  const alt = 200000;
  const player = {
    pos: { x: 0, y: R + alt, z: 0 },
    vel: { x: 0, y: 0, z: 0 },
    radius: 0.4,
    mass: 1,
    restitution: 0,
    friction: 0.8,
  };
  const spheres = [player];
  const getBodyUp = (p) => {
    const len = Math.hypot(p.x, p.y, p.z) || 1;
    return { x: p.x / len, y: p.y / len, z: p.z / len };
  };
  const args = {
    spheres,
    player,
    playerIndex: 0,
    playerUp: getBodyUp(player.pos),
    getBodyUp,
    bodyCenter: { x: 0, y: 0, z: 0 },
    bodyRadius: R,
    flatGravity: false,
    sceneObjects: [],
    locoDelta: { deltaVx: 0, deltaVy: 0, deltaVz: 0 },
    dt: 1 / 60,
    g: 0,
  };

  adapter.stepBody(args);
  const a0 = adapter.getAnchor();
  const rebuilds0 = adapter.getStats().rebuildCount;
  assert.ok(Math.hypot(a0.x - player.pos.x, a0.y - player.pos.y, a0.z - player.pos.z) < 1);
  for (let i = 0; i < 45; i++) {
    const hit = adapter.stepBody(args);
    assert.equal(hit.rebuilt, false, `frame ${i} must not rebuild`);
  }
  assert.equal(adapter.getStats().rebuildCount, rebuilds0);
  const a1 = adapter.getAnchor();
  assert.deepEqual(a1, a0);
  adapter.destroy();
});

test('flat high-altitude teleport does not thrash rebuilds; zero-g preserved', async () => {
  const initJolt = (await import('jolt-physics')).default;
  const Jolt = await initJolt();
  const adapter = loadAdapterScript(Jolt);
  const player = {
    pos: { x: 0, y: 500, z: 0 },
    vel: { x: 0, y: 0, z: 0 },
    radius: 0.4,
    mass: 1,
    restitution: 0,
    friction: 0.5,
  };
  const spheres = [player];
  const sceneObjects = [];
  adapter.stepBody(stepArgs(player, spheres, sceneObjects, { g: 0, gravityScale: 1 }));
  const rebuilds0 = adapter.getStats().rebuildCount;
  const y0 = player.pos.y;
  for (let i = 0; i < 30; i++) {
    adapter.stepBody(stepArgs(player, spheres, sceneObjects, { g: 0 }));
  }
  assert.equal(adapter.getStats().rebuildCount, rebuilds0);
  assert.ok(Math.abs(player.pos.y - y0) < 1e-3, `zero-g must not fall, y0=${y0} y=${player.pos.y}`);
  assert.ok(Math.abs(player.vel.y) < 1e-3, `zero-g vy=${player.vel.y}`);
  adapter.destroy();
});

test('explicit collider revision and half-extent resize rebuild once', async () => {
  const initJolt = (await import('jolt-physics')).default;
  const Jolt = await initJolt();
  const adapter = loadAdapterScript(Jolt);
  const player = { pos: { x: 0, y: 0.5, z: 0 }, vel: { x: 0, y: 0, z: 0 }, radius: 0.4, mass: 1, restitution: 0, friction: 0.8 };
  const spheres = [player];
  const sceneObjects = [floorBox(10)];
  adapter.stepBody(stepArgs(player, spheres, sceneObjects, { sceneRevision: 1, colliderRevision: 1 }));
  const r0 = adapter.getStats().rebuildCount;
  for (let i = 0; i < 10; i++) {
    adapter.stepBody(stepArgs(player, spheres, sceneObjects, { sceneRevision: 1, colliderRevision: 1 }));
  }
  assert.equal(adapter.getStats().rebuildCount, r0);
  sceneObjects[0].half.x = 12;
  adapter.stepBody(stepArgs(player, spheres, sceneObjects, { sceneRevision: 1, colliderRevision: 2 }));
  assert.equal(adapter.getStats().rebuildCount, r0 + 1);
  adapter.destroy();
});

test('sleeping grounded support stays cached; jump wakes via velocity sync', async () => {
  const initJolt = (await import('jolt-physics')).default;
  const Jolt = await initJolt();
  const adapter = loadAdapterScript(Jolt);
  const player = makePlayer(0.4);
  const spheres = [player];
  const sceneObjects = [floorBox(20)];
  let grounded = false;
  for (let i = 0; i < 180; i++) {
    const hit = adapter.stepBody(stepArgs(player, spheres, sceneObjects));
    grounded = grounded || hit.grounded;
  }
  assert.ok(grounded);
  const posSyncBefore = adapter.getStats().posSyncCount;
  let stillGrounded = true;
  for (let i = 0; i < 60; i++) {
    const hit = adapter.stepBody(stepArgs(player, spheres, sceneObjects));
    stillGrounded = stillGrounded && hit.grounded;
  }
  assert.ok(stillGrounded, 'sleeping support cache must keep grounded');
  assert.ok(adapter.getStats().posSyncCount - posSyncBefore < 5, 'settled frames must not SetPosition every step');

  player.vel.y = 5;
  const velBefore = adapter.getStats().velSyncCount;
  adapter.stepBody(stepArgs(player, spheres, sceneObjects));
  assert.ok(adapter.getStats().velSyncCount > velBefore, 'jump velocity must sync');
  adapter.destroy();
});

test('facade Jolt path: lab jump/box support and sphere solver without decorative push', async () => {
  const initJolt = (await import('jolt-physics')).default;
  const Jolt = await initJolt();
  const { adapter, Physics } = loadEngineModules(Jolt);
  const engine = Physics.createPhysicsEngine({
    maxSpheres: 8,
    floatsPerSphere: 10,
    useWasmBodyPhysics: false,
  });
  engine.setBackendMode('jolt');
  engine.jolt.body = adapter;
  engine.jolt.ready = true;

  const player = makePlayer(0.4);
  const prop = {
    pos: { x: 1.2, y: 0.3, z: 0 },
    vel: { x: 0, y: 0, z: 0 },
    radius: 0.3,
    mass: 1,
    restitution: 0.1,
    friction: 0.4,
  };
  const spheres = [player, prop];
  const sceneObjects = [floorBox(20)];
  let pushCalled = 0;
  let snapCalled = 0;
  const playerCtrl = {
    applyLocomotion: () => ({ deltaVx: 0, deltaVy: 0, deltaVz: 0 }),
    isGrounded: false,
    isOnBodySurface: () => false,
    getFeetOffset: () => player.radius,
    characterLayer: null,
    snapToGround: () => { snapCalled += 1; },
    pushOffDecorativeSpheres: () => { pushCalled += 1; },
    finalizeGroundContact: () => { snapCalled += 1; },
  };

  let grounded = false;
  for (let i = 0; i < 120; i++) {
    const result = engine.stepPlayer({
      player,
      playerUp: { x: 0, y: 1, z: 0 },
      playerCtrl,
      dirX: 0, dirY: 0, dirZ: 0, dirLen: 0,
      playerHasMoveInput: false,
      playerIsSprinting: false,
      bodyCenter: { x: 0, y: 0, z: 0 },
      bodyRadius: 0,
      floorBounceGlobal: 0,
      objBounceGlobal: 0,
      damping: 0,
      getBodyUp: () => ({ x: 0, y: 1, z: 0 }),
      dot3: (a, b) => a.x * b.x + a.y * b.y + a.z * b.z,
      resolveSphereBoxCollisions: () => false,
      sceneObjects,
      playerIndex: 0,
      spheres,
      queueCollisionAudio: () => {},
      dt: 1 / 60,
      g: 9.81,
      flatGravity: true,
    });
    assert.equal(result.backendUsed, 'jolt');
    grounded = grounded || result.playerGrounded;
  }
  assert.equal(pushCalled, 0, 'Jolt path must not apply decorative sphere push');
  assert.equal(snapCalled, 0, 'Jolt path must not flat-snap');
  assert.ok(grounded, 'facade must report Jolt grounded');
  assert.ok(player.pos.y > 0.35 && player.pos.y < 1.0);

  // Sphere-sphere solver contact: prop beside player should be moved by the solver, not a post push.
  const propY0 = prop.pos.y;
  for (let i = 0; i < 90; i++) {
    engine.stepPlayer({
      player,
      playerUp: { x: 0, y: 1, z: 0 },
      playerCtrl,
      dirX: 0, dirY: 0, dirZ: 0, dirLen: 0,
      playerHasMoveInput: false,
      playerIsSprinting: false,
      bodyCenter: { x: 0, y: 0, z: 0 },
      bodyRadius: 0,
      floorBounceGlobal: 0,
      objBounceGlobal: 0,
      damping: 0,
      getBodyUp: () => ({ x: 0, y: 1, z: 0 }),
      dot3: (a, b) => a.x * b.x + a.y * b.y + a.z * b.z,
      resolveSphereBoxCollisions: () => false,
      sceneObjects,
      playerIndex: 0,
      spheres,
      queueCollisionAudio: () => {},
      dt: 1 / 60,
      g: 9.81,
      flatGravity: true,
    });
  }
  assert.ok(prop.pos.y > 0.25, `decorative sphere rests via solver, y=${prop.pos.y} (was ${propY0})`);

  player.vel.y = 6;
  playerCtrl.isGrounded = true;
  engine.stepPlayer({
    player,
    playerUp: { x: 0, y: 1, z: 0 },
    playerCtrl,
    dirX: 0, dirY: 0, dirZ: 0, dirLen: 0,
    playerHasMoveInput: false,
    playerIsSprinting: false,
    bodyCenter: { x: 0, y: 0, z: 0 },
    bodyRadius: 0,
    floorBounceGlobal: 0,
    objBounceGlobal: 0,
    damping: 0,
    getBodyUp: () => ({ x: 0, y: 1, z: 0 }),
    dot3: (a, b) => a.x * b.x + a.y * b.y + a.z * b.z,
    resolveSphereBoxCollisions: () => false,
    sceneObjects,
    playerIndex: 0,
    spheres,
    queueCollisionAudio: () => {},
    dt: 1 / 60,
    g: 9.81,
    flatGravity: true,
  });
  assert.ok(player.vel.y > 1, 'jump velocity survives facade Jolt step');
  adapter.destroy();
});

test('Earth tangent error bound at rebase distance', () => {
  const context = vm.createContext({ window: {}, console, Math });
  vm.runInContext(readFileSync(join(root, 'engine/physics/jolt-body.js'), 'utf8'), context);
  const err = context.window.EngineJoltBody.planetTangentError(6371000, 180);
  assert.ok(err > 0 && err < 0.003, `expected ~2.5mm, got ${err}`);
});

test('real Earth solver preserves local detail, support and jump separation', async () => {
  const Jolt = await (await import('jolt-physics')).default();
  const adapter = loadAdapterScript(Jolt);
  const R = 6371000;
  const player = makePlayer();
  player.pos.y += R;
  const getBodyUp = (p) => {
    const length = Math.hypot(p.x, p.y, p.z);
    return { x: p.x / length, y: p.y / length, z: p.z / length };
  };
  const args = stepArgs(player, [player], [], {
    flatGravity: false, bodyRadius: R, getBodyUp,
  });
  try {
    let hit;
    for (let i = 0; i < 240; i++) {
      args.playerUp = getBodyUp(player.pos);
      hit = adapter.stepBody(args);
    }
    const gap = Math.hypot(player.pos.x, player.pos.y, player.pos.z) - R - player.radius;
    assert.ok(Math.abs(gap) < 0.02, `Earth support gap ${gap}`);
    assert.equal(hit.grounded, true);
    const before = player.pos.x;
    player.vel.x = 0.25;
    adapter.stepBody(args);
    assert.ok(player.pos.x - before > 0.001, 'millimetre movement must survive Earth coordinates');
    player.vel.y = 5;
    for (let i = 0; i < 10; i++) hit = adapter.stepBody(args);
    assert.equal(hit.grounded, false, 'airborne player must lose cached support');
    assert.ok(player.pos.y - R > player.radius + 0.4);
  } finally {
    adapter.destroy();
  }
});
