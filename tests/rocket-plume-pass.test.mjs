import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRocketPlumePass, MAX_ROCKET_PLUME_PARTICLES, MAX_ROCKET_PLUME_VIEWS } from '../rhi/rocket-plume-pass.mjs';
import { ROCKET_PLUME_WGSL,createRocketPlumeWGSL } from '../shaders/webgpu/rocket-plume.mjs';

function mock(fail = {}) {
  const buffers = [], writes = [], pipelines = [], passes = [], groups = [];
  const device = {
    createBindGroupLayout:descriptor=>descriptor,
    createPipelineLayout:descriptor=>descriptor,
    limits: {},
    queue: { writeBuffer(buffer, offset, data) {
      writes.push({ buffer, offset, data: data.slice() });
      if (fail.write) throw new Error('write failed');
    } },
    createShaderModule(descriptor) {
      assert.equal(descriptor.code, createRocketPlumeWGSL({metricDepth:fail.metricDepth??false}));
      return { async getCompilationInfo() { return { messages: fail.shader ? [{ type: 'error', message: 'bad WGSL' }] : [] }; } };
    },
    async createRenderPipelineAsync(descriptor) {
      pipelines.push(descriptor);
      if (fail.pipeline) throw new Error('pipeline failed');
      return { getBindGroupLayout: () => ({}) };
    },
    createBuffer(descriptor) {
      if (fail.bufferAt === buffers.length + 1) throw new Error('allocation failed');
      const buffer = { ...descriptor, destroyed: 0, destroy() {
        if (fail.destroy) throw new Error('destroy failed');
        this.destroyed++;
      } };
      buffers.push(buffer); return buffer;
    },
    createBindGroup(descriptor) {
      if (fail.group) throw new Error('bind group failed');
      groups.push(descriptor); return descriptor;
    },
  };
  function encoder() {
    return { beginRenderPass(descriptor) {
      const calls = [], pass = { descriptor, calls, ended: false,
        setPipeline: p => calls.push(['pipeline', p]),
        setBindGroup: (...args) => calls.push(['group', ...args]),
        setVertexBuffer: (...args) => calls.push(['vertex', ...args]),
        setViewport: (...args) => calls.push(['viewport', ...args]),
        setScissorRect: (...args) => calls.push(['scissor', ...args]),
        draw(...args) { if (fail.draw) throw new Error('draw failed'); calls.push(['draw', ...args]); },
        end() { pass.ended = true; },
      };
      passes.push(pass); return pass;
    } };
  }
  return { device, buffers, writes, pipelines, passes, groups, encoder };
}
const particle = (changes = {}) => ({ position: [0, 0, 0.5], radius: 2, color: [10, 2, 0.5], opacity: 0.8, kind: 'flame', ...changes });
const options = (changes = {}) => ({ colorView: {}, depthView: {},
  viewProjection: new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]),
  cameraRight: [1, 0, 0], cameraUp: [0, 1, 0], particles: [particle()], ...changes });

test('one private pipeline: premultiplied linear HDR, loaded depth/color, no depth writes', async () => {
  const m = mock(), p = await createRocketPlumePass(m.device);
  assert.deepEqual(Object.keys(p).sort(), ['beginFrame', 'dispose', 'encode']);
  assert.ok(Object.isFrozen(p));
  assert.equal(m.buffers.length, 0);
  const pipeline = m.pipelines[0];
  assert.equal(m.pipelines.length, 1);
  assert.equal(pipeline.fragment.targets[0].format, 'rgba16float');
  assert.deepEqual(pipeline.fragment.targets[0].blend, {
    color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
    alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
  });
  assert.deepEqual(pipeline.depthStencil, { format: 'depth32float', depthWriteEnabled: false, depthCompare: 'less-equal' });
  assert.equal(pipeline.vertex.buffers[0].arrayStride, 48);
  assert.equal(pipeline.vertex.buffers[0].stepMode, 'instance');
  p.beginFrame(); const input = options(); p.encode(m.encoder(), input);
  assert.deepEqual(m.passes[0].descriptor.colorAttachments, [{ view: input.colorView, loadOp: 'load', storeOp: 'store' }]);
  assert.deepEqual(m.passes[0].descriptor.depthStencilAttachment, { view: input.depthView, depthLoadOp: 'load', depthStoreOp: 'store' });
  assert.deepEqual(m.passes[0].calls.at(-1), ['draw', 6, 1, 0, 0]);
  assert.equal(m.passes[0].ended, true);
  assert.deepEqual(m.buffers.map(b => [b.size, b.usage]), [[96, 72], [512 * 48, 40]]);
  assert.equal(m.writes[1].data[4], 10); // HDR is not clamped to display white.
  p.dispose(); p.dispose(); assert.ok(m.buffers.every(b => b.destroyed === 1));
  assert.throws(() => p.beginFrame(), /disposed/);
  assert.throws(() => p.encode(m.encoder(), options()), /disposed/);
});

