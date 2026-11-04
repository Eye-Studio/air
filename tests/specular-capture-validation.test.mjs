import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { validateSpecularCapture } from '../rhi/specular-capture-validation.mjs';
import { decodeSpecularCapture, specularCaptureBlob } from '../rhi/specular-capture-file.mjs';

const context = { window: {} };
vm.runInNewContext(readFileSync(new URL('../rhi/glass-transport-plan.js', import.meta.url), 'utf8'), context);
const api = context.window.EngineGlassTransportPlan;
const buffer = (id, bytes) => ({ id, descriptor: { kind: 'buffer', offset: 0, size: bytes.length }, parts: [{ bytes }] });
function texture(id, width, height, layers = 1, mipLevelCount = 1) {
  const parts = [];
  for (let mip = 0; mip < mipLevelCount; mip++) for (let layer = 0; layer < layers; layer++) {
    const w = Math.max(1, Math.floor(width / 2 ** mip)), h = Math.max(1, Math.floor(height / 2 ** mip));
    parts.push({ mip, layer, width: w, height: h, bytes: new Uint8Array(w * h * 8) });
  }
  return { id, descriptor: { kind: 'texture', width, height, layers, mipLevelCount, format: 'rgba16float' }, parts };
}
function fixture() {
  const plan = structuredClone(api.createPlan({ viewWidth: 9, viewHeight: 7, recordStride: 32, tileWidth: 5, tileHeight: 4 }));
  const inputs = [buffer('group0:0', new Uint8Array(16)), texture('group0:3', 4, 4, 2, 3),
    buffer('group2:0', new Uint8Array(plan.scratchBytes)), buffer('group2:1', new Uint8Array(api.packParameters(plan)))];
  const output = [texture('group1:9', 9, 7)];
  const entry = (binding, kind, descriptor) => ({ binding, visibility: 4, [kind]: descriptor });
  const stages = [false, true].map((readonly, i) => ({ id: `stage${i}`, code: '@compute fn main() {}', entryPoint: 'main',
    readonly, workgroupsZ: i + 1, bindGroups: [
      { entries: [entry(0, 'buffer', { type: 'uniform' }), entry(2, 'sampler', {}), entry(3, 'texture', { viewDimension: '2d-array' })] },
      { entries: [entry(9, 'storageTexture', { format: 'rgba16float' })] },
      { entries: [entry(0, 'buffer', { type: readonly ? 'read-only-storage' : 'storage' }),
        entry(1, 'buffer', { type: 'uniform', hasDynamicOffset: true, minBindingSize: 16 })] },
    ] }));
  return { schemaVersion: 1, kind: 'single-frame-specular-capture', targetGeneration: 1, validationErrors: [],
    frame: { serial: 1, viewSlot: 0, viewWidth: 9, viewHeight: 7, viewOffsetX: 0, targetWidth: 9, targetHeight: 7 },
    inputs, output, sampler: { id: 'group0:2', descriptor: {} },
    views: [...inputs, ...output].filter(r => r.descriptor.kind === 'texture').map(r => ({ id: r.id, descriptor: {} })),
    transport: { plan, schedule: stages.map(s => ({ id: s.id, readonly: s.readonly, depth: s.workgroupsZ })), passGrouping: 'grouped' },
    manifest: { schemaVersion: 1, recordStride: 32, stages } };
}

test('accepts decoded multi-mip/layer capture and reports derived binding range without mutation', async () => {
  const c = decodeSpecularCapture(new Uint8Array(await specularCaptureBlob(fixture()).arrayBuffer()));
  const before = structuredClone(c), summary = validateSpecularCapture(c);
  assert.deepEqual(c, before);
  assert.equal(summary.tileCount, 4);
  assert.equal(summary.stageCount, 2);
  assert.equal(summary.derivedContracts.group2ParameterBindingSize, 16);
  assert.match(summary.derivedContracts.source, /not captured metadata/);
  assert.equal(c.inputs.at(-1).descriptor.bindingSize, undefined);
});

test('does not guess u32 limits for host counters or captured source offsets', () => {
  const c = fixture();
  c.frame.serial = 2 ** 40;
  c.frame.viewSlot = 2 ** 40;
  c.targetGeneration = 2 ** 40;
  c.inputs[0].descriptor.offset = 2 ** 40;
  assert.doesNotThrow(() => validateSpecularCapture(c));
});

