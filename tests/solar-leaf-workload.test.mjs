import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeSolarLeafWorkload, decodeSolarLeafWorkload, summarizeSolarLeafWorkload } from '../tools/candidates/solar-leaf-workload.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const names = ['scratch', 'tile', 'uniforms', 'relief', 'prepare', 'expand', 'lighting', 'solar'];
const metadata = () => ({ capturePoint: 'after-specularLighting', frameSerial: 22, nested: { mono: true } });
const sections = () => Object.fromEntries(names.map(name => [name, new Uint8Array(name === 'tile' ? 16 : 7).fill(3)]));
const parse = bytes => JSON.parse(new TextDecoder().decode(bytes.subarray(16, 16 + new DataView(bytes.buffer, bytes.byteOffset).getUint32(8, true))));
function rewrite(bytes, mutate) {
  const envelope = parse(bytes); mutate(envelope);
  const json = new TextEncoder().encode(JSON.stringify(envelope));
  const old = new DataView(bytes.buffer, bytes.byteOffset).getUint32(8, true);
  assert.equal(json.length, old, 'test mutation must retain JSON length');
  const copy = bytes.slice(); copy.set(json, 16); return copy;
}

test('AIRSLF01 roundtrip owns raw bits and snapshots metadata/sections before awaits', async () => {
  const input = sections(), meta = metadata();
  const raw = new Uint32Array([0x80000000, 1, 0x80000001, 0x7fc12345, 0x7fa00001]);
  input.scratch = new Uint8Array(raw.buffer);
  const expected = Object.fromEntries(names.map(name => [name, input[name].slice()]));
  const encoding = encodeSolarLeafWorkload({ metadata: meta, sections: input });
  meta.nested.mono = false; input.scratch.fill(0);
  const bytes = await encoding;
  assert.equal(new TextDecoder().decode(bytes.subarray(0, 8)), 'AIRSLF01');
  const decoding = decodeSolarLeafWorkload(bytes); bytes.fill(0);
  const value = await decoding;
  assert.equal(value.schema, 1); assert.equal(value.capturePoint, 'after-specularLighting');
  assert.equal(value.metadata.nested.mono, true); assert.ok(Object.isFrozen(value.metadata.nested));
  for (const name of names) { assert.deepEqual(value.sections[name], expected[name]); assert.notEqual(value.sections[name].buffer, expected[name].buffer); }
  assert.notEqual(value.sections.scratch.buffer, value.sections.relief.buffer);
});

test('tampered payloads, padding, truncation, schema, capture point and overlapping/duplicate tables reject', async () => {
  const bytes = await encodeSolarLeafWorkload({ metadata: metadata(), sections: sections() }), table = parse(bytes).sections;
  const payload = bytes.slice(); payload[table[0].offset] ^= 1; await assert.rejects(decodeSolarLeafWorkload(payload), /SHA-256/);
  const padding = bytes.slice(); padding[table[0].offset + table[0].length] = 1;
  await assert.rejects(decodeSolarLeafWorkload(padding), /padding/);
  await assert.rejects(decodeSolarLeafWorkload(bytes.subarray(0, -1)), /extent/);
  const wrongMagic = bytes.slice(); wrongMagic[0] = 0; await assert.rejects(decodeSolarLeafWorkload(wrongMagic), /magic/);
  for (const mutate of [e => { e.schema = 2; }, e => { e.version = 2; },
    e => { e.capturePoint = 'after-specularLightinX'; },
    e => { e.sections[1].offset = e.sections[0].offset; },
    e => { e.sections[2].name = 'lighting'; }]) {
    await assert.rejects(decodeSolarLeafWorkload(rewrite(bytes, mutate)));
  }
});

