import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { buildPointFineDomainFixture } from '../tools/point-fine-domain-fixture.mjs';
import { transformPointFineCapture, acceptedCaptureUniformLayout } from '../tools/point-fine-capture-candidate.mjs';
import { reconstructCapturedFineRelief } from '../tools/captured-fine-relief.mjs';
import { appendPointFineTraceDomain } from '../engine/terrain/point-fine-trace-domain.mjs';

// CPU source/framing tests, not a complete replay resource set or GPU acceptance.
const h = await loadRayTransport('specular');
const fixture = buildPointFineDomainFixture();
const packet = fixture.cases.find(c => c.id === 'A-legacy').packet;
const d = packet[15], count = packet.length;
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const clone = value => JSON.parse(JSON.stringify(value));
const ids = ['specularPrepare', 'specularExpand', 'specularLighting', 'specularSolarLighting', 'specularCompose'];
const route = '      let domain = pointFineParentTraceDomain(pos, d, distance);\n'
  + '      if (domain.w > 0.5) { return vec4f(domain.xyz, 0.0); }\n';
const build = (directional = false, fused = false) => h.manifest.buildSpecularTransportWGSL(h.ray, {
  maxSpheres: 32, primaryWater: false, worldGeometry: true, globalRelief: true,
  cloudTransport: false, reliefDirectionalBounds: directional, solarParentDirectionalBounds: directional,
  ...(fused ? { reliefSourceCapability: 'single-point-v3', pointSampleFusion: true } : {}),
});
const plain = build();

function encode(meta, payload) {
  const json = Buffer.from(JSON.stringify(meta)), header = Buffer.alloc(16);
  header.write('AIRSPC01'); header.writeUInt32LE(json.length, 8); header.writeUInt32LE(payload.length, 12);
  return Buffer.concat([header, json, payload]);
}
function decode(bytes) {
  const length = bytes.readUInt32LE(8);
  return { meta: JSON.parse(bytes.subarray(16, 16 + length)), payload: bytes.subarray(16 + length) };
}
function capture(graph = plain, { uniformVec4Count = 33 } = {}) {
  const uniformBytes = uniformVec4Count * 16, reliefOffset = uniformBytes + 16;
  const allocationBytes = packet.byteLength + 64 + 32;
  const guardOffset = reliefOffset + allocationBytes;
  const payload = Buffer.alloc(guardOffset + 32, 0x5a);
  payload.fill(0, 0, uniformBytes);
  payload.writeFloatLE(fixture.radius, 22 * 16 + 4);
  const words = new Uint32Array(packet.buffer, packet.byteOffset, packet.length);
  for (let i = 0; i < words.length; i++) payload.writeUInt32LE(words[i], reliefOffset + i * 4);
  const resource = (id, offset, size) => ({ id, descriptor: { kind: 'buffer', offset: 0, size },
    parts: [{ offset, byteLength: size }] });
  const meta = {
    schemaVersion: 1, kind: 'single-frame-specular-capture', validationErrors: [],
    targetGeneration: 37, frame: { serial: 217, viewWidth: 1, viewHeight: 1, viewSlot: 0 },
    transport: { plan: { recordStride: 384, capacity: 1, sentinel: [false, null, 17] } },
    inputs: [resource('group0:0', 0, uniformBytes), resource('group0:18', reliefOffset, allocationBytes),
      resource('group1:3', guardOffset, 16)],
    output: [resource('group1:9', guardOffset + 16, 16)],
    manifest: { sentinel: 'retain manifest', stages: Object.entries(graph.files).map(([file, code], i) => ({
      id: ids[i], file, code, entryPoint: graph.manifest.entryPoint,
      bindGroups: [{ entries: [{ binding: 18, visibility: 4, buffer: { type: 'read-only-storage' } }] }],
      extra: { index: i, keep: true },
    })) },
    unknown: { keep: [1, 'two', { three: null }] },
  };
  return { meta, payload, reliefOffset, allocationBytes };
}
function rejected(mutate, pattern, graph = plain) {
  const c = capture(graph); mutate(c);
  const bytes = encode(c.meta, c.payload), before = Buffer.from(bytes);
  assert.throws(() => transformPointFineCapture(bytes, h.builder.functionRange), pattern);
  assert.deepEqual(bytes, before, 'rejected input remains immutable');
}

