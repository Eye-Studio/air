import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createRocketContactWorld } from '../engine/physics/rocket-contact-world.mjs';

const require = createRequire(import.meta.url);
// A missing dependency must fail this acceptance suite, never produce green skips.
const joltPackagePath = require.resolve('jolt-physics/package.json');
const HAS_JOLT = true;

async function loadJolt() {
  const init = (await import('jolt-physics')).default;
  return init();
}

/** Axis-aligned box corners in local body space. */
function boxCloud(hx, hy, hz, ox = 0, oy = 0, oz = 0) {
  const pts = [];
  for (const x of [-hx, hx]) {
    for (const y of [-hy, hy]) {
      for (const z of [-hz, hz]) pts.push([ox + x, oy + y, oz + z]);
    }
  }
  return pts;
}

function quatFromAxisAngle(ax, ay, az, angle) {
  const n = Math.hypot(ax, ay, az);
  const s = Math.sin(angle * 0.5) / n;
  return [ax * s, ay * s, az * s, Math.cos(angle * 0.5)];
}

function rotatePoint(q, p) {
  const [x, y, z, w] = q;
  const [px, py, pz] = p;
  const ix = w * px + y * pz - z * py;
  const iy = w * py + z * px - x * pz;
  const iz = w * pz + x * py - y * px;
  const iw = -x * px - y * py - z * pz;
  return [
    ix * w + iw * -x + iy * -z - iz * -y,
    iy * w + iw * -y + iz * -x - ix * -z,
    iz * w + iw * -z + ix * -y - iy * -x,
  ];
}

function lowestY(parts, position, rotation) {
  let min = Infinity;
  for (const cloud of parts) {
    for (const pt of cloud) {
      const w = rotatePoint(rotation, pt);
      min = Math.min(min, position[1] + w[1]);
    }
  }
  return min;
}

test('invalid authoring rejects before mutation; no mass/stage defaults', () => {
  const fakeJolt = { JoltSettings: class {} };
  const box = boxCloud(1, 1, 1);
  const base = {
    Jolt: fakeJolt,
    parts: [box],
    massKg: 1000,
    initialPosition: [0, 2, 0],
    initialRotation: [0, 0, 0, 1],
  };
  assert.throws(() => createRocketContactWorld({ ...base, Jolt: null }), /Jolt/);
  assert.throws(() => createRocketContactWorld({ ...base, massKg: undefined }), /massKg/);
  assert.throws(() => createRocketContactWorld({ ...base, massKg: 0 }), /massKg/);
  assert.throws(() => createRocketContactWorld({ ...base, massKg: -1 }), /massKg/);
  assert.throws(() => createRocketContactWorld({ ...base, parts: [] }), /parts/);
  assert.throws(() => createRocketContactWorld({ ...base, parts: Array(65).fill(box) }), /parts/);
  assert.throws(() => createRocketContactWorld({ ...base, parts: [Array(8193).fill([0, 0, 0])] }), /points/);
  assert.throws(() => createRocketContactWorld({ ...base, parts: Array(9).fill(Array(2048).fill([0, 0, 0])) }), /budget/);
  assert.throws(() => createRocketContactWorld({ ...base, parts: [[[0, 0, 0]]] }), /parts/);
  assert.throws(
    () => createRocketContactWorld({ ...base, initialPosition: [5000, 0, 0] }),
    /4096/,
  );
  assert.throws(
    () => createRocketContactWorld({ ...base, initialRotation: [0, 0, 0, 0] }),
    /normalized/,
  );
  assert.throws(
    () => createRocketContactWorld({ ...base, initialRotation: [0, 0, 0, 2] }),
    /normalized/,
  );
  assert.throws(
    () => createRocketContactWorld({ ...base, parts: [[[0, 0, 0], [1, 0, 0], [0, 1, 0], [9000, 0, 0]]] }),
    /4096/,
  );
});

test('actual WASM: stationary convex-box floor contact', { skip: !HAS_JOLT }, async () => {
  const Jolt = await loadJolt();
  const half = 1;
  const parts = [boxCloud(half, half, half)];
  const floorY = 0;
  const world = createRocketContactWorld({
    Jolt,
    parts,
    massKg: 2500,
    initialPosition: [0, floorY + half, 0],
    initialRotation: [0, 0, 0, 1],
    floorY,
  });
  try {
    let y = floorY + half;
    let vy = 0;
    for (let i = 0; i < 600; i++) {
      // The external flight solver supplies gravity; Jolt must supply support only.
      vy -= 9.81 / 120;
      const out = world.step({
        dt: 1 / 120,
        position: [0, y, 0],
        rotation: [0, 0, 0, 1],
        velocity: [0, vy, 0],
        angularVelocity: [0, 0, 0],
      });
      y = out.position[1];
      vy = out.velocity[1];
      const clearance = lowestY(parts, out.position, out.rotation) - floorY;
      assert.ok(clearance >= -2e-3, `penetration ${-clearance}m at step ${i}`);
    }
    const rest = world.step({
      dt: 1 / 60,
      position: [0, y, 0],
      rotation: [0, 0, 0, 1],
      velocity: [0, 0, 0],
      angularVelocity: [0, 0, 0],
    });
    const clearance = lowestY(parts, rest.position, rest.rotation) - floorY;
    assert.ok(clearance >= -2e-3, `rest penetration ${-clearance}m`);
    assert.ok(clearance <= 5e-2, `rest floating ${clearance}m`);
    assert.ok(Math.abs(rest.velocity[1]) < 0.5, `rest vy=${rest.velocity[1]}`);
  } finally {
    world.dispose();
  }
});

