import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

function setup() {
  const scope = { window: {} };
  vm.runInNewContext(readFileSync(new URL('../engine/terrain/relief-world-frame.js', import.meta.url), 'utf8'), scope);
  vm.runInNewContext(readFileSync(new URL('../rhi/webgpu-uniforms.js', import.meta.url), 'utf8'), scope);
  let state = Object.freeze({ revision: 1, usable: true, enabled: true, version: 3 });
  const api = scope.window.EngineReliefWorldFrame, owner = api.createOwner({ getSourceState: () => state });
  const R = 6371000, H = 2.123456789;
  const cpu = { camera: { x: 0, y: 0, z: 0 }, bodyCenter: { x: 0, y: -R - H, z: 0 },
    radius: R, cameraHeight: H, renderOrigin: { x: 1e12 + .123, y: 0, z: 0 } };
  const packed = { ...cpu, camera: { ...cpu.camera }, bodyCenter: { x: 0, y: Math.fround(-R - H), z: 0 },
    cameraHeight: Math.fround(H), renderOrigin: { x: Math.fround(cpu.renderOrigin.x), y: 0, z: 0 } };
  return { api, owner, cpu, packed, uniforms: scope.window.EngineWebGPUUniforms,
    changeSource: () => { state = Object.freeze({ ...state, revision: state.revision + 1 }); } };
}

test('actual packed geometry and host quantization are snapshotted, never treated as a query certificate', () => {
  const { owner, cpu, packed } = setup(); owner.beginFrame();
  const expected = cpu.cameraHeight;
  const ticket = owner.prepare({ slot: 0, cpu, packed });
  cpu.cameraHeight = 100; packed.bodyCenter.y = 1;
  assert.equal(owner.publish(ticket), true);
  assert.equal(owner.get(0), null, 'unsubmitted upload is not submitted frame evidence');
  const row = owner.get(0, { submitted: false });
  assert.equal(row.cpu.cameraHeight, expected);
  assert.ok(row.hostQuantization.bodyCenterM > .1);
  assert.ok(row.hostQuantization.renderOriginM > 1000);
  assert.equal(row.queryRadialErrorM, null);
  assert.equal(row.queryLatitudeErrorDeg, null);
  assert.equal(row.rootAdmitted, false);
  assert.ok(Object.isFrozen(row) && Object.isFrozen(row.cpu.camera));
  owner.submit(); assert.equal(owner.get(0), row);
});

test('frame/source/slot ownership rejects stale, forged and overwritten observations', () => {
  const { owner, cpu, packed, changeSource } = setup(); owner.beginFrame();
  const first = owner.prepare({ slot: 0, viewOrdinal: 0, cpu, packed }); owner.publish(first);
  const left = owner.get(0, { submitted: false });
  const second = owner.prepare({ slot: 1, viewOrdinal: 1, cpu, packed }); owner.publish(second);
  assert.equal(owner.get(1, { submitted: false }).viewOrdinal, 1);
  const overwrite = owner.prepare({ slot: 0, viewOrdinal: 3, cpu, packed });
  assert.equal(owner.publish(first), false); owner.publish(overwrite);
  assert.equal(owner.isCurrent(left, { submitted: false }), false);
  assert.equal(owner.isCurrent({ ...owner.get(0, { submitted: false }) }, { submitted: false }), false);
  changeSource(); assert.equal(owner.get(0, { submitted: false }), null);
  owner.beginFrame(); assert.equal(owner.publish(second), false);
  owner.close('device-lost'); owner.beginFrame();
  assert.equal(owner.prepare({ slot: 0, cpu, packed }), null);
});

test('upload hook publishes only after success and snapshots the final aerial uniform rewrite', () => {
  const { owner, cpu, packed, uniforms } = setup(); owner.beginFrame();
  const data = new Float32Array(124);
  const xyz = (at, v) => data.set([v.x, v.y, v.z], at);
  xyz(4, packed.camera); xyz(56, packed.bodyCenter); xyz(60, packed.renderOrigin);
  data[59] = packed.cameraHeight; data[89] = packed.radius;
  let fail = false;
  const options = { device: { queue: { writeBuffer() { if (fail) throw Error('write'); } } }, buffer: {}, uniformData: data,
    frame: { gravityBodyRadius: cpu.radius }, view: { camPos: cpu.camera, bodyCenter: cpu.bodyCenter,
      renderOrigin: cpu.renderOrigin, cameraHeight: cpu.cameraHeight }, reliefWorldFrame: owner, viewSlot: 0, viewOrdinal: 0 };
  uniforms.uploadWebGPUUniforms(options);
  const before = owner.get(0, { submitted: false }); assert.ok(before);
  data[23] = 1; uniforms.uploadWebGPUUniforms(options);
  const after = owner.get(0, { submitted: false }); assert.ok(after && after !== before);
  assert.equal(after.viewOrdinal, 0);
  assert.equal(owner.isCurrent(before, { submitted: false }), false);
  fail = true; assert.throws(() => uniforms.uploadWebGPUUniforms(options), /write/);
  assert.equal(owner.get(0, { submitted: false }), null);
  owner.submit(); fail = false; uniforms.uploadWebGPUUniforms(options);
  assert.equal(owner.get(0), null, 'out-of-frame writes cannot preserve old submitted evidence');
});

test('per-eye radial correction survives roll and large-world cancellation', () => {
  const { api, owner, cpu, packed } = setup();
  const offset = { x: .02, y: .03, z: .01 };
  const body = { x: 0, y: 6371002, z: 0 };
  const height = api.offsetRadialHeight(2, body, offset);
  assert.ok(Math.abs(height - (Math.hypot(offset.x, body.y + offset.y, offset.z) - 6371000)) < 1e-8);
  assert.ok(Math.abs(api.offsetRadialHeight(2, { x: 0, y: 1e16, z: 0 }, { x: 0, y: .03, z: 0 }) - 2.03) < 1e-14);
  const original = cpu.cameraHeight;
  cpu.camera = { ...offset }; packed.camera = Object.fromEntries(Object.entries(offset).map(([k, v]) => [k, Math.fround(v)]));
  owner.beginFrame(); assert.equal(owner.prepare({ slot: 0, cpu, packed }), null, 'central height is inconsistent for the shifted eye');
  cpu.cameraHeight = api.offsetRadialHeight(original, { x: 0, y: -cpu.bodyCenter.y, z: 0 }, offset);
  packed.cameraHeight = Math.fround(cpu.cameraHeight);
  const ticket = owner.prepare({ slot: 0, cpu, packed }); assert.ok(ticket); owner.publish(ticket);
  assert.ok(owner.get(0, { submitted: false }));
});