test('byte subviews and Buffer inputs are copied without retaining larger backing stores', async () => {
  const input = sections(), backing = Buffer.from([99, 10, 11, 12, 88]);
  input.scratch = backing.subarray(1, 4);
  const encoding = encodeSolarLeafWorkload({ metadata: metadata(), sections: input });
  backing.fill(0); const encoded = await encoding;
  const padded = new Uint8Array(encoded.length + 9); padded.set(encoded, 5);
  const decoding = decodeSolarLeafWorkload(padded.subarray(5, 5 + encoded.length)); padded.fill(0);
  const value = await decoding;
  assert.deepEqual(Array.from(value.sections.scratch), [10, 11, 12]);
  assert.equal(value.sections.scratch.byteOffset, 0); assert.equal(value.sections.scratch.buffer.byteLength, 3);
});

test('metadata accessors/prototype collisions/undefined/complexity and section budgets reject', async () => {
  for (const bad of [{}, { capturePoint: 'after-specularExpand' }, { ...metadata(), schema: 1 },
    { ...metadata(), sections: [] }, { ...metadata(), x: undefined }, { ...metadata(), x: NaN },
    { ...metadata(), x: new Date() }, { ...metadata(), x: new Array(2) },
    { ...metadata(), x: JSON.parse('{"__proto__":0}') }, { ...metadata(), x: { constructor: 1 } },
    { ...metadata(), x: 'a'.repeat(65536) }, Object.defineProperty(metadata(), 'getter', { get() { assert.fail('accessor executed'); }, enumerable: true })]) {
    await assert.rejects(encodeSolarLeafWorkload({ metadata: bad, sections: sections() }));
  }
  for (const [name, length] of [['scratch', 32 * 1024 ** 2 + 1], ['relief', 80 * 1024 ** 2 + 1],
    ['uniforms', 65537], ['tile', 15], ['prepare', 2 * 1024 ** 2 + 1], ['expand', 2 * 1024 ** 2 + 1],
    ['lighting', 2 * 1024 ** 2 + 1], ['solar', 2 * 1024 ** 2 + 1]]) {
    const input = sections(); input[name] = new Uint8Array(length);
    await assert.rejects(encodeSolarLeafWorkload({ metadata: metadata(), sections: input }), /budget/);
  }
  const input = sections(); input.extra = new Uint8Array(1);
  await assert.rejects(encodeSolarLeafWorkload({ metadata: metadata(), sections: input }), /shape/);
  await assert.rejects(decodeSolarLeafWorkload(new Uint8Array(128 * 1024 ** 2 + 1)), /budget/);
});

const { manifest, ray } = await loadRayTransport('specular');
const actual = manifest.buildSpecularTransportWGSL(ray, { maxSpheres: 32, worldGeometry: true,
  globalRelief: true, primaryWater: false, cloudTransport: false }).manifest;
const offset = (type, name) => actual.layouts[type].members.find(m => m.name === name).offset;
function records() {
  const scratch = new Uint8Array(7 * 384), view = new DataView(scratch.buffer), tile = new Uint8Array(16);
  new Uint32Array(tile.buffer).set([100, 200, 7, 1]);
  const set = (index, type, name, value) => {
    const base = type === 'SpecularCompactPixel' ? 0 : type === 'SpecularStageBase' ? 16 : type === 'Hit' ? 240 : 208;
    view.setFloat32(index * 384 + base + offset(type, name), value, true);
  };
  set(0, 'SpecularCompactPixel', 'usePassThrough', 1);
  for (let i = 2; i < 7; i++) set(i, 'SpecularCompactPixel', 'isSpecular', 1);
  for (let i = 3; i < 7; i++) { set(i, 'SpecularStageBase', 'applyReflection', 1); set(i, 'SpecularContinuationLeaf', 'useShaded', 1); }
  set(3, 'Hit', 't', -1); set(3, 'Hit', 'emission', 10); set(3, 'SpecularContinuationLeaf', 'useShaded', 0);
  set(4, 'Hit', 't', 0); set(4, 'Hit', 'emission', 10); set(4, 'SpecularContinuationLeaf', 'useShaded', 0.5);
  set(5, 'Hit', 'emission', 0.002); set(6, 'Hit', 'emission', Math.fround(0.001));
  return { scratch, tile, manifest: actual, set };
}
test('actual dry compact ABI classifications are exclusive, correctly ordered, and preserve every pixel ID', () => {
  const input = records(), summary = summarizeSolarLeafWorkload(input);
  assert.deepEqual(summary.counts, { records: 7, nonSpecular: 1, passThrough: 1, disabledReflection: 1, sky: 1, unshaded: 1, emissive: 1, shadedSurface: 1 });
  assert.deepEqual(summary.categories, ['passThrough', 'nonSpecular', 'disabledReflection', 'sky', 'unshaded', 'emissive', 'shadedSurface']);
  assert.deepEqual(Array.from(summary.pixelIds), [100, 200, 101, 200, 102, 200, 103, 200, 104, 200, 105, 200, 106, 200]);
  assert.match(summary.scope, /insufficient resources/);
  input.scratch.fill(0); input.tile.fill(0); assert.equal(summary.pixelIds[0], 100);
});

