import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as tick } from 'node:timers/promises';
import { createPrimaryPointComparison } from '../rhi/primary-point-comparison.mjs';
import { analyzePrimaryGBufferPair } from '../engine/render/primary-gbuffer-pair.mjs';

function deferred() {
  let resolve, reject;
  const promise = new Promise((a, b) => { resolve = a; reject = b; });
  return { promise, resolve, reject };
}

function fixture({ deferredMaps = false, validation = null, omitCanonical = -1,
  omitCandidate = -1, omitUnknownClear = false, corruptUnknown = null,
  analyze = analyzePrimaryGBufferPair } = {}) {
  const width = 3, height = 2, events = [], commands = [], buffers = [], sources = [];
  let submitted = false, analyzeCalls = 0;
  const values = [[1, 0, 0, 2], [0x3c00, 0x3800, 0x4000, 0],
    [0, 0, 0x3c00, 0x4000], [0x3800, 0, 0, 0]];
  function fill(texture, rgba, raw = false) {
    const data = new DataView(texture.data.buffer);
    for (let i = 0; i < width * height; i++) for (let c = 0; c < 4; c++) {
      const offset = i * texture.pixelBytes + c * (texture.pixelBytes / 4);
      if (texture.pixelBytes === 16) data.setFloat32(offset, rgba[c], true);
      else data.setUint16(offset, raw ? rgba[c] : rgba[c] === -65504 ? 0xfbff : 0, true);
    }
  }
  for (let i = 0; i < 5; i++) {
    const texture = { index: i, pixelBytes: i === 0 || i === 4 ? 16 : 8,
      destroyed: 0, createView() { return { texture: this }; }, destroy() { this.destroyed++; } };
    texture.data = new Uint8Array(width * height * texture.pixelBytes);
    fill(texture, i === 4 ? [0, 0, 0, 5] : i === omitCandidate ? Array(4).fill(-65504) : values[i], i > 0 && i < 4 && i !== omitCandidate);
    sources.push(texture);
  }
  const device = {
    limits: { maxBufferSize: 1 << 28 },
    pushErrorScope(kind) { events.push(['push', kind]); },
    popErrorScope() { events.push(['pop']); return Promise.resolve(validation); },
    createBuffer(desc) {
      events.push(['allocate', desc.label]);
      const gate = deferred();
      const buffer = { desc, gate, data: new Uint8Array(desc.size), maps: 0,
        mapState: 'unmapped', destroyed: 0, unmapped: 0,
        mapAsync(mode) {
          assert.equal(submitted, true, 'mapping must follow queue submission');
          assert.equal(mode, 1);
          events.push(['map', desc.label]); this.maps++; this.mapState = 'pending';
          return (deferredMaps ? gate.promise : Promise.resolve()).then(() => {
            this.mapState = 'mapped';
          }, error => { this.mapState = 'unmapped'; throw error; });
        },
        getMappedRange() { assert.equal(this.mapState, 'mapped'); events.push(['read', desc.label]); return this.data.buffer; },
        unmap() { assert.notEqual(this.mapState, 'unmapped'); this.unmapped++; this.mapState = 'unmapped'; },
        destroy() { assert.equal(this.mapState, 'unmapped'); this.destroyed++; events.push(['destroy', desc.label]); },
      };
      buffers.push(buffer); return buffer;
    },
    queue: {
      writeBuffer(buffer, offset, data) {
        events.push(['poison', buffer.desc.label]);
        assert.equal(buffer.desc.usage, 9);
        buffer.data.set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), offset);
      },
      submit(list) {
        assert.equal(list.length, 1); events.push(['submit']); submitted = true;
        for (const command of list[0]) command();
      },
    },
  };
  const encoder = {
    copyTextureToBuffer({ texture }, destination, size) {
      events.push(['copy', texture.index, destination.buffer.desc.label, destination.bytesPerRow]);
      assert.deepEqual(size, [width, height]);
      assert.equal(destination.rowsPerImage, height);
      commands.push(() => {
        for (let y = 0; y < height; y++) destination.buffer.data.set(
          texture.data.subarray(y * width * texture.pixelBytes, (y + 1) * width * texture.pixelBytes),
          y * destination.bytesPerRow);
      });
    },
    beginRenderPass(desc) {
      assert.equal(desc.colorAttachments.length, 1);
      const attachment = desc.colorAttachments[0], texture = attachment.view.texture;
      assert.equal(attachment.loadOp, 'clear'); assert.equal(attachment.storeOp, 'store');
      events.push(['clear', texture.index, attachment.clearValue]);
      commands.push(() => {
        if (texture.index !== 4 || !omitUnknownClear)
          fill(texture, ['r', 'g', 'b', 'a'].map(c => attachment.clearValue[c]));
      });
      return { end() { events.push(['end', texture.index]); } };
    },
    finish() { return commands; },
  };
  const owner = createPrimaryPointComparison(device, { analyze(input) {
    analyzeCalls++; events.push(['analyze']); return analyze(input);
  } });
  const args = { encoder, textures: { width, height, hit0: sources[0], hit1: sources[1], hit2: sources[2], hit3: sources[3] },
    seedTexture: sources[4], metadata: { serial: 17 },
    encodeCanonical() {
      events.push(['canonical']);
      commands.push(() => {
        const seed = new DataView(sources[4].data.buffer);
        if (!omitUnknownClear) for (let i = 0; i < width * height; i++)
          assert.equal(seed.getFloat32(i * 16 + 12, true), -1);
        sources.slice(0, 4).forEach((texture, p) => { if (p !== omitCanonical) fill(texture, values[p], p > 0); });
        if (corruptUnknown) seed.setFloat32(corruptUnknown.pixel * 16 + corruptUnknown.channel * 4,
          corruptUnknown.value, true);
      });
    } };
  return { owner, args, device, events, buffers, sources, get analyzeCalls() { return analyzeCalls; },
    submit() { device.queue.submit([encoder.finish()]); owner.submitted(); } };
}

