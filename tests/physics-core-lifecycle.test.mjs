import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const source = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function wasmNamespace() {
  const memory = new WebAssembly.Memory({ initial: 1, maximum: 4 });
  const state = { ptr: 0, len: 32, ptrReads: 0, lenReads: 0, initCalls: 0 };
  const mod = {
    default: async () => { state.initCalls++; },
    get_physics_memory: () => memory,
    get_physics_buffer_ptr: () => { state.ptrReads++; return state.ptr; },
    physics_buffer_len: () => { state.lenReads++; return state.len; },
    physics_step_planet_local() {},
    physics_step() {},
    OrbitalShellMesh: class {
      positions() { return new Float32Array([1, 2, 3]); }
      indices() { return new Uint32Array([0, 0, 0]); }
      free() {}
    },
  };
  return { mod, memory, state };
}

function fixture(options = {}) {
  const ns = wasmNamespace();
  const counts = { wasmLoads: 0, joltLoads: 0, joltInits: 0, adapters: 0, destroys: 0 };
  let adapterOptions;
  const originalMesh = () => { throw new Error('global mesh factory must not be patched'); };
  const window = {
    EngineBodyPhysics: {},
    EngineRingShell: { tessellateRingShellMesh: originalMesh },
    EngineJoltBody: { createJoltBodyAdapter(_module, injected) {
      counts.adapters++;
      adapterOptions = injected;
      return { ready: true, stub: false, stepBody: () => ({}), destroy() { counts.destroys++; } };
    } },
  };
  const context = vm.createContext({ window, console: { warn() {}, log() {} }, Float32Array, Uint32Array });
  vm.runInContext(source('engine/physics/orbital-mesh.js'), context);
  vm.runInContext(source('engine/physics/engine.js'), context);
  const engine = window.EnginePhysics.createPhysicsEngine({
    maxSpheres: 1, floatsPerSphere: 10, useWasmBodyPhysics: true,
    loadWasmModule: async () => { counts.wasmLoads++; return ns.mod; },
    loadJoltModule: async () => {
      counts.joltLoads++;
      return { default: async () => { counts.joltInits++; return {}; } };
    },
    ...options,
  });
  return { engine, counts, ns, context, window, originalMesh, adapterOptions: () => adapterOptions };
}

function assertClosed(engine) {
  assert.equal(engine.getStatus().backend, 'disposed');
  assert.equal(engine.getStatus().active, false);
  assert.equal(engine.wasm.ready, false);
  assert.equal(engine.wasm.loaded, false);
  assert.equal(engine.wasm.memory, null);
  assert.equal(engine.wasm.module, null);
  assert.equal(engine.wasm.bufferView, null);
  assert.equal(engine.wasm.step, null);
  assert.equal(engine.wasm.stepBodyLocal, null);
  assert.equal(engine.jolt.ready, false);
  assert.equal(engine.jolt.loading, false);
  assert.equal(engine.jolt.module, null);
  assert.equal(engine.jolt.body, null, 'closed failure handlers must not publish a stub');
  assert.throws(() => engine.stepPlayer({}), /dispos|closed/i);
  assert.throws(() => engine.setBackendMode('js'), /dispos|closed/i);
}