test('empty is no GPU work; first nonempty encode requires explicit beginFrame', async () => {
  const m = mock(), p = await createRocketPlumePass(m.device);
  p.encode(null, { particles: [] });
  assert.equal(m.writes.length + m.buffers.length + m.passes.length, 0);
  assert.throws(() => p.encode(m.encoder(), options()), /beginFrame/);
  p.dispose();
});

test('distinct immutable eye uploads, duplicate encoder rejection, fenced-frame pool reuse', async () => {
  const m = mock(), p = await createRocketPlumePass(m.device);
  p.beginFrame(); const e = m.encoder(), first = options(); p.encode(e, first);
  first.viewProjection[12] = 123; first.particles[0].position[0] = 456;
  const second = options(); second.viewProjection[12] = 9;
  p.encode(m.encoder(), second);
  assert.notEqual(m.writes[0].buffer, m.writes[2].buffer);
  assert.notEqual(m.writes[1].buffer, m.writes[3].buffer);
  assert.equal(m.writes[0].data[12], 0); assert.equal(m.writes[2].data[12], 9);
  assert.equal(m.writes[1].data[0], 0);
  assert.throws(() => p.encode(e, options()), /duplicate/);
  p.beginFrame(); // Mock caller asserts all former encoders retired/discarded.
  assert.throws(() => p.encode(e, options()), /duplicate/);
  p.encode(m.encoder(), options());
  assert.equal(m.buffers.length, 4);
  assert.equal(m.writes[4].buffer, m.writes[0].buffer);
  for (let frame = 0; frame < 100; frame++) {
    p.beginFrame(); p.encode(m.encoder(), options());
  }
  assert.equal(m.buffers.length, 4); p.dispose();
});

test('sorts centers back-to-front without mutating input, packs kinds and exact camera ABI', async () => {
  const m = mock(), p = await createRocketPlumePass(m.device);
  const near = particle({ position: [0, 0, 0.1] });
  const far = particle({ position: [0, 0, 0.9], kind: 'smoke', color: [0.2, 0.3, 0.4] });
  const input = options({ particles: [near, far] });
  p.beginFrame(); p.encode(m.encoder(), input);
  const data = m.writes[1].data;
  assert.equal(data[2], Math.fround(0.9)); assert.equal(data[8], 1);
  assert.equal(data[14], Math.fround(0.1)); assert.equal(data[20], 0);
  assert.deepEqual(input.particles, [near, far]);
  assert.deepEqual([...m.writes[0].data.slice(16)], [1, 0, 0, 0, 0, 1, 0, 0]);
  p.dispose();
});

test('finite, shape, physical range, and count validation happens before GPU side effects', async () => {
  const m = mock(), p = await createRocketPlumePass(m.device); p.beginFrame();
  const badParticles = [null, particle({ kind: 'dust' }), particle({ radius: 0 }),
    particle({ radius: -1 }), particle({ radius: 1e6 }), particle({ radius: 1e-100 }),
    particle({ position: [1e8, 0, 0] }), particle({ position: [0, 0] }),
    particle({ color: [-1, 0, 0] }), particle({ color: [65505, 0, 0] }),
    particle({ kind: 'smoke', color: [2, 0, 0] }), particle({ opacity: -0.1 }), particle({ opacity: 1.1 })];
  for (const value of [NaN, Infinity, -Infinity, '1', undefined]) {
    for (const key of ['radius', 'opacity']) badParticles.push(particle({ [key]: value }));
    for (const key of ['position', 'color']) badParticles.push(particle({ [key]: [value, 0, 0] }));
  }
  for (const bad of badParticles) assert.throws(() => p.encode(m.encoder(), options({ particles: [bad] })));
  for (const particles of [undefined, {}, new Float32Array(), Array(513).fill(particle())])
    assert.throws(() => p.encode(m.encoder(), options({ particles })));
  const nanVP = options().viewProjection; nanVP[0] = NaN;
  const hugeVP = options().viewProjection; hugeVP[0] = 1e11;
  for (const change of [{ viewProjection: [] }, { viewProjection: new Float32Array(15) },
    { viewProjection: nanVP }, { viewProjection: hugeVP }, { cameraRight: [0, 0, 0] },
    { cameraUp: [1, 0, 0] }, { cameraUp: [0, Infinity, 0] }, { colorView: null }, { depthView: null }])
    assert.throws(() => p.encode(m.encoder(), options(change)));
  const attachment = {};
  assert.throws(() => p.encode(m.encoder(), options({ colorView: attachment, depthView: attachment })));
  assert.equal(m.buffers.length + m.writes.length + m.passes.length, 0);
  p.encode(m.encoder(), options({ particles: Array(512).fill(particle()) }));
  assert.deepEqual(m.passes[0].calls.at(-1), ['draw', 6, 512, 0, 0]); p.dispose();
});