function cleaned(f) {
  assert.equal(f.buffers.length, 10);
  assert.ok(f.buffers.every(buffer => buffer.destroyed === 1 && buffer.mapState === 'unmapped'));
  assert.ok(f.sources.every(texture => texture.destroyed === 0));
}

test('idle/default owner and request allocate no GPU resources; dedupe and map admission are explicit', async () => {
  const f = fixture();
  assert.equal(f.owner.encode(f.args), false); f.owner.submitted();
  assert.deepEqual(f.events, []);
  const pending = f.owner.request(); assert.equal(f.owner.request(), pending);
  f.owner.submitted(); assert.deepEqual(f.events, []);
  assert.equal(f.owner.encode(f.args), true); assert.equal(f.owner.encode(f.args), false);
  await tick(); assert.ok(f.buffers.every(b => b.maps === 0));
  f.owner.abort(); await assert.rejects(pending, /discarded/);
  cleaned(f); await f.owner.close();
});

test('validateView computes independent aligned layouts without allocation or owner state changes', async () => {
  const f = fixture(), before = f.owner.status();
  assert.deepEqual(f.owner.validateView(17, 3), {
    rows: [512, 256, 256, 256, 512], sizes: [1536, 768, 768, 768, 1536],
  });
  const layout = f.owner.validateView(3, 2);
  assert.deepEqual(layout, { rows: Array(5).fill(256), sizes: Array(5).fill(512) });
  layout.rows[0] = 0; layout.sizes[0] = 0;
  assert.equal(f.owner.validateView(3, 2).rows[0], 256);
  assert.deepEqual(f.owner.status(), before); assert.deepEqual(f.events, []);
  assert.equal(f.buffers.length, 0);
  const pending = f.owner.request();
  f.owner.validateView(3, 2);
  assert.equal(f.owner.request(), pending); assert.equal(f.owner.status().state, 'requested');
  assert.deepEqual(f.events, []);
  f.owner.encode(f.args);
  assert.ok(f.buffers.every(b => b.desc.size === 512));
  f.submit(); await pending; await f.owner.close(); cleaned(f);
});

