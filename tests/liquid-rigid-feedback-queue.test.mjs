import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createLiquidRigidFeedbackQueue,
  LiquidRigidFeedbackQueueAbi,
} from '../rhi/liquid-rigid-feedback-queue.mjs';

const USAGE = { COPY_SRC: 4, COPY_DST: 8, MAP_READ: 1, STORAGE: 128 };
const MAP = { READ: 1 };
const BYTES = LiquidRigidFeedbackQueueAbi.FEEDBACK_BYTES;
const readSubmitted = ticket => { ticket.markSubmitted(); return ticket.read(); };

function packFeedback({ frameId, accepted = 1, linear = [1, 2, 3], angular = [4, 5, 6] }) {
  const bytes = new ArrayBuffer(BYTES);
  const floats = new Float32Array(bytes);
  const words = new Uint32Array(bytes);
  floats.set([linear[0], linear[1], linear[2], 0, angular[0], angular[1], angular[2], 0]);
  words[8] = frameId >>> 0;
  words[9] = accepted >>> 0;
  words[10] = 1;
  return bytes;
}

function mock({ delayMap = false, failAlloc = false, failMapImmediate = false } = {}) {
  const buffers = [];
  const copies = [];
  let mapCalls = 0;
  const device = {
    createBuffer(desc) {
      if (failAlloc) throw new Error('allocation failed');
      const memory = new ArrayBuffer(desc.size);
      const b = {
        ...desc,
        memory,
        destroyed: false,
        mapped: false,
        _mapGate: null,
        gate() {
          if (!this._mapGate) {
            let resolve, reject;
            const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
            this._mapGate = { promise, resolve, reject };
          }
          return this._mapGate;
        },
        async mapAsync(mode) {
          mapCalls += 1;
          if (failMapImmediate) throw new Error('map failed');
          if (this.destroyed) throw new Error('destroyed');
          if (delayMap) await this.gate().promise;
          if (this.destroyed) throw new Error('destroyed');
          this.mapped = true;
          this._mapMode = mode;
        },
        getMappedRange(offset = 0, size = this.size) {
          if (!this.mapped) throw new Error('not mapped');
          return this.memory.slice(offset, offset + size);
        },
        unmap() { this.mapped = false; },
        destroy() { this.destroyed = true; this.mapped = false; },
      };
      buffers.push(b);
      return b;
    },
    queue: {
      submit() { throw new Error('must not submit'); },
      writeBuffer() { throw new Error('must not writeBuffer'); },
    },
  };
  const encoder = {
    copyBufferToBuffer(src, srcOffset, dst, dstOffset, size) {
      copies.push({ src, dst, size });
      new Uint8Array(dst.memory, dstOffset, size)
        .set(new Uint8Array(src.memory, srcOffset, size));
    },
  };
  const source = (bytes) => {
    const b = device.createBuffer({ size: BYTES, usage: USAGE.STORAGE | USAGE.COPY_SRC });
    new Uint8Array(b.memory).set(new Uint8Array(bytes));
    return b;
  };
  const lastSnapshot = () => [...buffers].reverse().find(b => b.label?.includes('snapshot'));
  return { device, encoder, buffers, copies, source, lastSnapshot, mapCalls: () => mapCalls };
}

test('delayed map isolates snapshot while newer frame overwrites source', async () => {
  const m = mock({ delayMap: true });
  const queue = createLiquidRigidFeedbackQueue(m.device, {
    capacity: 3, bufferUsage: USAGE, mapModeRead: MAP.READ,
  });
  const src = m.source(packFeedback({ frameId: 1, linear: [1, 0, 0], angular: [0, 0, 0] }));
  const t1 = queue.encodeCapture(m.encoder, {
    buffer: src, frameId: 1, ownerGeneration: 9, bodyGeneration: 2,
  });
  assert.equal(t1.ready, null);
  assert.equal(m.mapCalls(), 0);
  const snap1 = m.lastSnapshot();
  const gate1 = snap1.gate();
  const read1 = readSubmitted(t1);
  assert.equal(t1.ready, read1);
  assert.equal(m.mapCalls(), 1);
  new Uint8Array(src.memory).set(new Uint8Array(packFeedback({
    frameId: 2, linear: [9, 9, 9], angular: [8, 8, 8],
  })));
  const t2 = queue.encodeCapture(m.encoder, {
    buffer: src, frameId: 2, ownerGeneration: 9, bodyGeneration: 2,
  });
  gate1.resolve();
  const r1 = await read1;
  assert.deepEqual(r1.linear, [1, 0, 0]);
  assert.equal(r1.accepted, true);
  assert.deepEqual(r1.hostGeneration, { ownerGeneration: 9, bodyGeneration: 2, solverFrameGeneration: 1 });
  assert.equal(queue.pending, 1);
  const snap2 = m.lastSnapshot();
  const gate2 = snap2.gate();
  const read2 = readSubmitted(t2);
  gate2.resolve();
  const r2 = await read2;
  assert.deepEqual(r2.linear, [9, 9, 9]);
  assert.equal(queue.pending, 0);
  queue.dispose();
});

