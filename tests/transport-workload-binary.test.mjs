import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeTransportWorkload, decodeTransportWorkload, extractSpecularTileRays } from '../tools/candidates/transport-workload-binary.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const { manifest: factory, ray } = await loadRayTransport('specular');
const manifest = factory.buildSpecularTransportWGSL(ray,
  { maxSpheres: 32, worldGeometry: true, globalRelief: true, primaryWater: false }).manifest;
const names = ['scratch', 'tile', 'uniforms', 'relief', 'prepare', 'expand'];
const sectionFixture = () => Object.fromEntries(names.map((name, i) => [name,
  name === 'tile' ? new Uint8Array(16) : Uint8Array.from({ length: i + 1 }, (_, j) => j + i)]));
const parse = bytes => JSON.parse(new TextDecoder().decode(bytes.subarray(16, 16 + new DataView(bytes.buffer, bytes.byteOffset).getUint32(8, true))));
function rewrite(bytes, mutate) {
  const json = parse(bytes), oldLength = new DataView(bytes.buffer, bytes.byteOffset).getUint32(8, true);
  mutate(json);
  const changed = new TextEncoder().encode(JSON.stringify(json));
  assert.equal(changed.length, oldLength, 'mutation preserves JSON extent');
  const copy = bytes.slice(); copy.set(changed, 16); return copy;
}

test('versioned codec owns inputs/outputs and preserves raw f32 signed zero/subnormal/NaN payload bits', async () => {
  const sections = sectionFixture();
  const words = new Uint32Array([0x80000000, 1, 0x80000001, 0x7fc12345, 0x7fa00001]);
  sections.scratch = new Uint8Array(words.buffer);
  const originals = Object.fromEntries(names.map(name => [name, new Uint8Array(sections[name])]));
  const metadata = { serial: 4, nested: { ready: true }, label: 'capture' };
  const encoding = encodeTransportWorkload({ metadata, sections });
  metadata.nested.ready = false; sections.scratch.fill(255);
  const bytes = await encoding;
  assert.equal(new TextDecoder().decode(bytes.subarray(0, 8)), 'AIRRAY01');
  assert.equal(new DataView(bytes.buffer).getUint32(12, true), bytes.length);
  const decoding = decodeTransportWorkload(bytes);
  bytes.fill(255);
  const decoded = await decoding;
  assert.equal(decoded.version, 1); assert.equal(decoded.schema, 1); assert.equal(decoded.metadata.nested.ready, true);
  assert.ok(Object.isFrozen(decoded.metadata.nested));
  for (const name of names) {
    assert.deepEqual(decoded.sections[name], originals[name]);
    assert.notEqual(decoded.sections[name].buffer, originals[name].buffer);
  }
  assert.deepEqual(new Uint32Array(decoded.sections.scratch.buffer), words.map((_, i) => [0x80000000, 1, 0x80000001, 0x7fc12345, 0x7fa00001][i]));
  assert.notEqual(decoded.sections.scratch.buffer, decoded.sections.relief.buffer);
});

test('hash damage, truncation, padding, versions, duplicate and overlapping tables fail closed', async () => {
  const bytes = await encodeTransportWorkload({ metadata: {}, sections: sectionFixture() }), table = parse(bytes).sections;
  const damaged = bytes.slice(); damaged[table[0].offset] ^= 1;
  await assert.rejects(decodeTransportWorkload(damaged), /SHA-256/);
  await assert.rejects(decodeTransportWorkload(bytes.subarray(0, bytes.length - 1)), /extent/);
  const magic = bytes.slice(); magic[7] = 50; await assert.rejects(decodeTransportWorkload(magic), /magic/);
  const pad = bytes.slice(); pad[table[0].offset + table[0].length] = 1;
  await assert.rejects(decodeTransportWorkload(pad), /padding/);
  for (const mutate of [j => { j.schema = 2; }, j => { j.version = 2; },
    j => { j.sections[5].name = 'relief'; }, j => { j.sections[1].offset = j.sections[0].offset; }]) {
    await assert.rejects(decodeTransportWorkload(rewrite(bytes, mutate)));
  }
});

