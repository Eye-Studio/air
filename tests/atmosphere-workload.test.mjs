import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeAtmosphereWorkload as encode, decodeAtmosphereWorkload as decode } from '../tools/candidates/atmosphere-workload.mjs';
import { encodeSolarLeafWorkload, decodeSolarLeafWorkload } from '../tools/candidates/solar-leaf-workload.mjs';

const names = ['scratch', 'tile', 'uniforms', 'relief', 'prepare', 'expand', 'lighting', 'solar'];
const metadata = () => ({ captureSchema: 2, resourceScope: 'atmosphere-body', terrainVersion: 17,
  capturePoint: 'after-specularLighting', frameSerial: 22, source: { mono: true } });
function sections() {
  const result = Object.fromEntries(names.map((name, i) => [name, new Uint8Array(name === 'tile' ? 16 : 8).fill(i)]));
  result.terrain = new Uint8Array(new Uint32Array([0x80000000, 1, 0x80000001, 0x7fc12345]).buffer);
  return result;
}
const view = bytes => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const nested = bytes => bytes.slice(96, 96 + view(bytes).getUint32(16, true));
async function wrap(inner, terrain, terrainVersion = 17) {
  const bytes = new Uint8Array(96 + inner.length + terrain.length), v = view(bytes);
  bytes.set(new TextEncoder().encode('AIRATM01'));
  for (const [at, value] of [[8, 1], [12, bytes.length], [16, inner.length], [20, terrain.length], [24, terrainVersion]]) {
    v.setUint32(at, value, true);
  }
  bytes.set(new Uint8Array(await crypto.subtle.digest('SHA-256', inner)), 32);
  bytes.set(new Uint8Array(await crypto.subtle.digest('SHA-256', terrain)), 64);
  bytes.set(inner, 96); bytes.set(terrain, 96 + inner.length);
  return bytes;
}

test('real codecs roundtrip AIRATM01 and unchanged nested AIRSLF01 with exact raw bits', async () => {
  const meta = metadata(), input = sections(), encoded = await encode({ metadata: meta, sections: input });
  const v = view(encoded), inner = nested(encoded);
  assert.equal(new TextDecoder().decode(encoded.subarray(0, 8)), 'AIRATM01');
  assert.equal(v.getUint32(8, true), 1); assert.equal(v.getUint32(12, true), encoded.length);
  assert.equal(v.getUint32(16, true) % 4, 0); assert.equal(v.getUint32(20, true), input.terrain.length);
  assert.equal(v.getUint32(24, true), 17); assert.equal(v.getUint32(28, true), 0);
  const oldSections = Object.fromEntries(names.map(name => [name, input[name]]));
  assert.deepEqual(inner, await encodeSolarLeafWorkload({ metadata: meta, sections: oldSections }));
  const decoded = await decode(encoded), old = await decodeSolarLeafWorkload(inner);
  assert.equal(decoded.schema, 1); assert.equal(decoded.version, 1);
  assert.equal(decoded.capturePoint, meta.capturePoint); assert.equal(decoded.resourceScope, 'atmosphere-body');
  assert.deepEqual(decoded.metadata, old.metadata); assert.ok(Object.isFrozen(decoded));
  assert.ok(Object.isFrozen(decoded.sections)); assert.ok(Object.isFrozen(decoded.metadata.source));
  for (const name of [...names, 'terrain']) {
    assert.deepEqual(decoded.sections[name], input[name]);
    assert.notEqual(decoded.sections[name].buffer, input[name].buffer);
  }
  assert.deepEqual(Array.from(new Uint32Array(decoded.sections.terrain.buffer)), [0x80000000, 1, 0x80000001, 0x7fc12345]);
  await assert.rejects(decodeSolarLeafWorkload(encoded), /magic/);
  await assert.rejects(decode(inner), /magic/);
});

test('metadata and all nine sections are snapshotted before the first await; decoding also owns storage', async () => {
  const meta = metadata(), input = sections(), expected = Object.fromEntries(Object.entries(input).map(([k, v]) => [k, v.slice()]));
  const encoding = encode({ metadata: meta, sections: input });
  meta.terrainVersion = 99; meta.source.mono = false;
  for (const bytes of Object.values(input)) bytes.fill(0xff);
  const bytes = await encoding;
  const decoding = decode(bytes); bytes.fill(0);
  const result = await decoding;
  assert.equal(result.metadata.terrainVersion, 17); assert.equal(result.metadata.source.mono, true);
  for (const [name, payload] of Object.entries(expected)) assert.deepEqual(result.sections[name], payload);
  result.sections.terrain.fill(9);
  assert.deepEqual(result.sections.scratch, expected.scratch);
});

test('subviews and Buffer inputs do not retain surrounding backing storage', async () => {
  const input = sections(), backing = Buffer.from([99, 1, 2, 3, 4, 88]);
  input.terrain = backing.subarray(1, 5);
  const pending = encode({ metadata: metadata(), sections: input }); backing.fill(0);
  const bytes = await pending, padded = new Uint8Array(bytes.length + 11); padded.set(bytes, 7);
  const decoding = decode(padded.subarray(7, 7 + bytes.length)); padded.fill(0);
  const result = await decoding;
  assert.deepEqual(Array.from(result.sections.terrain), [1, 2, 3, 4]);
  assert.equal(result.sections.terrain.byteOffset, 0); assert.equal(result.sections.terrain.buffer.byteLength, 4);
});

