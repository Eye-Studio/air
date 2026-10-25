import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const baseline = readFileSync(new URL('./fixtures/character-pass-fd934826.js', import.meta.url), 'utf8');
const baselineSha256 = createHash('sha256').update(baseline.replace(/\r\n/g, '\n')).digest('hex');
assert.equal(baselineSha256, '2b8fe5e2e0f43dc6183133421c3c07236a01f801b7a77ac8bae3a6eb5184bae5');
const current = readFileSync(new URL('../rhi/character-pass.js', import.meta.url), 'utf8');
const load = name => {
  const bytes = readFileSync(new URL(`../assets/character/baked-v5/${name}.bin`, import.meta.url));
  return new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
};
const positions = load('position'), normals = load('normal'), uvs = load('uv');
const count = positions.length / 3, previous = positions.slice();
const identity = new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]);
const state = { positions, normals, uvs, prevPositions: previous, modelMatrix: identity, viewProjMatrix: identity };

async function fixture(source) {
  const buffers = [];
  const device = { createSampler: () => ({}), createBindGroupLayout: () => ({}),
    createPipelineLayout: () => ({}), createBindGroup: () => ({}),
    createShaderModule: () => ({ getCompilationInfo: async () => ({ messages: [] }) }),
    createRenderPipelineAsync: async descriptor => descriptor,
    createTexture: () => ({ createView: () => ({}) }),
    createBuffer(options) {
      const buffer = { ...options, bytes: new Uint8Array(options.size), destroy() {} };
      buffers.push(buffer); return buffer;
    },
    queue: { writeBuffer(buffer, offset, input, dataOffset = 0, size) {
      const unit = input.BYTES_PER_ELEMENT || 1;
      const length = size === undefined ? input.byteLength - dataOffset * unit : size * unit;
      buffer.bytes.set(new Uint8Array(input.buffer, input.byteOffset + dataOffset * unit, length), offset);
    } },
  };
  const window = { EngineCharacterShaders: { surface: '', shadow: '' } };
  vm.runInNewContext(source, { window, Float32Array, Uint32Array, Uint16Array,
    GPUShaderStage: { VERTEX: 1, FRAGMENT: 2 },
    GPUBufferUsage: { VERTEX: 1, INDEX: 2, COPY_DST: 4, UNIFORM: 8 },
    GPUTextureUsage: { TEXTURE_BINDING: 1, RENDER_ATTACHMENT: 2 } });
  const pass = await window.EngineCharacterPass.createWebGPUPass(device, 'rgba8unorm');
  pass.setTextureViews({ color: {}, normal: {}, metallic: {}, roughness: {} });
  await pass.uploadMesh({ vertexCount: count, indexCount: 3, indices: new Uint16Array([0,1,2]), uvs, staticUvs: true });
  const render = { setPipeline() {}, setBindGroup() {}, setViewport() {}, setScissorRect() {},
    setVertexBuffer() {}, setIndexBuffer() {}, drawIndexed() {}, end() {} };
  const encoder = { beginRenderPass: () => render };
  return { buffers, pass, draw() {
    pass.beginFrame();
    pass.draw(encoder, {}, {}, state, { x: 0, y: 0, width: 1280, height: 720 },
      { sunDir: { x: 0, y: 1, z: 0 } }, null, { fxColorView: {}, gbufHit0View: {}, gbufHit2View: {} }, {});
  } };
}
const before = await fixture(baseline), after = await fixture(current);
before.draw(); after.draw();
function verify() {
  const old = new Uint32Array(before.buffers.find(buffer => buffer.usage === 5).bytes.buffer);
  const streams = after.buffers.filter(buffer => buffer.usage === 5).map(buffer => new Uint32Array(buffer.bytes.buffer));
  for (let i = 0; i < count; i++) {
    let attribute = 0;
    for (let slot = 0; slot < 4; slot++) {
      const width = slot === 2 ? 2 : 3;
      for (let component = 0; component < width; component++) {
        assert.equal(streams[slot][i * width + component], old[i * 12 + attribute++]);
      }
    }
  }
}
verify();
const timing = [[], []];
for (let i = -80; i < 300; i++) {
  state.positions[0] = i / 300; state.prevPositions[0] = (i - 1) / 300;
  for (const arm of i % 2 ? [0, 1] : [1, 0]) {
    const start = performance.now(); (arm ? after : before).draw();
    if (i >= 0) timing[arm].push(performance.now() - start);
  }
}
verify();
const stats = samples => {
  samples.sort((a, b) => a - b);
  return { medianMs: samples[150], p95Ms: samples[285] };
};
console.log(JSON.stringify({ scope: 'Node host packing + mocked queue memcpy; not GPU/browser FPS', vertices: count,
  baselineSha256,
  iterations: 300, baseline: stats(timing[0]), streams: stats(timing[1]), attributeBitsExact: true,
  uploadBytesPerDraw: { baseline: count * 48, streams: count * 36 }, staticUvBytesOnce: count * 8 }, null, 2));
before.pass.dispose(); after.pass.dispose();
