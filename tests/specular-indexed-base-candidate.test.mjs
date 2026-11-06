import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { indexedSpecularBase, transformCapture } from '../tools/specular-indexed-base-candidate.mjs';

// Source/framing gates only; this research candidate has no GPU acceptance here.
const { builder, manifest, ray } = await loadRayTransport('specular');
const build = options => manifest.buildSpecularTransportWGSL(ray, { maxSpheres: 32, ...options });
const clone = value => JSON.parse(JSON.stringify(value));
const expandFile = 'specular-expand.wgsl';
const dry = build({ primaryWater: false });
const expand = dry.files[expandFile];

function replaceOnce(source, before, after) {
  assert.equal(source.split(before).length - 1, 1, before);
  return source.replace(before, after);
}

function expectedExpand(code) {
  const originalMain = builder.functionRange(code, 'specularMain').text;
  let main = replaceOnce(originalMain,
    '  let base = specularStageRecords[recordIndex].base;',
    ['reflOrigin', 'reflDir', 'useShaded'].map(field =>
      `  let ${field} = specularStageRecords[recordIndex].base.${field};`).join('\n'));
  for (const field of ['reflOrigin', 'reflDir', 'useShaded']) {
    // Restrict substitutions to uses, not the storage paths just introduced.
    main = main.replaceAll(`(base.${field}`, `(${field}`)
      .replaceAll(`, base.${field}`, `, ${field}`)
      .replaceAll(`= base.${field};`, `= ${field};`);
  }
  return replaceOnce(code, originalMain, main);
}

for (const pruneStageFunctions of [false, true]) {
  test(`canonical dry Expand: exact entry-only field substitution, prune=${pruneStageFunctions}`, () => {
    const graph = build({ primaryWater: false, pruneStageFunctions });
    const before = clone(graph);
    const code = graph.files[expandFile];
    const actual = indexedSpecularBase(code);
    assert.equal(actual, expectedExpand(code));
    const oldMain = builder.functionRange(code, 'specularMain').text;
    const newMain = builder.functionRange(actual, 'specularMain').text;
    assert.notEqual(newMain, oldMain);
    assert.equal(code.replace(oldMain, ''), actual.replace(newMain, ''), 'all non-entry bytes');
    for (const [, name] of code.matchAll(/\bfn\s+(\w+)\s*\(/g)) {
      if (name !== 'specularMain') {
        assert.equal(builder.functionRange(actual, name).text, builder.functionRange(code, name).text, name);
      }
    }
    assert.deepEqual(clone(graph), before, 'canonical graph is not mutated');
  });
}

test('source transform rejects wet/default, duplicate, absent and already transformed entries', () => {
  for (const code of [build({ primaryWater: true }).files[expandFile], build({}).files[expandFile],
    expand + '\n' + expand, indexedSpecularBase(expand), '', null, undefined,
    dry.files['specular-prepare.wgsl']]) {
    assert.throws(() => indexedSpecularBase(code), /Expected one canonical dry compact Specular Expand entry/);
  }
});

function metadata() {
  return {
    transport: { plan: { recordStride: 384, tile: [7, 3], sentinel: 'keep' }, custom: [null, false, 17] },
    manifest: {
      stages: Object.entries(dry.files).map(([file, code], index) => ({
        id: file === expandFile ? 'specularExpand' : `other-${index}`,
        file, code, entryPoint: 'specularMain', workgroups: [2, 3, 1], extra: { index },
      })),
      extra: { binding: 0, flags: [true, false] },
    },
    unknown: { text: 'metadata survives', nested: [{ value: 0.125 }] },
  };
}

function frame(meta = metadata(), payload = Buffer.from([0, 255, 128, 1, 0, 13, 10])) {
  const json = Buffer.from(JSON.stringify(meta));
  const header = Buffer.alloc(16);
  header.write('AIRSPC01');
  header.writeUInt32LE(json.length, 8);
  header.writeUInt32LE(payload.length, 12);
  return Buffer.concat([header, json, payload]);
}

for (const payload of [Buffer.alloc(0), Buffer.from([0, 255, 128, 1, 0, 13, 10]),
  Buffer.from(Array.from({ length: 256 }, (_, i) => i))]) {
  test(`capture preserves all other metadata and exact ${payload.length}-byte payload`, () => {
    const meta = metadata();
    const input = frame(meta, payload);
    const saved = Buffer.from(input);
    const output = transformCapture(input);
    assert.deepEqual(input, saved, 'input capture is immutable');
    assert.equal(output.subarray(0, 8).toString(), 'AIRSPC01');
    const jsonLength = output.readUInt32LE(8);
    assert.equal(output.readUInt32LE(12), payload.length);
    assert.equal(output.length, 16 + jsonLength + payload.length);
    const actual = JSON.parse(output.subarray(16, 16 + jsonLength));
    const expected = clone(meta);
    expected.manifest.stages.find(stage => stage.id === 'specularExpand').code = expectedExpand(expand);
    assert.deepEqual(actual, expected, 'only targeted Expand code changes');
    assert.deepEqual(output.subarray(16 + jsonLength), payload, 'binary payload, no alignment/padding');
    assert.throws(() => transformCapture(output), /Expected one canonical dry compact Specular Expand entry/);
  });
}

test('capture rejects short/wrong magic and invalid extents', () => {
  const valid = frame();
  const magic = Buffer.from(valid);
  magic[0] ^= 1;
  for (const input of [Buffer.alloc(0), valid.subarray(0, 15), magic]) {
    assert.throws(() => transformCapture(input), /Capture framing/);
  }
  const oversized = Buffer.from(valid);
  oversized.writeUInt32LE(16 * 1024 * 1024 + 1, 8);
  const wrongPayload = Buffer.from(valid);
  wrongPayload.writeUInt32LE(valid.readUInt32LE(12) + 1, 12);
  const wrongJson = Buffer.from(valid);
  wrongJson.writeUInt32LE(valid.readUInt32LE(8) - 1, 8);
  for (const input of [valid.subarray(0, valid.length - 1), Buffer.concat([valid, Buffer.of(0)]),
    oversized, wrongPayload, wrongJson]) {
    assert.throws(() => transformCapture(input), /Capture extent/);
  }
});

test('capture rejects wrong/missing ABI and missing/duplicate Expand stage', () => {
  for (const stride of [1024, 1104, '384', 0, undefined]) {
    const meta = metadata();
    meta.transport.plan.recordStride = stride;
    assert.throws(() => transformCapture(frame(meta)), /Expected dry Specular ABI/);
  }
  const noTransport = metadata();
  delete noTransport.transport;
  assert.throws(() => transformCapture(frame(noTransport)), /Expected dry Specular ABI/);
  for (const mutation of [
    meta => { delete meta.manifest; },
    meta => { delete meta.manifest.stages; },
    meta => { meta.manifest.stages = meta.manifest.stages.filter(stage => stage.id !== 'specularExpand'); },
    meta => { meta.manifest.stages.push(clone(meta.manifest.stages.find(stage => stage.id === 'specularExpand'))); },
  ]) {
    const meta = metadata();
    mutation(meta);
    assert.throws(() => transformCapture(frame(meta)), /Expand identity/);
  }
});