test('validateView rejects invalid dimensions and exact padded budget overflow without GPU work', async () => {
  const f = fixture(), before = f.owner.status();
  for (const [width, height] of [[0, 1], [-1, 1], [1, 0], [1, -1], [1.5, 1], [1, 1.5],
    [NaN, 1], [1, Infinity], ['3', 2], [undefined, 2], [Number.MAX_SAFE_INTEGER, 2],
    [524289, 1], [1024, 513]]) {
    assert.throws(() => f.owner.validateView(width, height), /bounded/);
  }
  assert.doesNotThrow(() => f.owner.validateView(1024, 512));
  assert.doesNotThrow(() => f.owner.validateView(1, 26214));
  assert.throws(() => f.owner.validateView(1, 26215), /budget/);
  f.device.limits.maxBufferSize = 512;
  assert.doesNotThrow(() => f.owner.validateView(3, 2));
  f.device.limits.maxBufferSize = 511;
  assert.throws(() => f.owner.validateView(3, 2), /budget/);
  assert.deepEqual(f.events, []); assert.equal(f.buffers.length, 0);
  assert.deepEqual(f.owner.status(), before);
  await f.owner.close();
});

test('validateView failure preserves queued request; closed validation rejects without allocation', async () => {
  const f = fixture(), pending = f.owner.request(), before = f.owner.status();
  assert.throws(() => f.owner.validateView(524289, 1), /bounded/);
  assert.deepEqual(f.owner.status(), before); assert.equal(f.owner.request(), pending);
  assert.deepEqual(f.events, []);
  f.owner.abort(); await assert.rejects(pending, /discarded/);
  await f.owner.close();
  assert.throws(() => f.owner.validateView(3, 2), /closed/);
  assert.deepEqual(f.events, []); assert.equal(f.buffers.length, 0);
});

test('ten independent poisoned readbacks, copy/clear/canonical order and submit-before-map', async () => {
  let captured;
  const f = fixture({ analyze(input) { captured = input; return analyzePrimaryGBufferPair(input); } });
  const pending = f.owner.request(); f.owner.encode(f.args);
  assert.equal(f.buffers.length, 10);
  f.buffers.forEach((buffer, i) => {
    const word = i % 5 === 0 || i % 5 === 4 ? 0x7fc00000 : 0x7e007e00;
    assert.ok(new Uint32Array(buffer.data.buffer).every(v => v === word));
    assert.equal(buffer.desc.size, 512);
  });
  const ordered = f.events.filter(e => ['copy', 'clear', 'canonical'].includes(e[0]));
  assert.deepEqual(ordered.slice(0, 5).map(e => e.slice(0, 3)),
    Array.from({ length: 5 }, (_, p) => ['copy', p, `primary-pair-0-${p}`]));
  assert.deepEqual(ordered.slice(5, 10), [0, 1, 2, 3].map(p => ['clear', p,
    { r: -65504, g: -65504, b: -65504, a: -65504 }]).concat([['clear', 4, { r: 0, g: 0, b: 0, a: -1 }]]));
  assert.deepEqual(ordered[10], ['canonical']);
  assert.deepEqual(ordered.slice(11).map(e => e.slice(0, 3)),
    Array.from({ length: 5 }, (_, p) => ['copy', p, `primary-pair-1-${p}`]));
  f.args.metadata.serial = 99;
  f.submit(); f.owner.submitted(); const result = await pending; await f.owner.close();
  assert.equal(f.analyzeCalls, 1); assert.equal(result.metadata.serial, 17);
  assert.equal(result.metrics.exact, true); assert.equal(result.metrics.seedPositivePixels, 6);
  assert.equal(result.canonicalUnknownPixels, 6);
  assert.equal(f.owner.status().pending, false);
  const arrays = [captured.seed.data];
  captured.planes.forEach((plane, p) => {
    assert.equal(plane.format, p === 0 ? 'rgba32float' : 'rgba16float');
    assert.equal(plane.bytesPerRow, 256);
    arrays.push(plane.candidate, plane.canonical);
  });
  assert.equal(captured.seed.bytesPerRow, 256);
  assert.equal(new Set(arrays.map(a => a.buffer)).size, 9);
  assert.ok(arrays.every(a => a instanceof Uint8Array && a.length === 512));
  assert.equal(f.events.filter(e => e[0] === 'read').length, 10);
  const afterClear = new DataView(f.buffers[9].data.buffer);
  const beforeClear = new DataView(captured.seed.data.buffer);
  for (let y = 0; y < 2; y++) for (let x = 0; x < 3; x++) {
    const at = y * 256 + x * 16;
    assert.equal(beforeClear.getFloat32(at + 12, true), 5);
    assert.deepEqual([0, 4, 8, 12].map(offset => afterClear.getFloat32(at + offset, true)), [0, 0, 0, -1]);
  }
  assert.ok(f.buffers.every(b => b.maps === 1 && b.unmapped === 1));
  assert.ok(f.events.findIndex(e => e[0] === 'submit') < f.events.findIndex(e => e[0] === 'map'));
  cleaned(f);
});

