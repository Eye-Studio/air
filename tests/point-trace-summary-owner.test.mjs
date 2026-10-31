import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { decodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { createPointHeightField } from '../engine/terrain/point-height-field.mjs';
import { createPointRelief, composePointReliefCamera } from '../engine/terrain/point-relief.mjs';
import { appendPointTraceSummaries } from '../engine/terrain/point-trace-packet.mjs';
import { buildPointTraceSummary } from '../engine/terrain/point-trace-summary.mjs';

const BUDGET = 128 * 1024 * 1024;
const RAW_CAPACITY = (16 + 2160 * 1080 + 2 * 602 * 602 + 7 + 2 * (40 + 1025 * 1025)) * 4;
const SUMMARY_CAPACITY = RAW_CAPACITY + 2 * ((1025 - 3) ** 2 * 6 + 3) * 4;
const source = readFileSync(new URL('../rhi/webgpu-scene-buffers.js', import.meta.url), 'utf8');
const parentPacket = decodeGlobalRelief(readFileSync(new URL(
  '../assets/world/terrain/global/relief-10min.airdem', import.meta.url))).gpuPacket(6371000);

function point(origin, size = 5) {
  const bytes = new Uint8Array(size * size * 4), view = new DataView(bytes.buffer);
  for (let i = 0; i < size * size; i++) view.setFloat32(i * 4, 100 + i, true);
  const field = createPointHeightField(bytes, { width: size, height: size, origin,
    step: [1 / 2400, -1 / 3600], grid: 'PixelIsPoint', dataType: 'float32-le',
    horizontalCrs: 4326, verticalCrs: 3855, units: 'metres' }, { blendCells: 1 });
  const parent = { coverage: 'global', verticalCrs: 3855, sampleHeight: () => 100,
    gpuPacket: () => parentPacket.slice() };
  return createPointRelief(parent, field, { radius: 6371000 });
}

function fixture(version, size = 5) {
  const actor = point([37.5, 55.8], size);
  const relief = version === 4
    ? composePointReliefCamera(actor, point([9.5, 46.5], size), { radius: 6371000 }) : actor;
  const packet = relief.gpuPacket(6371000);
  const descriptors = [packet[15]];
  if (version === 4) descriptors.push(packet[packet[15] + 37]);
  const frame = relief.pointFrames({ bodyCenter: [0, 0, 0], renderOrigin: [1000, 2000, 3000] });
  return { packet, descriptors, frame };
}

function setup({ enabled = true, helper = true,
  limits = { maxStorageBufferBindingSize: BUDGET, maxBufferSize: BUDGET }, globalRelief = true } = {}) {
  const allocations = [], writes = [];
  let failWrite = false;
  const scope = { window: {
    EngineTerrainGpuPacket: { CAPACITY_BYTES: 64, pack() {},
      packDisabled: () => new Float32Array(16), createUploadState: () => ({}) },
    EngineWaterGpuPacket: { CAPACITY_BYTES: 128, pack() {}, packDisabled: () => new Float32Array(32) },
    ...(helper ? { EnginePointTracePacket: { appendPointTraceSummaries } } : {}),
  }, Float32Array, Uint32Array, GPUBufferUsage: { STORAGE: 1, COPY_DST: 2 } };
  vm.runInNewContext(source, scope);
  const device = { limits, createBuffer(options) {
    assert.ok(options.size <= BUDGET, 'each mocked reservation respects the device budget');
    const buffer = { ...options, destroyed: 0, destroy() { this.destroyed++; } };
    allocations.push(buffer);
    return buffer;
  }, queue: { writeBuffer(buffer, offset, data) {
    if (failWrite) throw Error('injected staging write failure');
    assert.ok(offset + data.byteLength <= buffer.size);
    // Retain the source as well as the queue-time snapshot to detect borrowed caller data.
    writes.push({ buffer, offset, source: data, data: data.slice() });
  } } };
  const options = { maxSpheres: 1, globalRelief };
  if (enabled !== 'default') options.pointTraceSummary = enabled;
  const create = () => scope.window.EngineWebGPUSceneBuffers.createWebGPUSceneBuffers(device, options);
  return { create, allocations, writes, failWrites(value = true) { failWrite = value; } };
}

function sameBytes(actual, expected, message) {
  assert.equal(Buffer.from(actual.buffer, actual.byteOffset, actual.byteLength).equals(
    Buffer.from(expected.buffer, expected.byteOffset, expected.byteLength)), true, message);
}

for (const version of [3, 4]) {
  for (const staged of [false, true]) {
    test(`enabled v${version} ${staged ? 'prepare' : 'upload'} publishes owned nodes and tables in one write`, () => {
      const { packet, descriptors } = fixture(version);
      const raw = packet.slice(), expected = appendPointTraceSummaries(raw);
      const { create, writes } = setup(), owner = create();
      assert.equal(owner.globalReliefBuffer.size, SUMMARY_CAPACITY);
      const before = writes.length;
      const transaction = staged ? owner.prepareGlobalRelief(packet) : null;
      if (!staged) owner.uploadGlobalRelief(packet);
      assert.equal(writes.length, before + 1);
      const write = writes.at(-1);
      assert.equal(write.buffer, transaction?.buffer ?? owner.globalReliefBuffer);
      assert.equal(write.offset, 0);
      sameBytes(write.data, expected);
      sameBytes(packet, raw, 'derivation does not modify the caller packet');
      for (const d of descriptors) {
        const offset = write.data[d + 34];
        assert.ok(offset >= raw.length);
        assert.equal(offset % 4, 0);
        assert.equal(write.data[d + 35], 6);
        const table = buildPointTraceSummary(raw.slice(raw[d + 2], raw[d + 2] + 25), 5, 5);
        sameBytes(write.data.subarray(offset, offset + table.length), table);
        sameBytes(write.data.subarray(d + 40, d + 65), raw.subarray(d + 40, d + 65));
      }
      packet.fill(-777);
      sameBytes(write.source, expected, 'post-call caller mutation cannot alter queued GPU generation');
      if (transaction) { transaction.commit(); transaction.dispose(); }
      owner.dispose();
    });
  }

  test(`enabled v${version} accepts raw frames and preserves summary pointer/stride during 12B rebases`, () => {
    const { packet, descriptors, frame } = fixture(version);
    const { create, writes } = setup(), owner = create();
    owner.uploadGlobalRelief(packet);
    const initial = writes.at(-1).data, gpu = initial.slice(), before = writes.length;
    assert.equal(owner.updateGlobalReliefPointFrame(frame), true);
    assert.equal(writes.length, before + descriptors.length);
    for (const [i, write] of writes.slice(before).entries()) {
      assert.equal(write.buffer, owner.globalReliefBuffer);
      assert.equal(write.offset, (descriptors[i] + 4) * 4);
      assert.equal(write.data.byteLength, 12);
      sameBytes(write.data, frame.subarray(i * 32, i * 32 + 3));
      gpu.set(write.data, write.offset / 4);
    }
    for (const d of descriptors) {
      sameBytes(gpu.subarray(d + 7, d + 40), initial.subarray(d + 7, d + 40));
      sameBytes(gpu.subarray(initial[d + 34]), initial.subarray(initial[d + 34]));
    }
    assert.equal(owner.updateGlobalReliefPointFrame(frame), false);
    assert.equal(writes.length, before + descriptors.length);
    owner.dispose();
  });
}

test('all frames and immutable sign bits are validated before any rebase write', () => {
  const { packet, frame } = fixture(4);
  const { create, writes } = setup(), owner = create();
  owner.uploadGlobalRelief(packet);
  const before = writes.length;
  const invalid = [];
  for (const index of [7, 39, 63]) {
    const bad = frame.slice(); bad[index] += 1; invalid.push(bad);
  }
  const nonfinite = frame.slice(); nonfinite[32] = NaN; invalid.push(nonfinite);
  invalid.push(frame.subarray(0, 32));
  for (const base of [0, 32]) {
    const zero = frame.findIndex((value, i) => i >= base + 3 && i < base + 32 && value === 0);
    assert.ok(zero >= 0);
    const bad = frame.slice(), bits = new Uint32Array(bad.buffer);
    bits[zero] = (bits[zero] ^ 0x80000000) >>> 0;
    invalid.push(bad);
  }
  for (const bad of invalid) {
    assert.throws(() => owner.updateGlobalReliefPointFrame(bad), /point frame/);
    assert.equal(writes.length, before, 'invalid camera must not partially update actor');
  }
  assert.equal(owner.updateGlobalReliefPointFrame(frame), true);
  owner.dispose();
});

test('commit and rollback restore the corresponding buffer generation and raw frame ownership', () => {
  const dual = fixture(4), single = fixture(3, 7);
  const { create, writes } = setup(), owner = create();
  owner.uploadGlobalRelief(dual.packet);
  const previousPacket = writes.at(-1).data;
  owner.updateGlobalReliefPointFrame(dual.frame);
  const previous = owner.globalReliefBuffer;
  const transaction = owner.prepareGlobalRelief(single.packet), candidate = transaction.buffer;
  sameBytes(writes.at(-1).data, appendPointTraceSummaries(single.packet));
  assert.equal(writes.at(-1).buffer, candidate);
  assert.equal(owner.globalReliefBuffer, previous);
  assert.throws(() => owner.updateGlobalReliefPointFrame(dual.frame), /unavailable/);
  transaction.commit();
  assert.equal(owner.globalReliefBuffer, candidate);
  transaction.rollback();
  assert.equal(owner.globalReliefBuffer, previous);
  sameBytes(previousPacket, appendPointTraceSummaries(dual.packet));
  assert.equal(previous.destroyed, 0);
  transaction.dispose(); transaction.dispose();
  assert.equal(candidate.destroyed, 1);
  assert.equal(owner.updateGlobalReliefPointFrame(dual.frame), false, 'restored anchors retain prior state');
  const moved = dual.frame.slice(); moved[0] += 10; moved[32] += 20;
  assert.equal(owner.updateGlobalReliefPointFrame(moved), true);
  assert.ok(writes.slice(-2).every(write => write.buffer === previous));
  const accepted = owner.prepareGlobalRelief(single.packet);
  accepted.commit(); accepted.dispose();
  assert.equal(previous.destroyed, 1);
  assert.throws(() => owner.updateGlobalReliefPointFrame(moved), /point frame/);
  assert.equal(owner.updateGlobalReliefPointFrame(single.frame), true);
  assert.equal(writes.at(-1).buffer, accepted.buffer);
  owner.dispose();
  assert.equal(accepted.buffer.destroyed, 1);
});

test('staging write failure cleans candidate and preserves active generation and frame ownership', () => {
  const dual = fixture(4), single = fixture(3);
  const { create, allocations, writes, failWrites } = setup(), owner = create();
  owner.uploadGlobalRelief(dual.packet);
  const previous = owner.globalReliefBuffer;
  const before = allocations.length, written = writes.length;
  failWrites();
  assert.throws(() => owner.prepareGlobalRelief(single.packet), /staging write failure/);
  assert.equal(allocations.length, before + 1);
  assert.equal(allocations.at(-1).destroyed, 1);
  assert.equal(previous.destroyed, 0);
  assert.equal(owner.globalReliefBuffer, previous);
  assert.equal(writes.length, written);
  failWrites(false);
  assert.equal(owner.updateGlobalReliefPointFrame(dual.frame), true);
  const retry = owner.prepareGlobalRelief(single.packet); retry.dispose();
  owner.dispose();
});

test('new actor and camera node generations derive matching fresh tables without borrowing caller data', () => {
  const dual = fixture(4);
  const { create, writes } = setup(), owner = create();
  owner.uploadGlobalRelief(dual.packet);
  const first = writes.at(-1).data;
  for (const d of dual.descriptors) {
    const replacement = dual.packet.slice();
    replacement[replacement[d + 2]] += 1;
    const expected = appendPointTraceSummaries(replacement);
    const transaction = owner.prepareGlobalRelief(replacement);
    const published = writes.at(-1);
    sameBytes(published.data, expected);
    const offset = expected[d + 34];
    assert.notDeepEqual(Array.from(expected.subarray(offset, offset + 6)),
      Array.from(first.subarray(offset, offset + 6)), 'changed nodes require changed summaries');
    replacement.fill(-777);
    sameBytes(published.source, expected);
    transaction.commit(); transaction.dispose();
    assert.equal(owner.globalReliefBuffer, published.buffer);
  }
  owner.dispose();
});

test('missing helper or insufficient device limits fail before any buffer allocation or write', () => {
  for (const options of [
    { helper: false }, { limits: undefined }, { limits: {} },
    { limits: { maxStorageBufferBindingSize: SUMMARY_CAPACITY - 1, maxBufferSize: BUDGET } },
    { limits: { maxStorageBufferBindingSize: BUDGET, maxBufferSize: SUMMARY_CAPACITY - 1 } },
    { globalRelief: false }, { enabled: 'true' },
  ]) {
    // null represents an absent limits object without triggering setup's default.
    if ('limits' in options && options.limits === undefined) options.limits = null;
    const { create, allocations, writes } = setup(options);
    assert.throws(create, /Point trace summary/);
    assert.equal(allocations.length, 0);
    assert.equal(writes.length, 0);
  }
});

test('omitted and false owner flags retain raw uploads, capacity and 128B legacy rebases without helper', () => {
  for (const enabled of ['default', false]) {
    const { packet, descriptors, frame } = fixture(3);
    const { create, writes } = setup({ enabled, helper: false, limits: null });
    const owner = create();
    assert.equal(owner.globalReliefBuffer.size, RAW_CAPACITY);
    owner.uploadGlobalRelief(packet);
    sameBytes(writes.at(-1).data, packet);
    assert.equal(writes.at(-1).data[descriptors[0] + 34], 0);
    const before = writes.length;
    assert.equal(owner.updateGlobalReliefPointFrame(frame), true);
    assert.equal(writes.length, before + 1);
    assert.equal(writes.at(-1).data.byteLength, 128);
    owner.dispose();
  }
});

test('legacy 3x3 point fields remain valid but enabled owner appends no 4x4 summary table', () => {
  for (const version of [3, 4]) {
    const { packet, descriptors, frame } = fixture(version, 3);
    const { create, writes } = setup(), owner = create();
    owner.uploadGlobalRelief(packet);
    sameBytes(writes.at(-1).data, packet);
    for (const d of descriptors) {
      assert.equal(writes.at(-1).data[d + 34], 0);
      assert.equal(writes.at(-1).data[d + 35], 0);
    }
    assert.equal(owner.updateGlobalReliefPointFrame(frame), true);
    assert.ok(writes.slice(-descriptors.length).every(write => write.data.byteLength === 12));
    owner.dispose();
  }
});


test('disposed owner rejects late uploads, rebases and outstanding transaction mutation', () => {
  for (const committed of [false, true]) {
    const dual = fixture(4), single = fixture(3);
    const { create, allocations, writes } = setup(), owner = create();
    owner.uploadGlobalRelief(dual.packet);
    const transaction = owner.prepareGlobalRelief(single.packet);
    if (committed) transaction.commit();
    owner.dispose();
    const before = writes.length, allocated = allocations.length;
    assert.throws(() => owner.uploadGlobalRelief(dual.packet), /unavailable/);
    assert.throws(() => owner.prepareGlobalRelief(dual.packet), /unavailable/);
    assert.throws(() => owner.updateGlobalReliefPointFrame(dual.frame), /unavailable/);
    assert.throws(() => transaction.commit(), /closed/);
    assert.throws(() => transaction.rollback(), /closed/);
    transaction.dispose();
    assert.equal(writes.length, before);
    assert.equal(allocations.length, allocated);
    assert.ok(allocations.every(buffer => buffer.destroyed === 1));
  }
});

test('owner port does not introduce atmosphere cache tokens', () => {
  assert.doesNotMatch(source, /reliefContentVersion|getAtmosphereContentVersions/);
});

function summaryRhiHost(owner) {
  const rhiSource = readFileSync(new URL('../rhi/webgpu.js', import.meta.url), 'utf8');
  const begin = rhiSource.indexOf('      prepareGlobalRelief(packet) {');
  const end = rhiSource.indexOf('      get characterGpuRefit()', begin);
  assert.ok(begin >= 0 && end > begin);
  const uniformBuffers = [{ view: 0 }, { view: 1 }];
  const previousGroups = uniformBuffers.map(buffer => ({ buffer, reliefBuffer: owner.globalReliefBuffer }));
  const created = [], lifetime = new AbortController();
  let failSecond = false;
  const context = {
    sceneBuffers: owner, uniformBuffers, previousGroups,
    disposed: false, checkOpen() {},
    mutableRigidResources() { if (lifetime.signal.aborted) throw Error('Renderer closed'); },
    proPipelines: { reliefSourceCapability: 'full', createSceneBindGroup(buffer, reliefBuffer) {
      if (failSecond && buffer.view === 1) throw Error('Second view binding failure');
      const group = { buffer, reliefBuffer }; created.push(group); return group;
    } },
  };
  vm.runInNewContext(`let proSceneBindGroups = previousGroups;
    this.rhi = ({${rhiSource.slice(begin, end)}});
    this.groups = () => proSceneBindGroups;`, context);
  return { ...context, created,
    failSecondView() { failSecond = true; },
    abort() { lifetime.abort(); owner.dispose(); },
  };
}

function publishedBytes(writes, buffer) {
  let packet;
  for (const write of writes.filter(item => item.buffer === buffer)) {
    if (write.offset === 0) packet = write.data.slice();
    else packet.set(write.data, write.offset / 4);
  }
  assert.ok(packet);
  return packet;
}

test('actual RHI wrapper restores two views on rollback and rebases finalized summary generations only', () => {
  const old = fixture(4), next = fixture(4, 7);
  const { create, writes } = setup(), owner = create();
  owner.uploadGlobalRelief(old.packet);
  owner.updateGlobalReliefPointFrame(old.frame);
  const previous = owner.globalReliefBuffer, oldBytes = publishedBytes(writes, previous);
  const host = summaryRhiHost(owner), oldGroups = host.groups();
  const transaction = host.rhi.prepareGlobalRelief(next.packet);
  const candidate = writes.at(-1).buffer;
  sameBytes(writes.at(-1).data, appendPointTraceSummaries(next.packet));
  assert.equal(host.groups(), oldGroups);
  assert.equal(owner.globalReliefBuffer, previous);
  assert.throws(() => owner.updateGlobalReliefPointFrame(next.frame), /unavailable/);
  transaction.commit();
  const groups = host.groups();
  assert.equal(groups.length, 2);
  groups.forEach((group, i) => {
    assert.equal(group.buffer, host.uniformBuffers[i]); assert.equal(group.reliefBuffer, candidate);
  });
  // The real owner forbids rebasing until publication is finalized; do not mock
  // away that guard to manufacture a commit/rebase/rollback sequence.
  assert.throws(() => owner.updateGlobalReliefPointFrame(next.frame), /unavailable/);
  transaction.rollback();
  assert.equal(host.groups(), oldGroups);
  assert.equal(owner.globalReliefBuffer, previous);
  sameBytes(publishedBytes(writes, previous), oldBytes);
  transaction.dispose();
  assert.equal(candidate.destroyed, 1);
  assert.equal(owner.updateGlobalReliefPointFrame(old.frame), false, 'rollback restores both old frame templates');
  const restoredWrites = writes.length;
  assert.throws(() => owner.updateGlobalReliefPointFrame(next.frame), /point frame/);
  assert.equal(writes.length, restoredWrites);
  const accepted = host.rhi.prepareGlobalRelief(next.packet);
  accepted.commit(); accepted.dispose();
  const active = owner.globalReliefBuffer;
  const before = writes.length;
  assert.equal(owner.updateGlobalReliefPointFrame(next.frame), true);
  assert.equal(writes.length, before + 2);
  writes.slice(before).forEach((write, i) => {
    assert.equal(write.buffer, active); assert.equal(write.data.byteLength, 12);
    assert.equal(write.offset, (next.descriptors[i] + 4) * 4);
  });
  const gpu = publishedBytes(writes, active), expected = appendPointTraceSummaries(next.packet);
  next.descriptors.forEach((d, i) => expected.set(next.frame.subarray(i * 32, i * 32 + 3), d + 4));
  sameBytes(gpu, expected);
  // Publish the original generation through the same actual wrapper, then prove
  // rollback restores the rebased generation and both of its view bindings.
  const rebasedGroups = host.groups();
  const restore = host.rhi.prepareGlobalRelief(old.packet);
  restore.commit(); restore.rollback(); restore.dispose();
  assert.equal(host.groups(), rebasedGroups);
  assert.equal(owner.globalReliefBuffer, active);
  assert.equal(owner.updateGlobalReliefPointFrame(next.frame), false);
  sameBytes(publishedBytes(writes, active), gpu);
  sameBytes(publishedBytes(writes, previous), oldBytes);
  assert.throws(() => owner.updateGlobalReliefPointFrame(old.frame), /point frame/);
  owner.dispose();
});

test('actual summary RHI wrapper pending publication is retired on abort and rejects late mutation', () => {
  const old = fixture(4), next = fixture(4, 7);
  const { create, allocations, writes } = setup(), owner = create();
  owner.uploadGlobalRelief(old.packet);
  const host = summaryRhiHost(owner), groups = host.groups();
  const transaction = host.rhi.prepareGlobalRelief(next.packet);
  const candidate = writes.at(-1).buffer;
  host.abort();
  transaction.dispose();
  assert.equal(candidate.destroyed, 1);
  assert.ok(allocations.every(buffer => buffer.destroyed === 1));
  const before = writes.length;
  assert.equal(host.groups(), groups);
  assert.throws(() => transaction.commit(), /closed/);
  assert.throws(() => transaction.rollback(), /closed/);
  assert.throws(() => host.rhi.prepareGlobalRelief(next.packet), /closed/);
  assert.throws(() => owner.uploadGlobalRelief(next.packet), /unavailable/);
  assert.throws(() => owner.updateGlobalReliefPointFrame(next.frame), /unavailable/);
  assert.equal(writes.length, before);
});

test('actual RHI wrapper second-view binding failure destroys candidate without changing summary ownership', () => {
  const old = fixture(4), next = fixture(4, 7);
  const { create, allocations, writes } = setup(), owner = create();
  owner.uploadGlobalRelief(old.packet);
  owner.updateGlobalReliefPointFrame(old.frame);
  const previous = owner.globalReliefBuffer, oldBytes = publishedBytes(writes, previous);
  const host = summaryRhiHost(owner), groups = host.groups();
  const before = allocations.length;
  host.failSecondView();
  assert.throws(() => host.rhi.prepareGlobalRelief(next.packet), /Second view binding failure/);
  assert.equal(allocations.length, before + 1);
  const candidate = allocations.at(-1);
  assert.equal(candidate.destroyed, 1); assert.equal(previous.destroyed, 0);
  assert.equal(host.created.length, 1, 'first candidate view was constructed but never published');
  assert.equal(host.groups(), groups); assert.equal(owner.globalReliefBuffer, previous);
  sameBytes(publishedBytes(writes, previous), oldBytes);
  assert.equal(owner.updateGlobalReliefPointFrame(old.frame), false);
  const writeCount = writes.length;
  assert.throws(() => owner.updateGlobalReliefPointFrame(next.frame), /point frame/);
  assert.equal(writes.length, writeCount);
  const moved = old.frame.slice(); moved[0] += 10; moved[32] += 20;
  assert.equal(owner.updateGlobalReliefPointFrame(moved), true);
  assert.ok(writes.slice(-2).every(write => write.buffer === previous && write.data.byteLength === 12));
  owner.dispose();
});