test('actual WASM: free flight predicts initial + v*dt (zero gravity)', { skip: !HAS_JOLT }, async () => {
  const Jolt = await loadJolt();
  const parts = [boxCloud(0.5, 0.5, 0.5)];
  const world = createRocketContactWorld({
    Jolt,
    parts,
    massKg: 100,
    initialPosition: [0, 40, 0],
    initialRotation: [0, 0, 0, 1],
    floorY: 0,
  });
  try {
    const dt = 1 / 60;
    const p0 = [3, 40, -2];
    const v0 = [8000, -4, 5];
    const out = world.step({
      dt,
      position: p0,
      rotation: [0, 0, 0, 1],
      velocity: v0,
      angularVelocity: [0, 0, 0],
    });
    for (let i = 0; i < 3; i++) {
      const expected = p0[i] + v0[i] * dt;
      assert.ok(
        Math.abs(out.position[i] - expected) < 1e-4,
        `axis ${i}: got ${out.position[i]} expected ${expected}`,
      );
      assert.ok(Math.abs(out.velocity[i] - v0[i]) < 1e-4, `vel ${i}`);
    }
  } finally {
    world.dispose();
  }
});

test('actual WASM: tipped long body does not penetrate floor', { skip: !HAS_JOLT }, async () => {
  const Jolt = await loadJolt();
  // ~50m-scale length element: thin long box, tipped nearly horizontal.
  const parts = [boxCloud(0.5, 25, 0.5)];
  const floorY = 0;
  const tilt = quatFromAxisAngle(0, 0, 1, Math.PI / 2);
  // After 90° about Z, local ±Y becomes ±X; local ±X becomes ∓Y. Half-extent along world Y ≈ 0.5.
  const supportHalf = 0.5;
  const world = createRocketContactWorld({
    Jolt,
    parts,
    massKg: 80000,
    initialPosition: [0, floorY + supportHalf + 0.05, 0],
    initialRotation: tilt,
    floorY,
  });
  try {
    let position = [0, floorY + supportHalf + 0.05, 0];
    let velocity = [0, -1, 0];
    let worst = Infinity;
    for (let i = 0; i < 120; i++) {
      const out = world.step({
        dt: 1 / 60,
        position,
        rotation: tilt,
        velocity,
        angularVelocity: [0, 0, 0],
      });
      position = [...out.position];
      velocity = [...out.velocity];
      const clearance = lowestY(parts, out.position, tilt) - floorY;
      worst = Math.min(worst, clearance);
      assert.ok(clearance >= -3e-3, `tipped penetration ${-clearance}m at ${i}`);
    }
    assert.ok(worst < 0.2, `expected contact approach, worst clearance ${worst}`);
  } finally {
    world.dispose();
  }
});

test('actual WASM: invalid step rolls back without poison; disposal lifecycle', { skip: !HAS_JOLT }, async () => {
  const Jolt = await loadJolt();
  const parts = [boxCloud(1, 1, 1)];
  const world = createRocketContactWorld({
    Jolt,
    parts,
    massKg: 500,
    initialPosition: [0, 5, 0],
    initialRotation: [0, 0, 0, 1],
  });
  try {
    const good = {
      dt: 1 / 60,
      position: [1, 5, 0],
      rotation: [0, 0, 0, 1],
      velocity: [0, 0, 0],
      angularVelocity: [0, 0, 0],
    };
    const before = world.step(good);
    assert.throws(() => world.step({ ...good, dt: 1 }), /dt/);
    assert.throws(() => world.step({ ...good, dt: -0.01 }), /dt/);
    assert.throws(() => world.step({ ...good, position: [9000, 0, 0] }), /4096/);
    assert.throws(() => world.step({ ...good, rotation: [1, 0, 0, 0.5] }), /normalized/);
    assert.throws(() => world.step({ ...good, velocity: [NaN, 0, 0] }), /velocity/);
    // Still alive after rejected commands (validate-before-mutation).
    const after = world.step({
      ...good,
      position: [before.position[0], before.position[1], before.position[2]],
    });
    assert.ok(Number.isFinite(after.position[1]));
  } finally {
    world.dispose();
  }
  assert.throws(() => world.step({
    dt: 1 / 60,
    position: [0, 5, 0],
    rotation: [0, 0, 0, 1],
    velocity: [0, 0, 0],
    angularVelocity: [0, 0, 0],
  }), /disposed/);
  world.dispose(); // idempotent
});