test('real analyzer rejects each independently omitted canonical or candidate plane', async () => {
  for (const side of ['omitCanonical', 'omitCandidate']) for (let plane = 0; plane < 4; plane++) {
    const f = fixture({ [side]: plane }), pending = f.owner.request();
    f.owner.encode(f.args); f.submit();
    await assert.rejects(pending, /Sentinel/); await f.owner.close(); cleaned(f);
  }
});

test('independent after-canonical seed witness rejects omitted clear and every corrupted component', async () => {
  const cases = [{ omitUnknownClear: true }];
  for (let channel = 0; channel < 4; channel++) for (const value of [0.25, NaN, Infinity])
    cases.push({ corruptUnknown: { pixel: 5, channel, value } });
  cases.push({ corruptUnknown: { pixel: 0, channel: 3, value: -1.000001 } });
  for (const options of cases) {
    const f = fixture(options), pending = f.owner.request();
    f.owner.encode(f.args); f.submit();
    await assert.rejects(pending, /not cleared to UNKNOWN/);
    await f.owner.close(); cleaned(f);
    assert.equal(f.analyzeCalls, 0, 'UNKNOWN witness must be checked before analyzer admission');
  }
});

test('oversized dimensions, padded aggregate budget and device limits reject before encoding', async () => {
  for (const [width, height, maxBufferSize] of [[524289, 1], [1024, 513], [1, 524288], [3, 2, 511]]) {
    const f = fixture(), pending = f.owner.request();
    Object.assign(f.args.textures, { width, height });
    if (maxBufferSize) f.device.limits.maxBufferSize = maxBufferSize;
    assert.throws(() => f.owner.encode(f.args), /bounded|budget/);
    await assert.rejects(pending, /bounded|budget/);
    assert.deepEqual(f.events, []); await f.owner.close();
  }
});

test('abort unsubmitted destroys ten buffers without mapping and permits a new request', async () => {
  const f = fixture(), pending = f.owner.request(); f.owner.encode(f.args);
  f.owner.abort(Error('discarded test encoder')); f.owner.abort();
  await assert.rejects(pending, /discarded test/); cleaned(f);
  assert.ok(f.buffers.every(b => b.maps === 0));
  const next = f.owner.request(); assert.notEqual(next, pending);
  await f.owner.close(); await assert.rejects(next, /closed/);
});

test('close after unsubmitted abort drains tracked validation scope without mapping', async () => {
  for (const rejectScope of [false, true]) {
    const scope = deferred(), f = fixture({ validation: scope.promise }), pending = f.owner.request();
    f.owner.encode(f.args); f.owner.abort(Error('discarded before submit'));
    await assert.rejects(pending, /discarded before submit/); cleaned(f);
    let closed = false;
    const closing = f.owner.close(); assert.equal(f.owner.close(), closing);
    closing.then(() => { closed = true; });
    await tick(); assert.equal(closed, false);
    assert.ok(f.buffers.every(b => b.maps === 0));
    if (rejectScope) scope.reject(Error('scope rejected after abort'));
    else scope.resolve(null);
    await closing; assert.equal(closed, true); cleaned(f);
    assert.equal(f.analyzeCalls, 0);
  }
});