test('concurrent WASM and Jolt loads share initialization and one injected mesh adapter', async () => {
  const gate = deferred();
  const entered = deferred();
  const ns = wasmNamespace();
  let imports = 0;
  const f = fixture({ loadWasmModule: () => { imports++; entered.resolve(); return gate.promise; } });
  const pending = [f.engine.bootWasm(), f.engine.bootWasm(), f.engine.loadJolt(), f.engine.loadJolt()];
  await entered.promise;
  assert.equal(imports, 1);
  gate.resolve(ns.mod);
  assert.deepEqual(await Promise.all(pending), [true, true, true, true]);
  assert.equal(ns.state.initCalls, 1);
  assert.equal(f.counts.joltLoads, 1);
  assert.equal(f.counts.joltInits, 1);
  assert.equal(f.counts.adapters, 1);
  assert.equal(typeof f.adapterOptions()?.ringMeshFactory, 'function');
  assert.equal(f.window.EngineRingShell.tessellateRingShellMesh, f.originalMesh);
  assert.equal(await f.engine.bootWasm(), true);
  assert.equal(await f.engine.loadJolt(), true);
  assert.equal(imports, 1);
  assert.equal(f.counts.adapters, 1);
  f.engine.dispose();
  f.engine.dispose();
  assert.equal(f.counts.destroys, 1);
  assertClosed(f.engine);
  assert.throws(() => f.adapterOptions().ringMeshFactory(ring, range, anchor), /dispos|closed/i);
  assert.equal(await f.engine.bootWasm(), false);
  assert.equal(await f.engine.loadJolt(), false);
  assert.equal(imports, 1);
  assert.equal(f.counts.joltLoads, 1);
});

for (const loader of ['wasm', 'jolt']) {
  for (const boundary of ['import', 'init']) {
    for (const outcome of ['resolve', 'reject']) {
      test(`dispose during ${loader} ${boundary}: late ${outcome} cannot publish or allocate`, async () => {
        const gate = deferred();
        const entered = deferred();
        let initCalls = 0;
        const ns = wasmNamespace();
        const namespace = loader === 'wasm' ? ns.mod : { default: async () => ({}) };
        if (boundary === 'init') {
          namespace.default = () => { initCalls++; entered.resolve(); return gate.promise; };
        } else {
          const original = namespace.default;
          namespace.default = (...args) => { initCalls++; return original(...args); };
        }
        const load = boundary === 'import'
          ? () => { entered.resolve(); return gate.promise; }
          : async () => namespace;
        const f = fixture({ [loader === 'wasm' ? 'loadWasmModule' : 'loadJoltModule']: load });
        const method = loader === 'wasm' ? 'bootWasm' : 'loadJolt';
        const first = f.engine[method]();
        const second = f.engine[method]();
        await entered.promise;
        f.engine.dispose();
        assertClosed(f.engine);
        if (outcome === 'reject') gate.reject(new Error('late loader failure'));
        else gate.resolve(boundary === 'import' ? namespace : {});
        assert.deepEqual(await Promise.all([first, second]), [false, false]);
        assert.equal(initCalls, boundary === 'init' ? 1 : 0);
        assert.equal(f.counts.adapters, 0);
        assert.equal(f.counts.destroys, 0);
        assert.equal(f.engine.wasm.error, null, 'late errors cannot repopulate closed state');
        assert.equal(f.engine.jolt.error, null, 'late errors cannot repopulate closed state');
        assertClosed(f.engine);
      });
    }
  }
}

for (const exportForm of ['object', 'function']) {
  test(`WASM initialization supports memory ${exportForm} export`, async () => {
    const ns = wasmNamespace();
    delete ns.mod.get_physics_memory;
    ns.mod.memory = exportForm === 'object' ? ns.memory : () => ns.memory;
    const f = fixture({ loadWasmModule: async () => ns.mod });
    assert.equal(await f.engine.bootWasm(), true);
    assert.equal(f.engine.wasm.memory, ns.memory);
    assert.equal(f.engine.wasm.bufferView.buffer, ns.memory.buffer);
    f.engine.dispose();
    assertClosed(f.engine);
  });
}

test('dispose before loading never calls either injected loader', async () => {
  const f = fixture();
  f.engine.dispose();
  assert.deepEqual(await Promise.all([f.engine.bootWasm(), f.engine.loadJolt()]), [false, false]);
  assert.equal(f.counts.wasmLoads, 0);
  assert.equal(f.counts.joltLoads, 0);
  assert.equal(f.counts.adapters, 0);
  assertClosed(f.engine);
});