test('jolt-physics package gate recorded', () => {
  const pkg = require(joltPackagePath);
  assert.equal(pkg.version, '1.1.0');
});

test('actual WASM: offset shape uses origin velocity, not COM velocity', async()=>{
  const Jolt=await loadJolt();
  const world=createRocketContactWorld({Jolt,parts:[boxCloud(.5,.5,.5,0,2,0)],
    massKg:100,initialPosition:[0,40,0],initialRotation:[0,0,0,1]});
  try{
    const command={dt:0,position:[0,40,0],rotation:[0,0,0,1],velocity:[0,0,0],angularVelocity:[0,0,1]};
    const initial=world.step(command);
    assert.ok(initial.velocity.every(v=>Math.abs(v)<1e-6));
    const dt=1/120,out=world.step({...command,dt});
    const center=rotatePoint(out.rotation,[0,2,0]);
    // COM starts at (0,42,0) and moves at (-2,0,0); no external forces.
    const com=[-2*dt,42,0];
    for(let i=0;i<3;i++)assert.ok(Math.abs(out.position[i]+center[i]-com[i])<1e-4);
    assert.ok(Math.abs(out.velocity[0]-(-2+center[1]))<1e-4);
    assert.ok(Math.abs(out.velocity[1]+center[0])<1e-4);
  }finally{world.dispose();}
});

test('actual WASM: floor allocation failure releases owned shape reference once',async()=>{
  const Jolt=await loadJolt();let releases=0;
  const injected=Object.create(Jolt);
  injected.BoxShape=function(...args){
    const shape=new Jolt.BoxShape(...args),release=shape.Release;
    shape.Release=function(){releases++;return release.call(this);};
    return shape;
  };
  injected.JoltInterface=function(...args){
    const world=new Jolt.JoltInterface(...args),bi=world.GetPhysicsSystem().GetBodyInterface();
    const create=bi.CreateBody;let count=0;
    bi.CreateBody=function(...values){
      if(++count===2){bi.CreateBody=create;return null;}
      return create.apply(this,values);
    };
    return world;
  };
  const config={parts:[boxCloud(1,1,1)],massKg:100,initialPosition:[0,2,0],initialRotation:[0,0,0,1]};
  for(let i=0;i<8;i++)assert.throws(()=>createRocketContactWorld({...config,Jolt:injected}),/floor allocation failed/);
  assert.equal(releases,8);
  const healthy=createRocketContactWorld({...config,Jolt});
  healthy.dispose();
});

test('pad resolve: null unknown/off-volume differs from solved separation false and contact true', async () => {
  const { createRocketPadContacts } = await import('../engine/physics/rocket-pad-contacts.mjs');
  const Jolt = await loadJolt();
  const parts = [boxCloud(1, 1, 1)];
  const pad = createRocketPadContacts({
    Jolt, parts, massKg: 1000, origin: [0, 0, 0], right: [1, 0, 0], up: [0, 1, 0],
  });
  const attitude = {
    right: { x: 1, y: 0, z: 0 },
    forward: { x: 0, y: 1, z: 0 },
    up: { x: 0, y: 0, z: -1 },
  };
  const dt = 1 / 120;
  try {
    const high = pad.resolve({
      id: 'vehicle', dt,
      before: [1, 0, 50, 0, 0, 0, 0, 0, 1, 0, 1000],
      predicted: [1, 0, 50, 0, 0, 0, 0, 0, 1, 0, 1000],
      attitude,
    });
    assert.equal(high, null, 'off-volume must be null unknown');

    // reach≈√3 for unit box; stay ≤reach+0.1 so Jolt runs, but clear of the floor.
    const hover = pad.resolve({
      id: 'vehicle', dt,
      before: [1, 0, 1.6, 0, 0, 0, 0, 0, 1, 0, 1000],
      predicted: [1, 0, 1.6, 0, 0, 0, 0, 0, 1, 0, 1000],
      attitude,
    });
    assert.deepEqual(hover, { touching: false }, 'in-volume separation is false, not null');

    const rest = pad.resolve({
      id: 'vehicle', dt,
      before: [1, 0, 1, 0, 0, -1, 0, 0, 1, 0, 1000],
      predicted: [1, 0, 1 - dt, 0, 0, -1, 0, 0, 1, 0, 1000],
      attitude,
    });
    assert.equal(rest.touching, true);
    assert.equal(rest.displacement.length, 3);
    assert.equal(rest.deltaVelocity.length, 3);
    assert.ok(rest.displacement.every(Number.isFinite));
    assert.ok(rest.deltaVelocity.every(Number.isFinite));
  } finally {
    pad.dispose();
  }
});
