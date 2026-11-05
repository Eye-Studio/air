import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { deriveSceneAbi } from '../native/tools/scene-abi.mjs';
import { specularCaptureBlob } from '../rhi/specular-capture-file.mjs';
import { inspectCharacterSpecularCapture, inventoryCharacterSpecularCapture } from '../tools/inspect-character-specular-capture.mjs';

const context = { window: {} };
vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/ray-header.js', import.meta.url), 'utf8'), context);
const header = context.window.EngineShaderChunks.webgpuRay.createRayHeaderWGSL(4);
const layout = deriveSceneAbi(header).structs.FrameUniforms;
const offset = (name, lane) => layout.members.find(m => m.name === name).offsetBytes + lane * 4;
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const buffer = (id, bytes, bindingOffset = 0) => ({ id,
  descriptor: { kind: 'buffer', offset: bindingOffset, size: bytes.byteLength }, parts: [{ bytes }] });
const entry = (binding, type, options) => ({ binding, visibility: 4, [type]: options });
function fixture({ visible = 0, legacy = 0, count = 0, base = 0, storage = true } = {}) {
  // Deliberately unaligned CPU views and nonzero GPU binding offsets are independent.
  const uniforms = new Uint8Array(new ArrayBuffer(layout.sizeBytes + 13), 9, layout.sizeBytes);
  const u = new DataView(uniforms.buffer, uniforms.byteOffset, uniforms.byteLength);
  for (const [name, lane, value] of [['cameraUp', 3, visible], ['characterParams', 0, legacy],
    ['labMaterialParams', 2, count], ['labMaterialParams', 3, base]]) u.setFloat32(offset(name, lane), value, true);
  const chars = new Uint8Array(new ArrayBuffer(1037), 5, 1024);
  const params = new Uint8Array(16); new DataView(params.buffer).setUint32(8, 1, true);
  new DataView(params.buffer).setUint32(12, 1, true);
  const output = [{ id: 'group1:9', descriptor: { kind: 'texture', width: 1, height: 1,
    layers: 1, mipLevelCount: 1, format: 'rgba16float' },
  parts: [{ mip: 0, layer: 0, width: 1, height: 1, bytes: new Uint8Array(8) }] }];
  const group0 = [entry(0, 'buffer', { type: 'uniform' }), entry(2, 'sampler', {})];
  if (storage) group0.push(entry(7, 'buffer', { type: 'read-only-storage' }));
  const stage = { id: 'expand', code: header, entryPoint: 'main', readonly: false, workgroupsZ: 1,
    bindGroups: [{ entries: group0 }, { entries: [entry(9, 'storageTexture', { format: 'rgba16float' })] },
      { entries: [entry(0, 'buffer', { type: 'storage' }),
        entry(1, 'buffer', { type: 'uniform', hasDynamicOffset: true })] }] };
  return { schemaVersion: 1, kind: 'single-frame-specular-capture', targetGeneration: 1, validationErrors: [],
    frame: { serial: 1, viewSlot: 0, viewWidth: 1, viewHeight: 1, viewOffsetX: 0, targetWidth: 1, targetHeight: 1 },
    inputs: [buffer('group0:0', uniforms, 256), ...(storage ? [buffer('group0:7', chars, 128)] : []),
      buffer('group2:0', new Uint8Array(32)), buffer('group2:1', params)], output,
    sampler: { id: 'group0:2', descriptor: {} }, views: [{ id: 'group1:9', descriptor: {} }],
    manifest: { schemaVersion: 1, recordStride: 32, stages: [stage] },
    transport: { passGrouping: 'grouped', schedule: [{ id: 'expand', readonly: false, depth: 1 }],
      plan: { width: 1, height: 1, offsetX: 0, targetWidth: 1, targetHeight: 1, recordStride: 32,
        capacity: 1, scratchBytes: 32, parameterStride: 16, parameterBytes: 16,
        tiles: [{ x: 0, y: 0, width: 1, height: 1, workgroupsX: 1, workgroupsY: 1, dynamicOffset: 0 }] } } };
}
function packet(c) {
  const bytes = c.inputs.find(r => r.id === 'group0:7').parts[0].bytes;
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}
function oneTriangle() {
  const c = fixture({ visible: 1, legacy: 1, count: -1, base: 40 });
  const v = packet(c);
  v.setFloat32((32 + 3) * 4, 1, true);
  v.setFloat32((32 + 7) * 4, 0, true);
  return c;
}

test('absent character flags and optional absent storage are distinct from malformed metadata', () => {
  const r = inventoryCharacterSpecularCapture(fixture({ storage: false }));
  assert.equal(r.characterPrimaryVisible, false);
  assert.equal(r.legacyTriCount, 0);
  assert.equal(r.shadowBvh.nodeCount, 0);
  assert.equal(r.resources.character, null);
  assert.match(r.limits, /not runtime reachability/);
});