test('inactive payload is ignored; active required poison fails and branch ordering ignores unused poison', () => {
  const input = records();
  input.scratch.fill(255, 16, 384); input.scratch.fill(255, 384 + 16, 2 * 384);
  input.scratch.fill(255, 2 * 384 + 208, 3 * 384);
  assert.equal(summarizeSolarLeafWorkload(input).counts.sky, 1);
  input.set(3, 'SpecularContinuationLeaf', 'useShaded', NaN); input.set(3, 'Hit', 'emission', NaN);
  input.set(4, 'Hit', 'emission', NaN);
  assert.equal(summarizeSolarLeafWorkload(input).counts.sky, 1);
  input.set(6, 'Hit', 'normal', NaN);
  assert.throws(() => summarizeSolarLeafWorkload(input), /Nonfinite/);
  const markers = records(); markers.set(0, 'SpecularCompactPixel', 'isSpecular', 1);
  assert.throws(() => summarizeSolarLeafWorkload(markers), /Contradictory/);
});

test('ABI drift, wet manifests, partial scratch and tile coordinate overflow reject', () => {
  for (const mutate of [m => { m.primaryWater = true; }, m => { m.bytesPerPixel = 1024; },
    m => { m.layouts.SpecularContinuationLeaf.members[0].offset = 4; }, m => { m.tileABI.fields.reverse(); }]) {
    const input = records(); input.manifest = structuredClone(actual); mutate(input.manifest);
    assert.throws(() => summarizeSolarLeafWorkload(input));
  }
  const short = records(); short.scratch = short.scratch.subarray(0, -1);
  assert.throws(() => summarizeSolarLeafWorkload(short), /extent/);
  for (const values of [[0, 0, 0, 1], [0, 0, 257, 1], [0xffffffff, 0, 2, 1]]) {
    const input = records(); new Uint32Array(input.tile.buffer).set(values);
    assert.throws(() => summarizeSolarLeafWorkload(input), /extent/);
  }
});

test('classification threshold boundaries match f32 production ordering and local row-major pixels', () => {
  const input = records();
  input.set(0, 'SpecularCompactPixel', 'usePassThrough', 0.5);
  input.set(0, 'SpecularCompactPixel', 'isSpecular', 0.5);
  input.set(0, 'SpecularStageBase', 'applyReflection', 0.5);
  input.set(0, 'Hit', 't', -0);
  input.set(0, 'SpecularContinuationLeaf', 'useShaded', 0.5);
  assert.equal(summarizeSolarLeafWorkload(input).categories[0], 'unshaded');
  const bits = new Uint32Array(new Float32Array([0.001]).buffer); bits[0]++;
  input.set(6, 'Hit', 'emission', new Float32Array(bits.buffer)[0]);
  assert.equal(summarizeSolarLeafWorkload(input).categories[6], 'emissive');
  new Uint32Array(input.tile.buffer).set([10, 20, 2, 2]);
  assert.deepEqual(Array.from(summarizeSolarLeafWorkload(input).pixelIds), [10, 20, 11, 20, 10, 21, 11, 21]);
});
