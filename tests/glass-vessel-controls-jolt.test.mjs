import test from 'node:test';
import assert from 'node:assert/strict';
import { applyGlassVesselControl } from '../engine/physics/glass-vessel-controls.mjs';

test('grab controls convert bottom-origin velocity to COM and do not force released bodies', () => {
  const calls = [], freed = [];
  const Jolt = { Vec3: class { constructor(...values) { this.values = values; } }, destroy: v => freed.push(v) };
  const adapter = { Jolt, isStepping: () => false,
    vesselBody: { body: { IsDynamic: () => true, GetID: () => 42 },
      getSnapshot: () => ({ position: { x: 2, y: 3, z: 4 }, centerOfMass: { x: 2, y: 3.05, z: 4 } }) },
    bodyInterface: { SetLinearVelocity: (id, v) => calls.push(['v', id, v.values]),
      SetAngularVelocity: (id, v) => calls.push(['w', id, v.values]), ActivateBody: id => calls.push(['wake', id]) } };
  assert.equal(applyGlassVesselControl(adapter, { active: false }), false);
  assert.deepEqual(calls, []);
  assert.equal(applyGlassVesselControl(adapter, { active: true,
    linearVelocity: { x: 0, y: .2, z: 0 }, angularVelocity: { x: 1, y: 0, z: 0 } }), true);
  assert.deepEqual(calls[0].slice(0, 2), ['v', 42]);
  assert.ok(Math.abs(calls[0][2][2] - .05) < 1e-12);
  assert.equal(calls[0][2][1], .2);
  assert.deepEqual(calls[1], ['w', 42, [1, 0, 0]]);
  assert.equal(freed.length, 2);
  const n = calls.length;
  assert.throws(() => applyGlassVesselControl({ ...adapter, isStepping: () => undefined }, { active: false }), /phase/);
  assert.throws(() => applyGlassVesselControl(adapter, { active: true,
    linearVelocity: { x: 2, y: 0, z: 0 }, angularVelocity: { x: 0, y: 0, z: 0 } }), /bounds/);
  assert.equal(calls.length, n);
  assert.throws(() => applyGlassVesselControl(adapter, { active: true,
    linearVelocity: { x: NaN, y: 0, z: 0 }, angularVelocity: { x: 0, y: 0, z: 0 } }), /finite/);
  const broken = { ...adapter, vesselBody: { ...adapter.vesselBody }, bodyInterface: {
    ...adapter.bodyInterface, SetAngularVelocity: () => { throw Error('setter failed'); } } };
  assert.throws(() => applyGlassVesselControl(broken, { active: true,
    linearVelocity: { x: 0, y: 0, z: 0 }, angularVelocity: { x: 0, y: 0, z: 0 } }), /setter failed/);
  const afterFailure = calls.length;
  assert.throws(() => applyGlassVesselControl(broken, { active: false }), /partial Jolt fault/);
  assert.throws(() => applyGlassVesselControl(broken, safeRetryIntent()), /partial Jolt fault/);
  assert.equal(calls.length, afterFailure, 'faulted body receives no further mutations');
  assert.equal(freed.length, 4);
  const safeIntent = { active: true, linearVelocity: { x: 0, y: 0, z: 0 },
    angularVelocity: { x: 0, y: 1, z: 0 } };
  assert.throws(() => applyGlassVesselControl({ ...adapter, vesselBody: {
    ...adapter.vesselBody, body: { ...adapter.vesselBody.body, IsDynamic: () => false } } }, safeIntent), /dynamic/);
  assert.throws(() => applyGlassVesselControl({ ...adapter, vesselBody: {
    ...adapter.vesselBody, getSnapshot: () => { throw Error('disposed'); } } }, safeIntent), /disposed/);
  assert.throws(() => applyGlassVesselControl({ ...adapter, vesselBody: {
    ...adapter.vesselBody, getSnapshot: () => ({ position: { x: 0, y: 0, z: 0 },
      centerOfMass: { x: 1e308, y: 0, z: 0 } }) } }, safeIntent), /overflow/);
  let constructed = 0;
  const allocationFail = { ...adapter, Jolt: { ...Jolt, Vec3: class {
    constructor() { if (++constructed === 2) throw Error('allocation failed'); }
  } } };
  const beforeAlloc = calls.length;
  assert.throws(() => applyGlassVesselControl(allocationFail, safeIntent), /allocation/);
  assert.equal(calls.length, beforeAlloc);
  assert.equal(freed.length, 5, 'first vector freed after second allocation fails');
});

function safeRetryIntent() {
  return { active: true, linearVelocity: { x: 0, y: 0, z: 0 }, angularVelocity: { x: 0, y: 0, z: 0 } };
}

function supportedAdapter({ mutationFault = false, destructorFault = false, allocationFault = false } = {}) {
  const freed = [], calls = [];
  let allocations = 0;
  const Jolt = { EActivation_Activate: 1, getPointer: () => 123,
    Vec3: class {
      constructor(...values) {
        this.ordinal = ++allocations; this.values = values;
        if (allocationFault && this.ordinal === 3) throw Error('support allocation failed');
      }
    },
    destroy(value) {
      freed.push(value.ordinal);
      if (destructorFault && value.ordinal === 3) throw Error('support destructor failed');
    } };
  return { freed, calls, adapter: { Jolt, gravity: { x: 0, y: -4, z: 0 }, isStepping: () => false,
    vesselBody: { body: { IsDynamic: () => true, GetID: () => 42,
      GetMotionProperties: () => ({ GetInverseMass: () => .5, GetGravityFactor: () => .25 }) },
      getSnapshot: () => ({ position: { x: 0, y: 0, z: 0 }, centerOfMass: { x: 0, y: .05, z: 0 } }) },
    bodyInterface: { SetLinearVelocity: () => calls.push('linear'), SetAngularVelocity: () => calls.push('angular'),
      ActivateBody: () => calls.push('activate'), AddForce(_id, force) {
        calls.push(['support', force.values]);
        if (mutationFault) throw Error('AddForce failed');
      } } } };
}

test('support force uses actual mass and gravity factor, and release allocates no force', () => {
  const { adapter, freed, calls } = supportedAdapter();
  assert.equal(applyGlassVesselControl(adapter, { active: false }), false);
  assert.deepEqual(freed, []); assert.deepEqual(calls, []);
  applyGlassVesselControl(adapter, safeRetryIntent());
  assert.deepEqual(calls.at(-1), ['support', [-0, 2, -0]]);
  assert.deepEqual(freed, [3, 2, 1]);
});

test('support destructor fault still frees both velocity vectors and retains original mutation cause', () => {
  const { adapter, freed } = supportedAdapter({ mutationFault: true, destructorFault: true });
  assert.throws(() => applyGlassVesselControl(adapter, safeRetryIntent()), error => {
    assert.ok(error instanceof AggregateError);
    assert.equal(error.cause.message, 'AddForce failed');
    assert.equal(error.errors[1].message, 'support destructor failed');
    return true;
  });
  assert.deepEqual(freed, [3, 2, 1]);
  assert.throws(() => applyGlassVesselControl(adapter, safeRetryIntent()), /partial Jolt fault/);
});

test('third-vector allocation failure occurs before mutation and retires both earlier vectors', () => {
  const { adapter, freed, calls } = supportedAdapter({ allocationFault: true });
  assert.throws(() => applyGlassVesselControl(adapter, safeRetryIntent()), /support allocation/);
  assert.deepEqual(calls, []); assert.deepEqual(freed, [2, 1]);
});