test('present flags derive actual packet bases and hash only bound CPU view bytes', async () => {
  const c = oneTriangle(), r = inventoryCharacterSpecularCapture(c);
  assert.equal(r.characterPrimaryVisible, true);
  assert.equal(r.legacyTriCount, 1);
  assert.deepEqual(r.shadowBvh, { nodeCount: 1, nodeBaseFloats: 32, triangleBaseFloats: 40, triCount: 1 });
  assert.equal(r.resources.character.boundBytes, 1024);
  assert.equal(r.resources.character.bindingOffsetBytes, 128);
  assert.equal(r.resources.character.sha256, sha(c.inputs[1].parts[0].bytes));
  assert.equal(r.resources.uniform.bindingOffsetBytes, 256);
  assert.equal(r.resources.uniform.sha256, sha(c.inputs[0].parts[0].bytes));
  assert.equal(r.uniformOffsetsBytes['cameraUp.w'], offset('cameraUp', 3));
  const bytes = new Uint8Array(await specularCaptureBlob(c).arrayBuffer());
  const wrapped = new Uint8Array(bytes.length + 17); wrapped.set(bytes, 7);
  const decoded = inspectCharacterSpecularCapture(wrapped.subarray(7, 7 + bytes.length));
  assert.deepEqual(decoded.shadowBvh, r.shadowBvh);
  assert.deepEqual(decoded.resources, r.resources);
  assert.equal(decoded.fileSha256, sha(bytes));
});

test('static stage declarations ignore nested comments and do not assert execution', () => {
  const c = fixture();
  c.manifest.stages[0].code += '\n/* outer /* fn traceCharacter() {} */ fn characterBvhHit() {} */\n'
    + '// fn characterBvhQuery() {}\nfn characterShadowBlocked() -> bool { return false; }';
  const r = inventoryCharacterSpecularCapture(c).stages[0].staticFunctionDeclarations;
  assert.equal(r.uCharacterPrimaryVisible, true);
  assert.equal(r.traceCharacter, false);
  assert.equal(r.characterBvhHit, false);
  assert.equal(r.characterBvhQuery, false);
  assert.equal(r.characterShadowBlocked, true);
});

for (const [name, options] of [
  ['NaN visibility', { visible: NaN }], ['fractional visibility', { visible: 0.75 }],
  ['nonbinary visibility', { visible: 2 }], ['infinite count', { count: Infinity }],
  ['fractional count', { count: -1.5 }], ['fractional base', { base: 1.5 }],
  ['negative base', { base: -1 }], ['negative legacy', { legacy: -1 }],
  ['fractional legacy', { legacy: 0.5 }], ['legacy overrun', { legacy: 17 }],
  ['capsule overrun', { count: 1, base: 252 }], ['BVH underflow', { count: -1, base: 4 }],
  ['BVH overrun', { count: -1, base: 248 }], ['even nodes', { count: -2, base: 40 }],
]) test(`rejects ${name}`, () => assert.throws(() => inventoryCharacterSpecularCapture(fixture(options)), /Character inventory:/));

for (const [name, word, value] of [['NaN escape', 35, NaN], ['backward escape', 35, 0],
  ['fractional leaf', 39, 0.5], ['missing leaf', 39, -1], ['leaf overrun', 39, 1],
  ['nonfinite bounds', 32, Infinity]]) test(`rejects packet ${name}`, () => {
  const c = oneTriangle(); packet(c).setFloat32(word * 4, value, true);
  assert.throws(() => inventoryCharacterSpecularCapture(c), /BVH/);
});

test('uniform offsets follow captured shared layout rather than fixed numeric positions', () => {
  const c = fixture();
  c.manifest.stages[0].code = header.replace('struct FrameUniforms {', 'struct FrameUniforms {\n extra: vec4f,');
  const old = c.inputs[0].parts[0].bytes, bytes = new Uint8Array(old.length + 16);
  bytes.set(old, 16);
  new DataView(bytes.buffer).setFloat32(offset('cameraUp', 3) + 16, 1, true);
  c.inputs[0] = buffer('group0:0', bytes, 256);
  const r = inventoryCharacterSpecularCapture(c);
  assert.equal(r.characterPrimaryVisible, true);
  assert.equal(r.uniformOffsetsBytes['cameraUp.w'], offset('cameraUp', 3) + 16);
});

test('existing admission rejects inconsistent resource extents before metadata reads', () => {
  const c = fixture(); c.inputs[0].descriptor.size -= 4;
  assert.throws(() => inventoryCharacterSpecularCapture(c), /buffer extent/);
});

test('multi-node BVH counts actual leaves and rejects duplicate triangle metadata', () => {
  const c = fixture({ count: -3, base: 56 });
  const v = packet(c);
  for (const [node, escape, triangle] of [[0, 3, -1], [1, 2, 0], [2, 3, 1]]) {
    v.setFloat32((32 + node * 8 + 3) * 4, escape, true);
    v.setFloat32((32 + node * 8 + 7) * 4, triangle, true);
  }
  const r = inventoryCharacterSpecularCapture(c);
  assert.deepEqual(r.shadowBvh, { nodeCount: 3, nodeBaseFloats: 32, triangleBaseFloats: 56, triCount: 2 });
  v.setFloat32((32 + 2 * 8 + 7) * 4, 0, true);
  assert.throws(() => inventoryCharacterSpecularCapture(c), /duplicate BVH triangle/);
});

test('per-stage function inventory is independent and inconsistent stage layouts fail closed', () => {
  const c = fixture();
  const stage = structuredClone(c.manifest.stages[0]);
  stage.id = 'solar'; stage.code += '\nfn characterBvhHit() {}';
  c.manifest.stages.push(stage);
  c.transport.schedule.push({ id: 'solar', readonly: false, depth: 1 });
  const r = inventoryCharacterSpecularCapture(c);
  assert.equal(r.stages[0].staticFunctionDeclarations.characterBvhHit, false);
  assert.equal(r.stages[1].staticFunctionDeclarations.characterBvhHit, true);
  stage.code = stage.code.replace('struct FrameUniforms {', 'struct FrameUniforms {\n extra: vec4f,');
  assert.throws(() => inventoryCharacterSpecularCapture(c), /stage uniform ABI mismatch/);
});