test('rejected accepted0 requires exact zero impulses', async () => {
  const m = mock();
  const queue = createLiquidRigidFeedbackQueue(m.device, { bufferUsage: USAGE, mapModeRead: MAP.READ });
  const ok = queue.encodeCapture(m.encoder, {
    buffer: m.source(packFeedback({ frameId: 3, accepted: 0, linear: [0, 0, 0], angular: [0, 0, 0] })),
    frameId: 3, ownerGeneration: 1, bodyGeneration: 1,
  });
  const rejected = await readSubmitted(ok);
  assert.equal(rejected.accepted, false);
  assert.deepEqual(rejected.linear, [0, 0, 0]);
  const bad = queue.encodeCapture(m.encoder, {
    buffer: m.source(packFeedback({ frameId: 4, accepted: 0, linear: [0.1, 0, 0], angular: [0, 0, 0] })),
    frameId: 4, ownerGeneration: 1, bodyGeneration: 1,
  });
  await assert.rejects(readSubmitted(bad), /rejected nonzero/);
  assert.equal(queue.pending, 0);
  queue.dispose();
});

test('frameId mismatch rejects decode after map', async () => {
  const m = mock();
  const queue = createLiquidRigidFeedbackQueue(m.device, { bufferUsage: USAGE, mapModeRead: MAP.READ });
  const ticket = queue.encodeCapture(m.encoder, {
    buffer: m.source(packFeedback({ frameId: 99 })),
    frameId: 5, ownerGeneration: 1, bodyGeneration: 1,
  });
  await assert.rejects(readSubmitted(ticket), /frameId mismatch/);
  assert.equal(queue.pending, 0);
  queue.dispose();
});

test('capacity and duplicate or out-of-order reject before commands', () => {
  const m = mock();
  const queue = createLiquidRigidFeedbackQueue(m.device, {
    capacity: 1, bufferUsage: USAGE, mapModeRead: MAP.READ,
  });
  const src = m.source(packFeedback({ frameId: 1 }));
  const copiesBefore = m.copies.length;
  queue.encodeCapture(m.encoder, {
    buffer: src, frameId: 1, ownerGeneration: 1, bodyGeneration: 1,
  });
  assert.equal(m.copies.length, copiesBefore + 1);
  const beforeCap = m.copies.length;
  assert.throws(() => queue.encodeCapture(m.encoder, {
    buffer: src, frameId: 2, ownerGeneration: 1, bodyGeneration: 1,
  }), /capacity/);
  assert.equal(m.copies.length, beforeCap);
  queue.dispose();

  const m2 = mock();
  const q2 = createLiquidRigidFeedbackQueue(m2.device, { capacity: 3, bufferUsage: USAGE });
  const s2 = m2.source(packFeedback({ frameId: 7 }));
  q2.encodeCapture(m2.encoder, { buffer: s2, frameId: 7, ownerGeneration: 2, bodyGeneration: 3 });
  const beforeDup = m2.copies.length;
  assert.throws(() => q2.encodeCapture(m2.encoder, {
    buffer: s2, frameId: 7, ownerGeneration: 2, bodyGeneration: 3,
  }), /duplicate|out-of-order/);
  assert.throws(() => q2.encodeCapture(m2.encoder, {
    buffer: s2, frameId: 6, ownerGeneration: 2, bodyGeneration: 3,
  }), /duplicate|out-of-order/);
  assert.equal(m2.copies.length, beforeDup);
  assert.throws(() => q2.encodeCapture(m2.encoder, {
    buffer: s2, frameId: 0, ownerGeneration: 2, bodyGeneration: 3,
  }), /frameId/);
  assert.equal(m2.copies.length, beforeDup);
  q2.dispose();
  q2.dispose();
});

test('dispose while mapping invalidates safely and is idempotent', async () => {
  const m = mock({ delayMap: true });
  const queue = createLiquidRigidFeedbackQueue(m.device, { bufferUsage: USAGE, mapModeRead: MAP.READ });
  const ticket = queue.encodeCapture(m.encoder, {
    buffer: m.source(packFeedback({ frameId: 1 })),
    frameId: 1, ownerGeneration: 1, bodyGeneration: 1,
  });
  const snap = m.lastSnapshot();
  const gate = snap.gate();
  const p = readSubmitted(ticket);
  queue.dispose();
  queue.dispose();
  gate.resolve();
  await assert.rejects(p, /disposed/);
  assert.equal(snap.destroyed, true);
  assert.equal(queue.pending, 0);
});