test('bounded per-frame view budget and buffers', async () => {
  const m = mock(), p = await createRocketPlumePass(m.device); p.beginFrame();
  assert.equal(MAX_ROCKET_PLUME_PARTICLES, 512);
  for (let i = 0; i < MAX_ROCKET_PLUME_VIEWS; i++) p.encode(m.encoder(), options());
  assert.throws(() => p.encode(m.encoder(), options()), /budget/);
  assert.equal(m.buffers.length, 2 * MAX_ROCKET_PLUME_VIEWS); p.dispose();
});

test('creation diagnostics and attachment/device rejection allocate no GPU buffers', async () => {
  for (const fail of [{ shader: true }, { pipeline: true }]) {
    const m = mock(fail); await assert.rejects(createRocketPlumePass(m.device));
    assert.equal(m.buffers.length, 0);
  }
  const m = mock();
  for (const options of [{ format: 'rgba32float' }, { format: 'rgba8unorm-srgb' }, { depthFormat: 'depth24plus-stencil8' }])
    await assert.rejects(createRocketPlumePass(m.device, options), RangeError);
  m.device.limits.maxBufferSize = 100;
  await assert.rejects(createRocketPlumePass(m.device), /limits/);
  const other = mock(), p = await createRocketPlumePass(other.device, { format: 'bgra8unorm', depthFormat: 'depth24plus' });
  assert.equal(other.pipelines[0].fragment.targets[0].format, 'bgra8unorm'); p.dispose();
});

test('partial allocation cleans up; partial encoding is quarantined and pass always ends', async () => {
  for (const fail of [{ bufferAt: 2 }, { group: true }]) {
    const m = mock(fail), p = await createRocketPlumePass(m.device); p.beginFrame();
    assert.throws(() => p.encode(m.encoder(), options()));
    assert.ok(m.buffers.every(b => b.destroyed === 1));
    assert.equal(m.writes.length, 0); p.dispose();
  }
  for (const fail of [{ write: true }, { draw: true }]) {
    const m = mock(fail), p = await createRocketPlumePass(m.device); p.beginFrame(); const e = m.encoder();
    assert.throws(() => p.encode(e, options()));
    assert.throws(() => p.encode(e, options()), /duplicate/);
    if (fail.draw) assert.equal(m.passes[0].ended, true);
    fail.write = false; fail.draw = false;
    p.encode(m.encoder(), options()); assert.equal(m.buffers.length, 4); p.dispose();
  }
});

test('failed destruction retains ownership for explicit retry, including failed allocation', async () => {
  const fail = { group: true, destroy: true }, m = mock(fail), p = await createRocketPlumePass(m.device);
  p.beginFrame(); assert.throws(() => p.encode(m.encoder(), options()), AggregateError);
  assert.throws(() => p.dispose(), AggregateError);
  fail.destroy = false; p.dispose(); assert.ok(m.buffers.every(b => b.destroyed === 1));
});

test('small procedural WGSL has feathered silhouettes and premultiplied output, no textures/loops', () => {
  assert.ok(ROCKET_PLUME_WGSL.split('\n').length < 100);
  assert.doesNotMatch(ROCKET_PLUME_WGSL, /\b(texture\w*|sampler|loop|for|while)\b/);
  assert.match(ROCKET_PLUME_WGSL, /smoothstep\(0.55, 1.0, r2\)/);
  assert.match(ROCKET_PLUME_WGSL, /in.colorOpacity.rgb \* coverage, coverage/);
});

const validator = process.env.AIR_WGSL_VALIDATOR || fileURLToPath(new URL('../.air-agents/validate-wgsl-cpu.exe', import.meta.url));
test('actual plume source passes available Naga CPU validator, not GPU/image validation', { skip: !process.env.AIR_WGSL_VALIDATOR&&!existsSync(validator) }, () => {
  for(const metricDepth of [false,true]){
    const result = spawnSync(validator, [], { input: createRocketPlumeWGSL({metricDepth}), encoding: 'utf8', timeout: 30000, windowsHide: true });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stdout + result.stderr);
  }
});

test('metric-depth mode preserves opaque depth alpha and uses separate stereo slots in one encoder',async()=>{
  const m=mock({metricDepth:true}),p=await createRocketPlumePass(m.device,{metricDepth:true,allowMultipleViewsPerEncoder:true});
  assert.deepEqual(m.pipelines[0].fragment.targets[0].blend.alpha,{srcFactor:'zero',dstFactor:'one',operation:'add'});
  p.beginFrame();const encoder=m.encoder(),sceneHitView={},viewport={x:40,y:0,width:40,height:20};
  assert.throws(()=>p.encode(encoder,options()),/sceneHitView/);
  assert.equal(m.buffers.length,0);
  p.encode(encoder,options({sceneHitView,viewport}));
  p.encode(encoder,options({sceneHitView,viewport:{...viewport,x:0}}));
  assert.equal(m.buffers.length,4);
  assert.ok(m.groups.every(g=>g.entries[1].resource===sceneHitView));
  assert.ok(m.passes[0].calls.some(c=>c[0]==='viewport'&&c[1]===40));
  assert.match(createRocketPlumeWGSL({metricDepth:true}),/textureLoad\(sceneHit/);
  p.dispose();
});