for (const directional of [false, true]) for (const fused of [false, true]) {
  test(`only authorized payload words/stage source change: directional=${directional}, fused=${fused}`, () => {
    const c = capture(build(directional, fused)), input = encode(c.meta, c.payload), saved = Buffer.from(input);
    const { bytes, receipt } = transformPointFineCapture(input, h.builder.functionRange);
    const actual = decode(bytes), expectedMeta = clone(c.meta);
    assert.deepEqual(input, saved);
    assert.equal(bytes.subarray(0, 8).toString(), 'AIRSPC01');
    assert.equal(bytes.readUInt32LE(12), c.payload.length);
    assert.equal(bytes.length, 16 + bytes.readUInt32LE(8) + c.payload.length);
    const changed = [];
    for (let i = 0; i < ids.length; i++) {
      const before = c.meta.manifest.stages[i].code, after = actual.meta.manifest.stages[i].code;
      if (!before.includes('fn globalReliefTraceSample(')) {
        assert.equal(after, before); continue;
      }
      changed.push(ids[i]);
      assert.match(after, /fn pointFineParentTraceDomain\(/);
      const oldTrace = h.builder.functionRange(before, 'globalReliefTraceSample').text;
      const newTrace = h.builder.functionRange(after, 'globalReliefTraceSample').text;
      assert.equal(newTrace.split(route).length - 1, fused ? 2 : 1);
      assert.equal(newTrace.split(route).join(''), oldTrace, 'entire original fallback retained');
      for (const [, name] of before.matchAll(/\bfn\s+(\w+)\s*\(/g)) {
        if (name !== 'globalReliefTraceSample') {
          assert.equal(h.builder.functionRange(after, name).text, h.builder.functionRange(before, name).text, name);
        }
      }
      if (directional && ['specularExpand', 'specularSolarLighting'].includes(ids[i])) {
        assert.match(oldTrace, /parentERPDirectionalTrace/);
      }
      expectedMeta.manifest.stages[i].code = after;
    }
    assert.ok(changed.includes('specularExpand') && changed.includes('specularSolarLighting'));
    assert.deepEqual(actual.meta, expectedMeta, 'no non-code metadata changes');
    const fine = reconstructCapturedFineRelief(packet, { radius: fixture.radius });
    const extended = appendPointFineTraceDomain(packet, fine, { radius: fixture.radius });
    const expectedPayload = Buffer.from(c.payload);
    expectedPayload.writeFloatLE(extended[d + 37], c.reliefOffset + (d + 37) * 4);
    for (let i = count; i < extended.length; i++) expectedPayload.writeFloatLE(extended[i], c.reliefOffset + i * 4);
    assert.deepEqual(actual.payload, expectedPayload, 'only descriptor37 and 16 tail words may change');
    assert.deepEqual(receipt.payloadWrites, [[c.reliefOffset + (d + 37) * 4, 4], [c.reliefOffset + count * 4, 64]]);
    assert.equal(receipt.originalCaptureSha256, sha(input));
    assert.equal(receipt.candidateCaptureSha256, sha(bytes));
    assert.deepEqual(receipt.changedStages.map(s => s.id), changed);
    assert.equal(receipt.logicalFloatCount, count);
    assert.equal(receipt.allocationBytes, c.allocationBytes);
    assert.equal(receipt.status, 'RESEARCH_ONLY_NOT_ACTIVATED');
    assert.throws(() => transformPointFineCapture(bytes, h.builder.functionRange), /reserved metadata unsupported|Fresh point fine trace source/);
  });
}

test('malformed framing and JSON reject without mutating input', () => {
  const c = capture(), valid = encode(c.meta, c.payload), magic = Buffer.from(valid);
  magic[0] ^= 1;
  for (const input of [null, new Uint8Array(valid), Buffer.alloc(0), valid.subarray(0, 15), magic]) {
    assert.throws(() => transformPointFineCapture(input, h.builder.functionRange), /Capture framing/);
  }
  for (const input of [valid.subarray(0, -1), Buffer.concat([valid, Buffer.of(0)]),
    ...[8, 12].map(offset => { const b = Buffer.from(valid); b.writeUInt32LE(0xffffffff, offset); return b; })]) {
    assert.throws(() => transformPointFineCapture(input, h.builder.functionRange), /Capture extent/);
  }
  const invalidJson = Buffer.from(valid); invalidJson[16] = 0xff;
  assert.throws(() => transformPointFineCapture(invalidJson, h.builder.functionRange), SyntaxError);
});

test('resource uniqueness, extents and input/output write aliases fail closed', () => {
  for (const id of ['group0:0', 'group0:18']) {
    rejected(c => c.meta.inputs.push(clone(c.meta.inputs.find(r => r.id === id))), /Unique/);
    rejected(c => { c.meta.inputs = c.meta.inputs.filter(r => r.id !== id); }, /Unique/);
  }
  for (const mutation of [
    c => { c.meta.inputs[1].descriptor.offset = 4; },
    c => { c.meta.inputs[1].descriptor.size -= 4; },
    c => { c.meta.inputs[1].parts[0].offset = c.payload.length; },
    c => { c.meta.inputs[1].parts.push(clone(c.meta.inputs[1].parts[0])); },
  ]) rejected(mutation, /Buffer extent/);
  for (const output of [false, true]) for (const offset of [(d + 37) * 4, count * 4]) {
    rejected(c => {
      const alias = { id: 'group1:7', descriptor: { kind: 'buffer', offset: 0, size: 4 },
        parts: [{ offset: c.reliefOffset + offset, byteLength: 4 }] };
      (output ? c.meta.output : c.meta.inputs).push(alias);
    }, /aliases another captured resource/);
  }
});

test('schema, required stages, dry stride, full uniform ABI and radius reject on drift', () => {
  for (const mutation of [
    c => { c.meta.schemaVersion = 2; }, c => { c.meta.validationErrors.push('GPU error'); },
    c => { c.meta.transport.plan.recordStride = 1104; },
    c => { c.meta.transport.plan.recordStride = '384'; },
  ]) rejected(mutation, /Expected valid dry Specular capture/);
  for (const mutation of [
    c => { c.meta.manifest.stages.pop(); },
    c => { c.meta.manifest.stages[1].id = ids[0]; },
    c => { c.meta.manifest.stages[1].id = 'unknown'; },
  ]) rejected(mutation, /Specular stage identity/);
  for (const mutation of [
    c => { c.meta.manifest.stages[0].code = c.meta.manifest.stages[0].code.replace('characterParams: vec4f', 'characterParams: vec3f'); },
    c => { c.meta.inputs[0].descriptor.size -= 16; c.meta.inputs[0].parts[0].byteLength -= 16; },
    c => { c.meta.manifest.stages[1].code = c.meta.manifest.stages[1].code.replace('return u.characterParams.y;', 'return u.characterParams.x;'); },
  ]) rejected(mutation, /Captured uniform ABI/);
  for (const radius of [NaN, Infinity, 99999]) {
    rejected(c => c.payload.writeFloatLE(radius, 22 * 16 + 4), /Captured radius/);
  }
});

test('logical shape, trailer capacity and previously authorized tails reject', () => {
  for (const [word, value, pattern] of [[0, 4, /Single point capture/], [15, 1e9, /descriptor extent/],
    [d + 11, 1026, /Point dimensions/], [d + 37, count, /reserved metadata unsupported/],
    [d + 3, 1.01, /owning bounds mismatch/]]) {
    rejected(c => c.payload.writeFloatLE(value, c.reliefOffset + word * 4), pattern);
  }
  rejected(c => {
    const size = packet.byteLength + 60;
    c.meta.inputs[1].descriptor.size = size; c.meta.inputs[1].parts[0].byteLength = size;
  }, /no trailer capacity/);
  rejected(c => {
    c.meta.manifest.stages[1].code = c.meta.manifest.stages[1].code.replace(
      'fn globalReliefTraceSample(', 'fn renamedTraceSample(');
  }, /Actual body\/solar callers required/);
});

test('partial directional branch drift and already transformed source fail closed', () => {
  for (const fused of [false, true]) {
    rejected(c => {
      const stage = c.meta.manifest.stages[1];
      const trace = h.builder.functionRange(stage.code, 'globalReliefTraceSample').text;
      assert.match(trace, /let localERP = parentERPDirectionalTrace\(/);
      stage.code = stage.code.replace(trace, trace.replace('let localERP = parentERPDirectionalTrace(',
        'let localERP = changedParentERPDirectionalTrace('));
    }, /Point fine trace parent branch drift/, build(true, fused));
  }
  const c = capture(), transformed = transformPointFineCapture(encode(c.meta, c.payload), h.builder.functionRange);
  const changedSource = decode(transformed.bytes).meta.manifest.stages[1].code;
  rejected(fresh => { fresh.meta.manifest.stages[1].code = changedSource; }, /Fresh point fine trace source required/);
});

test('Expand-only uniform layout drift rejects despite unchanged first-stage ABI', () => {
  rejected(c => {
    const stage = c.meta.manifest.stages.find(s => s.id === 'specularExpand');
    const layout = stage.code.match(/struct FrameUniforms\s*\{[\s\S]*?\};/)[0];
    const changed = layout.replace('characterShadow: vec4f', 'temporaryField: vec4f')
      .replace('characterParams: vec4f', 'characterShadow: vec4f')
      .replace('temporaryField: vec4f', 'characterParams: vec4f');
    assert.notEqual(changed, layout);
    stage.code = stage.code.replace(layout, changed);
    assert.match(c.meta.manifest.stages[0].code, /characterShadow: vec4f,\s*characterParams: vec4f/);
    assert.match(stage.code, /fn uGravityBodyRadius\(\) -> f32 \{ return u\.characterParams\.y; \}/);
  }, /uniform ABI/i);
});

test('duplicate output relief ID cannot bypass candidate-write alias rejection', () => {
  for (const offset of [(d + 37) * 4, count * 4]) {
    rejected(c => {
      c.meta.output.push({ id: 'group0:18', descriptor: { kind: 'buffer', offset: 0, size: 4 },
        parts: [{ offset: c.reliefOffset + offset, byteLength: 4 }] });
    }, /duplicate|unique|alias/i);
  }
});

test('capture defaults to 33 vec4 uniform buffer matching generated WGSL', () => {
  const c = capture();
  assert.equal(c.meta.inputs.find(r => r.id === 'group0:0').parts[0].byteLength, 33 * 16);
  const bytes = encode(c.meta, c.payload);
  const { bytes: transformed } = transformPointFineCapture(bytes, h.builder.functionRange);
  assert.equal(transformed.readUInt32LE(12), c.payload.length);
});

test('capture uniform ABI accepts legacy 31 vec4 and exact 33 vec4 BMNG suffix only', () => {
  const parseLayout = code => code.match(/struct FrameUniforms\s*\{([\s\S]*?)\};/)?.[1]
    ?.replace(/\/\/[^\n]*/g, '').split(',').map(s => s.trim()).filter(Boolean) ?? [];
  const headerSrc = readFileSync(fileURLToPath(new URL('../shaders/webgpu/ray-header.js', import.meta.url)), 'utf8');
  const currentFields = parseLayout(headerSrc);
  const fiveStageLayouts = fields => ids.map(() => fields);
  assert.equal(currentFields.length, 33);
  assert.equal(currentFields[22], 'characterParams: vec4f');
  const legacyFields = currentFields.slice(0, 31);
  assert.ok(acceptedCaptureUniformLayout(legacyFields, { size: 31 * 16 }, fiveStageLayouts(legacyFields)));
  assert.ok(acceptedCaptureUniformLayout(currentFields, { size: 33 * 16 }, fiveStageLayouts(currentFields)));
  assert.equal(acceptedCaptureUniformLayout(
    [...legacyFields, 'eyeProjectionTangents: vec4f', 'bmngTerrainSecondaryBounds: vec4f'],
    { size: 33 * 16 }, fiveStageLayouts(currentFields)), false);
  assert.equal(acceptedCaptureUniformLayout(currentFields, { size: 32 * 16 }, fiveStageLayouts(currentFields)), false);
  const legacyCapture = capture(plain, { uniformVec4Count: 31 });
  assert.equal(legacyCapture.meta.inputs[0].parts[0].byteLength, 31 * 16);
  const legacyLayout = parseLayout(legacyCapture.meta.manifest.stages[0].code);
  assert.equal(legacyLayout.length, 33);
  const legacyFieldsOnly = legacyLayout.slice(0, 31);
  assert.ok(acceptedCaptureUniformLayout(legacyFieldsOnly, { size: 31 * 16 }, fiveStageLayouts(legacyFieldsOnly)));
});