test('close waits for all pending maps, rejects capture and never runs late analysis', async () => {
  const f = fixture({ deferredMaps: true }), pending = f.owner.request();
  f.owner.encode(f.args); f.submit(); await tick();
  let closed = false, settled = false;
  pending.then(() => { settled = true; }, () => { settled = true; });
  const closing = f.owner.close(); assert.equal(f.owner.close(), closing);
  closing.then(() => { closed = true; }); await tick();
  assert.equal(closed, false); assert.equal(settled, false);
  for (const buffer of f.buffers.slice(0, -1)) buffer.gate.resolve();
  await tick(); assert.ok(f.buffers.every(b => b.destroyed === 0));
  f.buffers.at(-1).gate.resolve(); await closing; await assert.rejects(pending, /closed/);
  assert.equal(f.analyzeCalls, 0); cleaned(f);
  assert.equal(f.owner.status().state, 'closed');
  await assert.rejects(f.owner.request(), /closed/); assert.equal(f.owner.encode(f.args), false);
});

test('validation failure rejects and cleans all mapped buffers without analysis', async () => {
  const f = fixture({ validation: { message: 'bad GPU command' } }), pending = f.owner.request();
  f.owner.encode(f.args); f.submit();
  await assert.rejects(pending, /validation: bad GPU command/);
  await f.owner.close(); cleaned(f); assert.equal(f.analyzeCalls, 0);
});

test('mapping failure drains every sibling before destroying resources', async () => {
  const f = fixture({ deferredMaps: true }), pending = f.owner.request();
  f.owner.encode(f.args); f.submit(); await tick();
  f.buffers[0].gate.reject(Error('map failed'));
  for (const buffer of f.buffers.slice(1, -1)) buffer.gate.resolve();
  await tick(); assert.ok(f.buffers.every(b => b.destroyed === 0));
  f.buffers.at(-1).gate.resolve(); await assert.rejects(pending, /map failed/);
  await f.owner.close(); cleaned(f); assert.equal(f.analyzeCalls, 0);
});

test('delayed validation scope gates analysis, cleanup and close after maps finish', async () => {
  for (const failure of [null, { message: 'late validation' }]) {
    const scope = deferred(), f = fixture({ validation: scope.promise }), pending = f.owner.request();
    f.owner.encode(f.args); f.submit(); await tick();
    assert.ok(f.buffers.every(b => b.mapState === 'mapped' && b.destroyed === 0));
    assert.equal(f.analyzeCalls, 0);
    let finished = false;
    const closing = f.owner.close().then(() => { finished = true; });
    await tick(); assert.equal(finished, false);
    scope.resolve(failure); await closing;
    await assert.rejects(pending, failure ? /late validation/ : /closed/);
    cleaned(f); assert.equal(f.analyzeCalls, 0);
  }
});

test('successful delayed validation resolves capture only after scope completion', async () => {
  const scope = deferred(), f = fixture({ validation: scope.promise }), pending = f.owner.request();
  f.owner.encode(f.args); f.submit(); await tick();
  assert.equal(f.analyzeCalls, 0);
  assert.ok(f.buffers.every(b => b.mapState === 'mapped' && b.destroyed === 0));
  scope.resolve(null);
  const result = await pending;
  assert.equal(result.metrics.exact, true);
  assert.equal(f.analyzeCalls, 1);
  await f.owner.close(); cleaned(f);
});

test('analyzer exceptions and async analyzer contract violations clean successful maps', async () => {
  for (const analyze of [() => { throw Error('analyzer rejected'); }, () => Promise.resolve({})]) {
    const f = fixture({ analyze }), pending = f.owner.request();
    f.owner.encode(f.args); f.submit();
    await assert.rejects(pending, /analyzer rejected|Synchronous/);
    await f.owner.close(); cleaned(f);
  }
});