test('disposing Jolt while shared WASM import is pending cannot allocate an adapter', async () => {
  const gate = deferred();
  const entered = deferred();
  const f = fixture({ loadWasmModule: () => { entered.resolve(); return gate.promise; } });
  const pending = f.engine.loadJolt();
  await entered.promise;
  f.engine.dispose();
  gate.resolve(f.ns.mod);
  assert.equal(await pending, false);
  assert.equal(f.counts.adapters, 0);
  assertClosed(f.engine);
});

test('refreshView re-queries pointer and length after real memory.grow', async () => {
  const f = fixture();
  assert.equal(await f.engine.bootWasm(), true);
  const old = f.engine.wasm.bufferView;
  const reads = { ptr: f.ns.state.ptrReads, len: f.ns.state.lenReads };
  f.ns.memory.grow(1);
  f.ns.state.ptr = 128;
  f.ns.state.len = 40;
  new Float32Array(f.ns.memory.buffer, 128, 40)[0] = 123;
  f.engine.wasm.refreshView();
  assert.equal(old.byteLength, 0, 'real memory growth detaches the old ArrayBuffer');
  assert.equal(f.engine.wasm.bufferView.buffer, f.ns.memory.buffer);
  assert.equal(f.engine.wasm.bufferView.byteOffset, 128);
  assert.equal(f.engine.wasm.bufferView.length, 40);
  assert.equal(f.engine.wasm.bufferView[0], 123);
  assert.ok(f.ns.state.ptrReads > reads.ptr);
  assert.ok(f.ns.state.lenReads > reads.len);
  f.engine.dispose();
  assertClosed(f.engine);
});

test('WASM fallback refreshes a detached view before dispatch', async () => {
  const f = fixture();
  let observed = false;
  f.window.EngineBodyPhysics.runWasmBodyStep = ({ physicsWasm }) => {
    observed = true;
    assert.equal(physicsWasm.bufferView.buffer, f.ns.memory.buffer);
    assert.equal(physicsWasm.bufferView.byteOffset, 64);
    assert.equal(physicsWasm.bufferView.length, 24);
    return { playerHit: 0, impact: 0 };
  };
  assert.equal(await f.engine.bootWasm(), true);
  f.ns.memory.grow(1);
  f.ns.state.ptr = 64;
  f.ns.state.len = 24;
  f.engine.setBackendMode('wasm');
  const playerCtrl = {
    applyLocomotion: () => ({}), snapToGround() {}, isOnBodySurface: () => false,
    pushOffDecorativeSpheres() {}, finalizeGroundContact() {},
  };
  const result = f.engine.stepPlayer({
    playerCtrl, player: {}, playerUp: { x: 0, y: 1, z: 0 },
    resolveSphereBoxCollisions: () => false,
  });
  assert.equal(observed, true);
  assert.equal(result.backendUsed, 'wasm');
  f.engine.dispose();
});

test('real body step rebinds after memory.grow and reads relocated solver output', async () => {
  const f = fixture();
  f.window.EngineWorld = { surfaceContactGap: () => 1 };
  vm.runInContext(source('engine/body-physics.js'), f.context);
  const up = { x: 0, y: 1, z: 0 };
  const player = {
    pos: { x: 1, y: 2, z: 3 }, vel: { x: 0, y: 0, z: 0 },
    radius: 1, mass: 1, restitution: 0, friction: 0,
  };
  let stepCalls = 0;
  f.ns.mod.physics_step_planet_local = () => {
    stepCalls++;
    assert.equal(f.engine.wasm.bufferView[0], 1, 'input must reach the live memory');
    f.ns.memory.grow(1);
    f.ns.state.ptr = 256;
    f.ns.state.len = 24;
    const output = new Float32Array(f.ns.memory.buffer, 256, 24);
    output.set([11, 12, 13, 4, 5, 6, 1, 1, 0, 0, 7, 1, 21, 22, 23]);
  };
  assert.equal(await f.engine.bootWasm(), true);
  const old = f.engine.wasm.bufferView;
  const result = f.window.EngineBodyPhysics.runWasmBodyStep({
    physicsWasm: f.engine.wasm, spheres: [player], playerIndex: 0, player,
    sphereFloats: 10, dt: 1 / 60, g: 0,
    bodyCenter: { x: 0, y: 0, z: 0 }, bodyRadius: 1,
    floorBounceGlobal: 0, objBounceGlobal: 0, damping: 0,
    locoDelta: { deltaVx: 0, deltaVy: 0, deltaVz: 0 },
    surfaceFrameAnchor: { origin: { x: 0, y: 0, z: 0 }, up },
    getBodyUp: () => up, getFeetOffset: () => 0,
    dot3: (a, b) => a.x * b.x + a.y * b.y + a.z * b.z,
    queueCollisionAudio() {},
  });
  assert.equal(stepCalls, 1);
  assert.equal(old.byteLength, 0);
  assert.deepEqual(player.pos, { x: 11, y: 12, z: 13 });
  assert.deepEqual(player.vel, { x: 4, y: 5, z: 6 });
  assert.equal(result.impact, 7);
  assert.equal(result.playerHit, 1);
  assert.deepEqual([result.cx, result.cy, result.cz], [21, 22, 23]);
  assert.equal(f.engine.wasm.bufferView.byteOffset, 256);
  f.engine.dispose();
});