test('magic/version/reserved/extents/alignment/generation and both SHA-256 digests fail closed', async () => {
  const bytes = await encode({ metadata: metadata(), sections: sections() });
  for (const [at, value] of [[8, 2], [12, bytes.length - 4], [16, 15], [16, 19],
    [16, 0xffffffff], [20, 0], [20, 5], [20, 16 * 1024 ** 2 + 4], [24, 18], [28, 1]]) {
    const bad = bytes.slice(); view(bad).setUint32(at, value, true); await assert.rejects(decode(bad));
  }
  for (const at of [0, 32, 64, 96, bytes.length - 1]) {
    const bad = bytes.slice(); bad[at] ^= 1; await assert.rejects(decode(bad));
  }
  await assert.rejects(decode(bytes.subarray(0, -1)));
  const trailing = new Uint8Array(bytes.length + 4); trailing.set(bytes); await assert.rejects(decode(trailing));
});

test('nested metadata/schema guards still apply after valid outer hashes; uint32 generations roundtrip', async () => {
  const input = sections(), legacy = Object.fromEntries(names.map(name => [name, input[name]]));
  for (const meta of [{ ...metadata(), captureSchema: 1 }, { ...metadata(), resourceScope: 'solar' },
    { ...metadata(), terrainVersion: 18 }]) {
    const inner = await encodeSolarLeafWorkload({ metadata: meta, sections: legacy });
    await assert.rejects(decode(await wrap(inner, input.terrain)), /generation|schema/);
  }
  const old = await encodeSolarLeafWorkload({ metadata: { capturePoint: 'after-specularLighting' }, sections: legacy });
  await assert.rejects(decode(await wrap(old, input.terrain)));
  const corrupt = nested(await encode({ metadata: metadata(), sections: input }));
  const length = view(corrupt).getUint32(8, true);
  const json = new TextDecoder().decode(corrupt.subarray(16, 16 + length));
  corrupt.set(new TextEncoder().encode(json.replace('"schema":1', '"schema":2')), 16);
  await assert.rejects(decode(await wrap(corrupt, input.terrain)), /schema/);
  for (const version of [0, 0xffffffff]) {
    const bytes = await encode({ metadata: { ...metadata(), terrainVersion: version }, sections: input });
    assert.equal((await decode(bytes)).metadata.terrainVersion, version);
  }
});

test('bounded plain metadata, terrain/legacy limits, combined budget and shared storage reject', async () => {
  for (const patch of [{ captureSchema: 1 }, { resourceScope: 'other' }, { capturePoint: 'after-specularExpand' },
    { terrainVersion: -1 }, { terrainVersion: 0x100000000 }, { terrainVersion: 1.5 },
    { terrainVersion: '17' }, { x: undefined }, { x: NaN }, { x: new Date() },
    { x: 'a'.repeat(65536) }, { x: JSON.parse('{"__proto__":1}') }]) {
    await assert.rejects(encode({ metadata: { ...metadata(), ...patch }, sections: sections() }));
  }
  for (const size of [0, 3, 5, 16 * 1024 ** 2 + 4]) {
    const input = sections(); input.terrain = new Uint8Array(size);
    await assert.rejects(encode({ metadata: metadata(), sections: input }), /Terrain/);
  }
  const wrong = sections(); wrong.uniforms = new Uint8Array(65537);
  await assert.rejects(encode({ metadata: metadata(), sections: wrong }), /budget/);
  const large = new Uint8Array(80 * 1024 ** 2), over = sections();
  over.relief = large; over.scratch = large.subarray(0, 32 * 1024 ** 2); over.terrain = large.subarray(0, 16 * 1024 ** 2);
  await assert.rejects(encode({ metadata: metadata(), sections: over }), /total budget/);
  if (typeof SharedArrayBuffer !== 'undefined') {
    for (const name of [...names, 'terrain']) {
      const input = sections(); input[name] = new Uint8Array(new SharedArrayBuffer(name === 'tile' ? 16 : 4));
      await assert.rejects(encode({ metadata: metadata(), sections: input }), /Shared/);
    }
    await assert.rejects(decode(new Uint8Array(new SharedArrayBuffer(128))), /Shared/);
  }
});

test('own-data access rejects accessors without execution; old codec continues accepting ordinary schema1 metadata', async () => {
  let reads = 0;
  const getter = (object, key) => Object.defineProperty(object, key, { enumerable: true, configurable: true,
    get() { reads++; throw Error('Getter executed'); } });
  for (const target of ['request', 'metadata', 'nested', 'terrain', 'legacy']) {
    const request = { metadata: metadata(), sections: sections() };
    if (target === 'request') getter(request, 'metadata');
    if (target === 'metadata') getter(request.metadata, 'terrainVersion');
    if (target === 'nested') getter(request.metadata.source, 'mono');
    if (target === 'terrain') getter(request.sections, 'terrain');
    if (target === 'legacy') getter(request.sections, 'scratch');
    await assert.rejects(encode(request), TypeError);
  }
  assert.equal(reads, 0);
  const input = sections(); delete input.terrain;
  const ordinary = await encodeSolarLeafWorkload({ metadata: { capturePoint: 'after-specularLighting' }, sections: input });
  assert.equal((await decodeSolarLeafWorkload(ordinary)).schema, 1);
  await assert.rejects(encode({ metadata: metadata(), sections: input }), /shape/);
  const inherited = Object.create({ terrain: new Uint8Array(4) }); Object.assign(inherited, input);
  await assert.rejects(encode({ metadata: metadata(), sections: inherited }), /shape/);
});