test('mapping failure frees occupancy slot', async () => {
  const m = mock({ delayMap: true });
  const queue = createLiquidRigidFeedbackQueue(m.device, {
    capacity: 1, bufferUsage: USAGE, mapModeRead: MAP.READ,
  });
  const t1 = queue.encodeCapture(m.encoder, {
    buffer: m.source(packFeedback({ frameId: 1 })),
    frameId: 1, ownerGeneration: 1, bodyGeneration: 1,
  });
  const snap = m.lastSnapshot();
  const gate = snap.gate();
  const p = readSubmitted(t1);
  gate.reject(new Error('map failed'));
  await assert.rejects(p, /map failed/);
  assert.equal(queue.pending, 0);
  const t2 = queue.encodeCapture(m.encoder, {
    buffer: m.source(packFeedback({ frameId: 2 })),
    frameId: 2, ownerGeneration: 1, bodyGeneration: 1,
  });
  assert.equal(queue.pending, 1);
  const snap2 = m.lastSnapshot();
  const gate2 = snap2.gate();
  const p2 = readSubmitted(t2);
  gate2.resolve();
  await p2;
  assert.equal(queue.pending, 0);
  queue.dispose();
});

test('ready stays unset and mapAsync is not started before read()', () => {
  const m = mock();
  const queue = createLiquidRigidFeedbackQueue(m.device, { bufferUsage: USAGE, mapModeRead: MAP.READ });
  const ticket = queue.encodeCapture(m.encoder, {
    buffer: m.source(packFeedback({ frameId: 1 })),
    frameId: 1, ownerGeneration: 4, bodyGeneration: 5,
  });
  assert.equal(ticket.ready, null);
  assert.equal(m.mapCalls(), 0);
  assert.equal(ticket.hostGeneration.ownerGeneration, 4);
  assert.equal(ticket.hostGeneration.bodyGeneration, 5);
  assert.throws(() => createLiquidRigidFeedbackQueue(m.device, { capacity: 0, bufferUsage: USAGE }), /capacity/);
  queue.dispose();
});

test('generations do not share frameId ordering', () => {
  const m = mock();
  const queue = createLiquidRigidFeedbackQueue(m.device, { capacity: 3, bufferUsage: USAGE });
  const src = m.source(packFeedback({ frameId: 1 }));
  queue.encodeCapture(m.encoder, {
    buffer: src, frameId: 1, ownerGeneration: 1, bodyGeneration: 1,
  });
  assert.doesNotThrow(() => queue.encodeCapture(m.encoder, {
    buffer: src, frameId: 1, ownerGeneration: 2, bodyGeneration: 1,
  }));
  assert.doesNotThrow(() => queue.encodeCapture(m.encoder, {
    buffer: src, frameId: 1, ownerGeneration: 1, bodyGeneration: 2,
  }));
  queue.dispose();
});

test('ticket metadata is immutable and cancelled unsubmitted reservation can be retried', () => {
  const m = mock(), queue = createLiquidRigidFeedbackQueue(m.device, { bufferUsage: USAGE });
  const capture = { buffer: m.source(packFeedback({ frameId: 1 })), frameId: 1, ownerGeneration: 1, bodyGeneration: 1 };
  const ticket = queue.encodeCapture(m.encoder, capture);
  assert.ok(Object.isFrozen(ticket));
  assert.throws(() => { ticket.frameId = 99; }, TypeError);
  ticket.cancel();
  assert.equal(queue.pending, 0);
  queue.encodeCapture(m.encoder, capture).cancel();
  queue.dispose();
});

test('legacy moving-origin moment records are rejected rather than applied with new semantics', async () => {
  const m = mock(), queue = createLiquidRigidFeedbackQueue(m.device, { bufferUsage: USAGE });
  const bytes = packFeedback({ frameId: 1 }); new Uint32Array(bytes)[10] = 0;
  const ticket = queue.encodeCapture(m.encoder, { buffer: m.source(bytes), frameId: 1, ownerGeneration: 1, bodyGeneration: 1 });
  await assert.rejects(readSubmitted(ticket), /version/);
  assert.equal(queue.pending, 0);
  queue.dispose();
});

test('read before explicit submission rejects without mapping or consuming the reservation', async () => {
  const m = mock(), queue = createLiquidRigidFeedbackQueue(m.device, { bufferUsage: USAGE });
  const capture = { buffer: m.source(packFeedback({ frameId: 1 })), frameId: 1, ownerGeneration: 1, bodyGeneration: 1 };
  const ticket = queue.encodeCapture(m.encoder, capture);
  await assert.rejects(ticket.read(), /submitted/);
  assert.equal(ticket.ready, null);
  assert.equal(m.mapCalls(), 0);
  ticket.cancel();
  queue.encodeCapture(m.encoder, capture).cancel();
  queue.dispose();
});

test('solver-frame epoch survives copy/decode independently from owner/body generations', async () => {
  const m = mock(), queue = createLiquidRigidFeedbackQueue(m.device, { bufferUsage: USAGE });
  const capture = { buffer: m.source(packFeedback({ frameId: 1 })), frameId: 1,
    ownerGeneration: 1, bodyGeneration: 1, solverFrameGeneration: 7 };
  assert.throws(() => queue.encodeCapture(m.encoder, { ...capture, solverFrameGeneration: 0 }), /solverFrameGeneration/);
  assert.equal(m.copies.length, 0);
  const ticket = queue.encodeCapture(m.encoder, capture);
  assert.equal(ticket.solverFrameGeneration, 7);
  assert.equal((await readSubmitted(ticket)).solverFrameGeneration, 7);
  queue.dispose();
});