function meshFixture(MeshClass, isClosed = () => false) {
  const context = vm.createContext({ window: {}, Float32Array, Uint32Array });
  vm.runInContext(source('engine/physics/orbital-mesh.js'), context);
  return context.window.EngineOrbitalMeshCore.createMeshFactory(MeshClass, isClosed);
}
const ring = { center: { x: 1e12 + 4, y: 1e12 + 5, z: 1e12 + 6 }, majorRadius: 1000, tubeRadius: 125 };
const anchor = { x: 1e12, y: 1e12, z: 1e12 };
const range = { i0: -2, i1: 3 };

test('mesh factory forwards local doubles, owns both arrays and frees exactly once', () => {
  let ctorArgs, frees = 0;
  const positions = new Float32Array([1, 2, 3]);
  const indices = new Uint32Array([0, 0, 0]);
  const factory = meshFixture(class {
    constructor(...args) { ctorArgs = args; }
    // wasm-bindgen Vec accessors return owned copies, not borrowed linear-memory views.
    positions() { return positions.slice(); }
    indices() { return indices.slice(); }
    free() { frees++; positions.fill(99); indices.fill(99); }
  });
  const mesh = factory(ring, range, anchor);
  assert.deepEqual(ctorArgs, [1000, 125, 4, 5, 6, -2, 3]);
  assert.deepEqual(Array.from(mesh.positions), [1, 2, 3]);
  assert.deepEqual(Array.from(mesh.indices), [0, 0, 0]);
  assert.equal(frees, 1);
});

for (const accessor of ['positions', 'indices']) {
  test(`mesh is freed if ${accessor} accessor throws`, () => {
    let frees = 0;
    const failure = new Error(`${accessor} failed`);
    const factory = meshFixture(class {
      positions() { if (accessor === 'positions') throw failure; return new Float32Array(3); }
      indices() { if (accessor === 'indices') throw failure; return new Uint32Array(3); }
      free() { frees++; }
    });
    assert.throws(() => factory(ring, range, anchor), error => error === failure);
    assert.equal(frees, 1);
  });
}

test('mesh rejects invalid i32 endpoints before constructor coercion and rejects a closed owner', () => {
  let allocations = 0;
  const factory = meshFixture(class { constructor() { allocations++; } });
  for (const value of [2 ** 31, -(2 ** 31) - 1, 0.5, NaN, Infinity, '2', 2n]) {
    for (const endpoint of ['i0', 'i1']) {
      assert.throws(() => factory(ring, { ...range, [endpoint]: value }, anchor), undefined, `${endpoint}=${String(value)}`);
    }
  }
  assert.equal(allocations, 0);
  const closed = meshFixture(class { constructor() { allocations++; } }, () => true);
  assert.throws(() => closed(ring, range, anchor), /dispos|closed/i);
  assert.equal(allocations, 0);
});