test('codec copies Buffer and byte subviews rather than borrowing their backing allocations', async () => {
  const sections = sectionFixture(), backing = Buffer.from([99, 10, 11, 12, 88]);
  sections.scratch = backing.subarray(1, 4);
  const promise = encodeTransportWorkload({ metadata: { label: 'subview' }, sections });
  backing.fill(0);
  const encoded = await promise, padded = new Uint8Array(encoded.length + 16);
  padded.set(encoded, 7);
  const decoding = decodeTransportWorkload(padded.subarray(7, 7 + encoded.length));
  padded.fill(0);
  const result = await decoding;
  assert.deepEqual(Array.from(result.sections.scratch), [10, 11, 12]);
  assert.equal(result.sections.scratch.byteOffset, 0);
  assert.equal(result.sections.scratch.buffer.byteLength, 3);
});

test('metadata rejects prototype/table collisions, undefined, nonplain and excessive JSON', async () => {
  for (const metadata of [{ sections: [] }, { version: 1 }, { schema: 1 }, JSON.parse('{"__proto__":{}}'),
    { nested: JSON.parse('{"constructor":1}') }, { invalid: undefined }, { invalid: NaN }, { invalid: Infinity },
    { invalid: new Date() }, { invalid: 1n }, { invalid: new Array(2) }, { label: 'x'.repeat(65536) }]) {
    await assert.rejects(encodeTransportWorkload({ metadata, sections: sectionFixture() }));
  }
  const accessor = {}; Object.defineProperty(accessor, 'x', { get() { assert.fail('getter invoked'); } });
  await assert.rejects(encodeTransportWorkload({ metadata: accessor, sections: sectionFixture() }));
  const sections = sectionFixture(); sections.extra = new Uint8Array(0);
  await assert.rejects(encodeTransportWorkload({ metadata: {}, sections }));
  const ordinary = await encodeTransportWorkload({ metadata: { id: 1 }, sections: sectionFixture() });
  const size = new DataView(ordinary.buffer).getUint32(8, true);
  const text = new TextDecoder().decode(ordinary.subarray(16, 16 + size));
  const duplicate = text.replace('"id":1', '"id":1,"id":2');
  const modified = new Uint8Array(ordinary.length + duplicate.length - text.length);
  modified.set(ordinary.subarray(0, 16)); modified.set(new TextEncoder().encode(duplicate), 16);
  modified.set(ordinary.subarray(16 + size), 16 + duplicate.length);
  const header = new DataView(modified.buffer); header.setUint32(8, duplicate.length, true); header.setUint32(12, modified.length, true);
  await assert.rejects(decodeTransportWorkload(modified), /Noncanonical/);
});

test('section limits reject before hashing, with exact tile size and total wire limit', async () => {
  for (const [name, size] of [['scratch', 32 * 1024 * 1024 + 1], ['relief', 80 * 1024 * 1024 + 1],
    ['uniforms', 65537], ['tile', 15], ['prepare', 2 * 1024 * 1024 + 1], ['expand', 2 * 1024 * 1024 + 1]]) {
    const sections = sectionFixture(); sections[name] = new Uint8Array(size);
    await assert.rejects(encodeTransportWorkload({ metadata: {}, sections }), /Section budget/);
  }
  await assert.rejects(decodeTransportWorkload(new Uint8Array(128 * 1024 * 1024 + 1)), /budget/);
  const sections = sectionFixture(); sections.scratch = new Float32Array(4);
  await assert.rejects(encodeTransportWorkload({ metadata: {}, sections }), /Uint8Array/);
});

function scratchFixture(width = 3, height = 2) {
  const scratch = new Uint8Array(width * height * 384 + 384);
  const view = new DataView(scratch.buffer);
  for (let i = 0; i < scratch.length; i += 4) view.setUint32(i, 0x7fc12345, true);
  const tile = new Uint8Array(16), t = new DataView(tile.buffer);
  [20, 30, width, height].forEach((value, i) => t.setUint32(i * 4, value, true));
  const pixel = manifest.layouts.SpecularCompactPixel, base = manifest.layouts.SpecularStageBase;
  const field = (layout, name) => layout.members.find(member => member.name === name).offset;
  const offsets = { marker: field(pixel, 'isSpecular'), apply: field(pixel, 'base') + field(base, 'applyReflection'),
    origin: field(pixel, 'base') + field(base, 'reflOrigin'), direction: field(pixel, 'base') + field(base, 'reflDir') };
  for (let i = 0; i < width * height; i++) view.setFloat32(i * 384 + offsets.marker, 0, true);
  function active(index, values = [-0, 2 ** -149, 12, 1, 0, -1]) {
    view.setFloat32(index * 384 + offsets.marker, 1, true); view.setFloat32(index * 384 + offsets.apply, 1, true);
    values.forEach((value, i) => view.setFloat32(index * 384 + (i < 3 ? offsets.origin : offsets.direction) + (i % 3) * 4, value, true));
  }
  return { scratch, tile, offsets, view, active };
}