const cases = [
  ['unknown capture schema', c => c.schemaVersion = 2, /schema/],
  ['unknown manifest schema', c => c.manifest.schemaVersion = 2, /schema/],
  ['duplicate resource', c => c.inputs.push(c.inputs[0]), /unique/],
  ['sampler collision', c => c.inputs[0].id = 'group0:2', /sampler/],
  ['unknown kind', c => c.inputs[0].descriptor.kind = 'external', /descriptor/],
  ['unknown format', c => c.output[0].descriptor.format = 'bc1-rgba-unorm', /descriptor/],
  ['buffer alignment', c => c.inputs[0].descriptor.offset = 1, /descriptor/],
  ['buffer extent', c => c.inputs[0].parts[0].bytes = new Uint8Array(4), /extent/],
  ['part metadata extent', c => c.inputs[0].parts[0].byteLength = 99, /byte part/],
  ['missing layer', c => c.inputs[1].parts.pop(), /coverage/],
  ['duplicate mip layer', c => c.inputs[1].parts[1] = c.inputs[1].parts[0], /coverage/],
  ['wrong mip dimensions', c => c.inputs[1].parts[2].width = 4, /extent/],
  ['texture byte extent', c => c.inputs[1].parts[0].bytes = new Uint8Array(1), /extent/],
  ['missing view', c => c.views.pop(), /views/],
  ['view range', c => c.views[0].descriptor.baseMipLevel = 4, /range/],
  ['sampler descriptor', c => c.sampler.descriptor.magFilter = 'cubic', /filter/],
  ['output target', c => c.frame.targetWidth = 10, /mono/],
  ['output identity', c => c.output[0].id = 'group1:8', /identity/],
  ['validation failure', c => c.validationErrors.push('bad'), /status/],
  ['missing scratch', c => c.inputs.splice(2, 1), /capacities/],
  ['missing parameters', c => c.inputs.pop(), /capacities/],
  ['short scratch allocation', c => { c.inputs[2].descriptor.size = 16; c.inputs[2].parts[0].bytes = new Uint8Array(16); }, /capacities/],
  ['short parameters allocation', c => { c.inputs[3].descriptor.size = 16; c.inputs[3].parts[0].bytes = new Uint8Array(16); }, /capacities/],
  ['undersized scratch', c => c.transport.plan.capacity += 1, /capacities/],
  ['undersized parameters', c => c.transport.plan.parameterBytes += 256, /capacities/],
  ['unaligned offset', c => c.transport.plan.tiles[1].dynamicOffset = 17, /alignment/],
  ['out of bounds offset', c => c.transport.plan.tiles[1].dynamicOffset = 1024, /range/],
  ['duplicate offset', c => c.transport.plan.tiles[1].dynamicOffset = 0, /range/],
  ['wrong parameter word', c => c.inputs.at(-1).parts[0].bytes[8] ^= 1, /packed tile/],
  ['dispatch mismatch', c => c.transport.plan.tiles[0].workgroupsX = 2, /dispatch/],
  ['missing layout group', c => c.manifest.stages[0].bindGroups.pop(), /groups/],
  ['missing binding resource', c => c.manifest.stages[0].bindGroups[0].entries[0].binding = 99, /missing/],
  ['duplicate layout binding', c => c.manifest.stages[0].bindGroups[0].entries.push(c.manifest.stages[0].bindGroups[0].entries[0]), /descriptor/],
  ['ambiguous layout kind', c => c.manifest.stages[0].bindGroups[0].entries[0].texture = {}, /ambiguous/],
  ['layout kind mismatch', c => c.manifest.stages[0].bindGroups[0].entries[0] = { binding: 0, visibility: 4, texture: {} }, /kind/],
  ['transport layout omitted', c => c.manifest.stages[0].bindGroups[2].entries.pop(), /transport layout/],
  ['non-dynamic parameters', c => c.manifest.stages[0].bindGroups[2].entries[1].buffer.hasDynamicOffset = false, /parameters layout/],
  ['oversized implicit range', c => c.manifest.stages[0].bindGroups[2].entries[1].buffer.minBindingSize = 32, /parameters layout/],
  ['wrong scratch access', c => c.manifest.stages[1].bindGroups[2].entries[0].buffer.type = 'storage', /scratch layout/],
  ['wrong storage format', c => c.manifest.stages[0].bindGroups[1].entries[0].storageTexture.format = 'rgba32float', /storage texture/],
  ['schedule ID', c => c.transport.schedule[0].id = 'other', /schedule/],
  ['schedule depth', c => c.transport.schedule[0].depth = 3, /schedule/],
  ['schedule readOnly strictness', c => c.transport.schedule[0].readonly = 0, /schedule/],
  ['missing schedule stage', c => c.transport.schedule.pop(), /schedule/],
];
for (const [name, mutate, error] of cases) test(`rejects ${name}`, () => {
  const c = fixture(); mutate(c); assert.throws(() => validateSpecularCapture(c), error);
});

function repack(c) { c.inputs.at(-1).parts[0].bytes = new Uint8Array(api.packParameters(c.transport.plan)); }
test('rejects overlapping tiles even when total area equals target', () => {
  const c = fixture(); c.transport.plan.tiles[1].x = 4; repack(c);
  assert.throws(() => validateSpecularCapture(c), /overlapping/);
});
test('rejects uncovered target area', () => {
  const c = fixture(); c.transport.plan.tiles[0].width--; repack(c);
  assert.throws(() => validateSpecularCapture(c), /coverage/);
});
test('coverage validation does not allocate per target pixel', () => {
  const c = fixture();
  // A huge logical target is rejected from descriptor bytes, without a pixel mask.
  c.output[0].descriptor.width = 0xffffffff;
  assert.throws(() => validateSpecularCapture(c), /extent/);
});

test('optional read-only real AIRSPC01 smoke', { skip: !process.env.AIR_SPECULAR_CAPTURE_SMOKE }, () => {
  const c = decodeSpecularCapture(readFileSync(process.env.AIR_SPECULAR_CAPTURE_SMOKE));
  const summary = validateSpecularCapture(c);
  assert.equal(summary.width, c.frame.targetWidth);
  assert.equal(summary.height, c.frame.targetHeight);
  assert.ok(summary.stageCount > 0);
});