test('real manifest offsets extract actual record0 and row-major active rays; inactive poison is ignored', () => {
  const f = scratchFixture(); f.active(0); f.active(4, [4, 5, 6, -1, -0, 2 ** -149]);
  // A valid non-specular record must not read its poisoned applyReflection.
  // A specular record disabled by applyReflection must not read poisoned rays.
  f.view.setFloat32(2 * 384 + f.offsets.marker, 1, true); f.view.setFloat32(2 * 384 + f.offsets.apply, 0, true);
  const result = extractSpecularTileRays({ ...f, manifest });
  assert.deepEqual(result.counts, { records: 6, active: 2, inactive: 4 });
  assert.deepEqual(Array.from(result.pixelIds), [20, 30, 21, 31]);
  assert.equal(result.rays.length, 16); assert.ok(Object.is(result.rays[0], -0));
  assert.equal(result.rays[1], 2 ** -149); assert.equal(result.rays[3], 1); assert.equal(result.rays[7], 0);
  assert.ok(Object.is(result.rays[13], -0)); assert.equal(result.rays[14], 2 ** -149);
  assert.equal(f.offsets.origin, 64); assert.equal(f.offsets.direction, 80);
  const snapshot = result.rays.slice(); f.scratch.fill(0); f.tile.fill(0); assert.deepEqual(result.rays, snapshot);
});

test('active nonfinite rays, malformed manifest/layout and bad tile extents reject', () => {
  for (const value of [NaN, Infinity, -Infinity]) {
    const f = scratchFixture(); f.active(0, [value, 0, 0, 1, 0, 0]);
    assert.throws(() => extractSpecularTileRays({ ...f, manifest }), /Nonfinite active/);
  }
  for (const mutate of [m => { m.primaryWater = true; }, m => { m.bytesPerPixel = 1024; },
    m => { m.layouts.SpecularStageBase.members.find(member => member.name === 'reflOrigin').offset = 49; },
    m => { m.layouts.SpecularCompactPixel.stride = 400; }, m => { m.tileABI.binding = 0; }]) {
    const copy = JSON.parse(JSON.stringify(manifest)); mutate(copy);
    assert.throws(() => extractSpecularTileRays({ ...scratchFixture(), manifest: copy }));
  }
  for (const dimensions of [[0, 1], [1, 0], [257, 1]]) {
    const f = scratchFixture(); const tile = new DataView(f.tile.buffer);
    tile.setUint32(8, dimensions[0], true); tile.setUint32(12, dimensions[1], true);
    assert.throws(() => extractSpecularTileRays({ ...f, manifest }), /extent/);
  }
  const f = scratchFixture();
  assert.throws(() => extractSpecularTileRays({ ...f, scratch: f.scratch.subarray(0, 383), manifest }), /extent/);
  assert.throws(() => extractSpecularTileRays({ ...f, tile: new Uint8Array(15), manifest }));
});

test('maximum 256-square tile includes the last record and rejects global pixel overflow', () => {
  const scratch = new Uint8Array(256 * 256 * 384), tile = new Uint8Array(16), t = new DataView(tile.buffer);
  [0, 0, 256, 256].forEach((value, i) => t.setUint32(i * 4, value, true));
  const empty = extractSpecularTileRays({ scratch, tile, manifest });
  assert.equal(empty.rays.length, 0); assert.equal(empty.counts.inactive, 65536);
  const view = new DataView(scratch.buffer), last = 65535 * 384;
  view.setFloat32(last, 1, true); view.setFloat32(last + 16, 1, true);
  const result = extractSpecularTileRays({ scratch, tile, manifest });
  assert.deepEqual(Array.from(result.pixelIds), [255, 255]);
  assert.deepEqual(result.counts, { records: 65536, active: 1, inactive: 65535 });
  t.setUint32(0, 0xffffffff, true);
  assert.throws(() => extractSpecularTileRays({ scratch, tile, manifest }), /extent/);
});
