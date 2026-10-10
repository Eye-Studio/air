import test from 'node:test';
import assert from 'node:assert/strict';
import {
  packCharacterGpuSkinStatic,
  packCharacterGpuSkinFrame,
} from '../engine/character/gpu-skinning-packet.mjs';
import { packCharacterGpuSupportUniform } from '../engine/character/gpu-support-packet.mjs';
import {
  createCharacterPosePass,
  isCharacterPosePublication,
} from '../rhi/character-pose-pass.mjs';

const STORAGE = 128;
const COPY_SRC = 4;
const COPY_DST = 8;

test('static residency bound rejects before claiming the encoder and recovers after eviction', async () => {
  const { m, pass } = await readyPass(mockDevice(), { maxSlots:1, maxStaticPackets:1 });
  const input = packets(), first = m.encoder(), pub = pass.encode(first,input);
  pass.afterSubmit(first); pass.release(pub);
  const nextInput = packets(), next = m.encoder(), allocations = m.allocations.length;
  assert.throws(() => pass.encode(next,nextInput), /static residency exhausted/);
  assert.equal(m.allocations.length,allocations);
  assert.equal(pass.resourceState.staticResident,1);
  await pass.retireStatic(input.staticPacket);
  const recovered = pass.encode(next,nextInput);
  pass.afterSubmit(next); pass.release(recovered);
  await pass.dispose();
  assert.equal(pass.resourceState.staticResident,0);
});

test('partial growth allocation failure fails closed and disposal releases every allocation', async () => {
  const { m, pass } = await readyPass(mockDevice(), { maxSlots:1 });
  const first = m.encoder(), pub = pass.encode(first,packets());
  pass.afterSubmit(first); pass.release(pub);
  const allocate = m.device.createBuffer;
  m.device.createBuffer = desc => {
    if (desc.label === 'character-pose-support-0') throw Error('injected allocation failure');
    return allocate(desc);
  };
  assert.throws(() => pass.encode(m.encoder(),packets({vertexCount:3})), /injected allocation/);
  assert.throws(() => pass.encode(m.encoder(),packets()), /disposed/);
  await pass.dispose();
  assert.ok(m.allocations.every(buffer=>buffer.destroyed));
  assert.equal(pass.resourceState.owned,0);
});

test('private epochs advance on slot reuse and seed failed final status', async () => {
  const { m, pass } = await readyPass(mockDevice(), { maxSlots: 1 });
  const input = packets();
  for (let epoch = 1; epoch <= 3; epoch++) {
    const encoder = m.encoder();
    const pub = pass.encode(encoder, input);
    assert.equal(pub.poseEpoch, epoch);
    const frame = m.writes.findLast(w => w.buffer.label.includes('frame-uniform'));
    const support = m.writes.findLast(w => w.buffer.label.includes('support-uniform'));
    assert.equal(new Float32Array(frame.data.buffer)[37], epoch);
    assert.equal(new Uint32Array(support.data.buffer)[25], epoch);
    const seed = m.writes.at(-1);
    assert.equal(seed.buffer, pub.supportBuffer);
    assert.equal(seed.offset, pub.statusByteOffset - 4);
    assert.deepEqual([...new Float32Array(seed.data.buffer)], [epoch, 1]);
    pass.afterSubmit(encoder); pass.release(pub);
  }
  assert.equal(new Float32Array(input.framePacket.params.buffer)[37], 0);
  assert.equal(new Uint32Array(input.supportPacket.params.buffer)[25], 0);
  await pass.dispose();
});

test('static eviction waits for submitted work without invalidating posed publication', async () => {
  const { m, pass } = await readyPass(mockDevice(), { maxSlots: 1 });
  const input = packets(), encoder = m.encoder();
  const pub = pass.encode(encoder, input);
  assert.throws(() => pass.retireStatic(input.staticPacket), /unsubmitted/);
  pass.afterSubmit(encoder);
  const oldStatic = m.allocations.find(b => b.label === 'character-pose-static');
  const complete = m.pending();
  const retiring = pass.retireStatic(input.staticPacket);
  assert.equal(oldStatic.destroyed, false);
  assert.equal(pass.resourceState.pending, 1);
  assert.equal(isCharacterPosePublication(pub), true);
  complete(); await retiring;
  assert.equal(oldStatic.destroyed, true);
  assert.equal(pub.poseBuffer.destroyed, false);
  pass.release(pub);
  const next = m.encoder(), nextPub = pass.encode(next, input);
  assert.equal(m.allocations.filter(b => b.label === 'character-pose-static').length, 2);
  pass.afterSubmit(next); pass.release(nextPub);
  await pass.dispose();
  assert.equal(pass.resourceState.owned, 0);
});

test('slot growth retires replaced resources behind a fence', async () => {
  const { m, pass } = await readyPass(mockDevice(), { maxSlots: 1 });
  const a = packets(), b = packets({ vertexCount: 3 });
  const first = m.encoder(), pub = pass.encode(first, a);
  pass.afterSubmit(first); pass.release(pub);
  const old = m.allocations.filter(buffer => buffer.label !== 'character-pose-static');
  const complete = m.pending();
  const second = m.encoder(), next = pass.encode(second, b);
  assert.equal(pass.resourceState.pending, 1);
  assert.ok(old.every(buffer => !buffer.destroyed));
  pass.afterSubmit(second); pass.release(next);
  complete();
  await pass.dispose();
  assert.ok(old.every(buffer => buffer.destroyed));
  assert.equal(pass.resourceState.owned, 0);
});

test('coordinator: disposal invalidates a held submitted publication', async () => {
  const { m, pass } = await readyPass();
  const encoder = m.encoder(), pub = pass.encode(encoder,packets());
  pass.afterSubmit(encoder);
  await pass.dispose();
  assert.equal(isCharacterPosePublication(pub),false);
});

test('coordinator: loss during an encoded frame still allows retirement', async () => {
  const { m, pass } = await readyPass();
  const pub = pass.encode(m.encoder(),packets());
  m.loseDevice('lost during encoding'); await Promise.resolve();
  assert.equal(isCharacterPosePublication(pub),false);
  await pass.dispose();
  assert.ok(m.allocations.every(b=>b.destroyed));
});

test('coordinator: alternating capacities retain peaks instead of allocating forever', async () => {
  const { m, pass } = await readyPass(mockDevice(),{maxSlots:1});
  const a = packets({vertexCount:2,boneCount:2}), b = packets({vertexCount:3,boneCount:1});
  const frame = input => { const e=m.encoder(); const p=pass.encode(e,input); pass.afterSubmit(e); pass.release(p); };
  frame(a); frame(b); frame(a); const warmed = m.allocations.length;
  for (let i=0;i<4;i++) {frame(b);frame(a);}
  assert.equal(m.allocations.length,warmed);
  await pass.dispose();
});

const SKIN_SOURCE = `
struct CharacterSkinStaticVertex {
  bindPosition: vec4f, bindNormal: vec4f, skinWeight: vec4f, skinIndex: vec4u,
};
struct CharacterSkinFrameParams {
  bindMatrixInverse: mat4x4f, matrixWorld: mat4x4f, counts: vec4u, misc: vec4f,
};
struct CharacterSkinPosedVertex { position: vec4f, normal: vec4f };
@group(0) @binding(0) var<storage, read> staticVertices: array<CharacterSkinStaticVertex>;
@group(0) @binding(1) var<storage, read> boneMatrices: array<mat4x4f>;
@group(0) @binding(2) var<uniform> frame: CharacterSkinFrameParams;
@group(0) @binding(3) var<storage, read_write> posedVertices: array<CharacterSkinPosedVertex>;
@compute @workgroup_size(64) fn characterSkin(@builtin(global_invocation_id) gid: vec3u) {}
`;

const SUPPORT_SOURCE = `
struct CharacterSkinPosedVertex { position: vec4f, normal: vec4f };
struct CharacterSupportParams {
  modelMatrix: mat4x4f, upTarget: vec4f, counts: vec4u, options: vec4u, settings: vec4f,
};
@group(0) @binding(0) var<storage, read> posedVertices: array<CharacterSkinPosedVertex>;
@group(0) @binding(1) var<storage, read> supportDummy: array<vec4f>;
@group(0) @binding(2) var<uniform> support: CharacterSupportParams;
@group(0) @binding(3) var<storage, read_write> supportOut: array<vec4f>;
@compute @workgroup_size(64) fn characterSupportPartial() {}
@compute @workgroup_size(64) fn characterSupportFinalize() {}
`;

const identity = () => new Float32Array([
  1, 0, 0, 0,
  0, 1, 0, 0,
  0, 0, 1, 0,
  0, 0, 0, 1,
]);

function packets({ revision = 1, vertexCount = 2, boneCount = 2 } = {}) {
  const bindPositions = new Float32Array(vertexCount * 3);
  const bindNormals = new Float32Array(vertexCount * 3);
  for (let i = 0; i < vertexCount; i++) {
    bindPositions[i * 3] = Math.fround(0.1 * i);
    bindPositions[i * 3 + 1] = 1;
    bindPositions[i * 3 + 2] = Math.fround(0.2 * i);
    bindNormals[i * 3 + 1] = 1;
  }
  const skinData = {
    vertexCount,
    bindPositions,
    bindNormals,
    skinIndices: new Uint16Array(vertexCount * 4),
    skinWeights: new Float32Array(vertexCount * 4),
  };
  for (let i = 0; i < vertexCount; i++) {
    skinData.skinIndices[i * 4] = i % boneCount;
    skinData.skinWeights[i * 4] = 1;
  }
  const staticPacket = packCharacterGpuSkinStatic(skinData, {
    revision: 7,
    boneCapacity: boneCount,
    vertexCapacity: vertexCount,
  });
  const bones = new Float32Array(boneCount * 16);
  for (let b = 0; b < boneCount; b++) bones.set(identity(), b * 16);
  const framePacket = packCharacterGpuSkinFrame({
    revision,
    boneMatrices: bones,
    bindMatrixInverse: identity(),
    matrixWorld: identity(),
    vertexCount,
    boneCount,
    vertexCapacity: vertexCount,
    boneCapacity: boneCount,
    staticPacket,
  });
  const supportPacket = packCharacterGpuSupportUniform({
    revision,
    modelMatrix: identity(),
    up: { x: 0, y: 1, z: 0 },
    targetFootHeight: 0,
    vertexCount,
    vertexCapacity: vertexCount,
    headlampIndex: 0,
    grounded: 1,
  });
  return { staticPacket, framePacket, supportPacket };
}

function mockDevice({ fenceError = false, limits = {}, compileErrors = null } = {}) {
  const layouts = [];
  const pipelines = [];
  const modules = [];
  const allocations = [];
  const groups = [];
  const writes = [];
  const scopes = [];
  const passes = [];
  const fenceCalls = [];
  const submits = [];
  let completion = Promise.resolve();
  let loseDevice;
  const lost = new Promise((resolve) => { loseDevice = resolve; });

  const device = {
    lost,
    limits: {
      maxStorageBuffersPerShaderStage: 8,
      maxUniformBuffersPerShaderStage: 12,
      maxUniformBufferBindingSize: 65536,
      maxStorageBufferBindingSize: 134217728,
      maxBufferSize: 268435456,
      maxComputeWorkgroupsPerDimension: 65535,
      ...limits,
    },
    pushErrorScope(kind) { scopes.push(kind); },
    async popErrorScope() {
      assert.ok(scopes.length);
      scopes.pop();
      return null;
    },
    createBindGroupLayout(desc) { layouts.push(desc); return desc; },
    createPipelineLayout(x) { return x; },
    createShaderModule(desc) {
      modules.push(desc);
      return {
        ...desc,
        async getCompilationInfo() {
          return { messages: compileErrors ?? [] };
        },
      };
    },
    async createComputePipelineAsync(desc) {
      pipelines.push(desc);
      return desc;
    },
    createBindGroup(desc) { groups.push(desc); return desc; },
    createBuffer({ size, usage, label }) {
      const buffer = {
        size, usage, label, destroyed: false,
        destroy() { buffer.destroyed = true; },
        mapAsync() { throw new Error('mapAsync must not be used'); },
      };
      allocations.push(buffer);
      return buffer;
    },
    queue: {
      writeBuffer(buffer, offset, data) {
        const copy = data instanceof ArrayBuffer
          ? new Uint8Array(data).slice()
          : (data.buffer
            ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice()
            : Uint8Array.from(data));
        writes.push({ buffer, offset, data: copy, source: data });
      },
      submit(args) { submits.push(args); },
      onSubmittedWorkDone() {
        fenceCalls.push(allocations.filter((b) => !b.destroyed).length);
        if (fenceError) return Promise.reject(Error('fence rejected'));
        return completion;
      },
    },
  };

  function encoder() {
    const id = { passes: [] };
    return {
      id,
      beginComputePass(desc = {}) {
        const commands = [];
        const pass = { label: desc.label, commands };
        passes.push(pass);
        id.passes.push(pass);
        return {
          setPipeline(pipeline) { commands.push({ op: 'pipeline', pipeline }); },
          setBindGroup(index, group) { commands.push({ op: 'bind', index, group }); },
          dispatchWorkgroups(...args) { commands.push({ op: 'dispatch', args }); },
          end() { commands.push({ op: 'end' }); },
        };
      },
    };
  }

  return {
    device, layouts, pipelines, modules, allocations, groups, writes, scopes, passes,
    fenceCalls, submits, encoder, loseDevice,
    pending() { let release; completion = new Promise((r) => { release = r; }); return release; },
  };
}

async function readyPass(m = mockDevice(), opts = {}) {
  const pass = await createCharacterPosePass(m.device, {
    skinningSource: SKIN_SOURCE,
    supportSource: SUPPORT_SOURCE,
    maxSlots: 3,
    ...opts,
  });
  return { m, pass };
}

test('BGL binding identity/order and three async entry pipelines', async () => {
  const { m, pass } = await readyPass();
  assert.equal(m.layouts.length, 2);
  assert.equal(pass.skinBGL, m.layouts[0]);
  assert.equal(pass.supportBGL, m.layouts[1]);
  assert.deepEqual(m.layouts[0].entries.map((e) => [
    e.binding, e.buffer.type, e.buffer.minBindingSize ?? null,
  ]), [
    [0, 'read-only-storage', null],
    [1, 'read-only-storage', null],
    [2, 'uniform', 160],
    [3, 'storage', null],
  ]);
  assert.deepEqual(m.layouts[1].entries.map((e) => [
    e.binding, e.buffer.type, e.buffer.minBindingSize ?? null,
  ]), [
    [0, 'read-only-storage', null],
    [1, 'read-only-storage', null],
    [2, 'uniform', 128],
    [3, 'storage', null],
  ]);
  assert.deepEqual(m.pipelines.map((p) => p.compute.entryPoint), [
    'characterSkin', 'characterSupportPartial', 'characterSupportFinalize',
  ]);
  assert.equal(m.modules[0].code, SKIN_SOURCE);
  assert.equal(m.modules[1].code, SUPPORT_SOURCE);
  assert.equal(m.scopes.length, 0);
});

test('encode binds pose as support0 same buffer as skin3; three separate passes', async () => {
  const { m, pass } = await readyPass();
  const input = packets();
  const encoder = m.encoder();
  const pub = pass.encode(encoder, input);
  assert.ok(isCharacterPosePublication(pub));
  assert.equal(pub.poseBuffer.usage & STORAGE, STORAGE);
  assert.equal(pub.poseBuffer.usage & COPY_SRC, COPY_SRC);
  assert.equal(pub.poseBuffer.usage & COPY_DST, COPY_DST);
  assert.equal(pub.supportBuffer.usage & STORAGE, STORAGE);
  assert.equal(pub.modelByteOffset, 16);
  assert.equal(pub.headlampByteOffset, 80);
  assert.equal(pub.statusByteOffset, 108);
  assert.equal(pub.revision, 1);
  assert.equal(pub.counts.groupCount, 1);

  assert.equal(m.passes.length, 3);
  assert.deepEqual(m.passes.map((p) => p.label), [
    'character-skin', 'character-support-partial', 'character-support-finalize',
  ]);
  const skinBind = m.passes[0].commands.find((c) => c.op === 'bind').group;
  const supportBind = m.passes[1].commands.find((c) => c.op === 'bind').group;
  assert.equal(skinBind.entries[3].resource.buffer, pub.poseBuffer);
  assert.equal(supportBind.entries[0].resource.buffer, pub.poseBuffer);
  assert.equal(supportBind.entries[1].resource.buffer, skinBind.entries[1].resource.buffer);
  assert.deepEqual(m.passes[0].commands.find((c) => c.op === 'dispatch').args, [1, 1, 1]);
  assert.deepEqual(m.passes[1].commands.find((c) => c.op === 'dispatch').args, [1, 1, 1]);
  assert.deepEqual(m.passes[2].commands.find((c) => c.op === 'dispatch').args, [1, 1, 1]);
  assert.equal(m.submits.length, 0);
  pass.afterSubmit(encoder);
  pass.release(pub);
  await pass.dispose();
});

test('static uploads once per owned packet; frame bones+uniforms every encode', async () => {
  const { m, pass } = await readyPass();
  const input = packets({ revision: 3 });
  const first = m.encoder();
  const a = pass.encode(first, input);
  pass.afterSubmit(first);
  const staticBuf = m.allocations.find((b) => b.label === 'character-pose-static');
  const staticWrites = () => m.writes.filter((w) => w.buffer === staticBuf);
  const boneBuf = m.allocations.find((b) => b.label === 'character-pose-bones-0');
  const frameBuf = m.allocations.find((b) => b.label === 'character-pose-frame-uniform-0');
  const supportU = m.allocations.find((b) => b.label === 'character-pose-support-uniform-0');
  assert.equal(staticWrites().length, 1);
  assert.equal(m.writes.filter((w) => w.buffer === boneBuf).length, 1);
  assert.equal(m.writes.filter((w) => w.buffer === frameBuf).length, 1);
  assert.equal(m.writes.filter((w) => w.buffer === supportU).length, 1);

  pass.release(a);
  const second = m.encoder();
  const next = {
    ...input,
    framePacket: packCharacterGpuSkinFrame({
      revision: 4,
      boneMatrices: input.framePacket.boneMatrices,
      bindMatrixInverse: identity(),
      matrixWorld: identity(),
      vertexCount: 2,
      boneCount: 2,
      vertexCapacity: 2,
      boneCapacity: 2,
      staticPacket: input.staticPacket,
    }),
    supportPacket: packCharacterGpuSupportUniform({
      revision: 4,
      modelMatrix: identity(),
      up: { x: 0, y: 1, z: 0 },
      targetFootHeight: 0.5,
      vertexCount: 2,
      vertexCapacity: 2,
      headlampIndex: 0,
      grounded: 0,
    }),
  };
  const b = pass.encode(second, next);
  pass.afterSubmit(second);
  assert.equal(staticWrites().length, 1, 'static uploaded once');
  assert.equal(m.writes.filter((w) => w.buffer === boneBuf).length, 2);
  assert.equal(m.writes.filter((w) => w.buffer === frameBuf).length, 2);
  assert.equal(m.writes.filter((w) => w.buffer === supportU).length, 2);
  pass.release(b);
  await pass.dispose();
});

test('cross-frame independent slots retain prior pose until release', async () => {
  const { m, pass } = await readyPass(mockDevice(), { maxSlots: 2 });
  const input = packets({ revision: 1 });
  const e1 = m.encoder();
  const p1 = pass.encode(e1, input);
  pass.afterSubmit(e1);
  const e2 = m.encoder();
  const p2 = pass.encode(e2, { ...input, framePacket: packCharacterGpuSkinFrame({
    revision: 2,
    boneMatrices: input.framePacket.boneMatrices,
    bindMatrixInverse: identity(),
    matrixWorld: identity(),
    vertexCount: 2, boneCount: 2, vertexCapacity: 2, boneCapacity: 2,
    staticPacket: input.staticPacket,
  }), supportPacket: packCharacterGpuSupportUniform({
    revision: 2, modelMatrix: identity(), up: { x: 0, y: 1, z: 0 },
    targetFootHeight: 0, vertexCount: 2, vertexCapacity: 2, headlampIndex: 0, grounded: 1,
  }) });
  pass.afterSubmit(e2);
  assert.notEqual(p1.poseBuffer, p2.poseBuffer);
  assert.notEqual(p1.supportBuffer, p2.supportBuffer);
  assert.equal(p1.poseBuffer.destroyed, false);
  assert.throws(() => pass.encode(m.encoder(), packets({ revision: 3 })), /no free/);
  pass.release(p1);
  const e3 = m.encoder();
  const p3 = pass.encode(e3, packets({ revision: 3 }));
  assert.equal(p3.poseBuffer, p1.poseBuffer);
  assert.notEqual(p3.poseBuffer, p2.poseBuffer);
  pass.afterSubmit(e3);
  pass.release(p2);
  pass.release(p3);
  await pass.dispose();
});

test('owned packet / revision / capacity / arithmetic / limits reject before GPU events', async () => {
  const low = mockDevice({ limits: { maxStorageBuffersPerShaderStage: 3 } });
  await assert.rejects(createCharacterPosePass(low.device, {
    skinningSource: SKIN_SOURCE, supportSource: SUPPORT_SOURCE,
  }), /limits/);
  assert.equal(low.layouts.length, 0);

  const { m, pass } = await readyPass();
  const input = packets();
  const before = { writes: m.writes.length, passes: m.passes.length, alloc: m.allocations.length };
  assert.throws(() => pass.encode(m.encoder(), {
    staticPacket: input.staticPacket,
    framePacket: input.framePacket,
    supportPacket: packCharacterGpuSupportUniform({
      revision: 99,
      modelMatrix: identity(),
      up: { x: 0, y: 1, z: 0 },
      targetFootHeight: 0,
      vertexCount: 2,
      vertexCapacity: 2,
      headlampIndex: 0,
      grounded: 1,
    }),
  }), /revision/);
  assert.throws(() => pass.encode(m.encoder(), {
    staticPacket: {},
    framePacket: input.framePacket,
    supportPacket: input.supportPacket,
  }), /owned static/);
  const overflowBones = new Float32Array(32);
  const huge = identity();
  huge[0] = Math.fround(1e38);
  overflowBones.set(huge, 0);
  overflowBones.set(identity(), 16);
  const badFrame = packCharacterGpuSkinFrame({
    revision: 1,
    boneMatrices: overflowBones,
    bindMatrixInverse: identity(),
    matrixWorld: identity(),
    vertexCount: 2, boneCount: 2, vertexCapacity: 2, boneCapacity: 2,
  });
  assert.throws(() => pass.encode(m.encoder(), {
    staticPacket: input.staticPacket,
    framePacket: badFrame,
    supportPacket: input.supportPacket,
  }), /arithmetic|safe f32|budget/);
  const tiny = mockDevice({ limits: { maxStorageBufferBindingSize: 64 } });
  const limited = await createCharacterPosePass(tiny.device, {
    skinningSource: SKIN_SOURCE, supportSource: SUPPORT_SOURCE,
  });
  assert.throws(() => limited.encode(tiny.encoder(), packets()), /limits|allocation|storage/);
  assert.equal(tiny.writes.length, 0);
  assert.equal(m.writes.length, before.writes);
  assert.equal(m.passes.length, before.passes);
  assert.equal(m.allocations.length, before.alloc);
  await limited.dispose();
  await pass.dispose();
});

test('abort / afterSubmit / release / dispose / loss and no mapAsync/submit', async () => {
  const { m, pass } = await readyPass();
  const input = packets();
  const encoder = m.encoder();
  const pub = pass.encode(encoder, input);
  assert.throws(() => pass.encode(encoder, input), /duplicate/);
  assert.throws(() => pass.encode(m.encoder(), input), /not been submitted/);
  assert.throws(() => pass.release(pub), /afterSubmit/);
  assert.throws(() => pass.dispose(), /encoded-unsubmitted/);
  assert.throws(() => pass.afterSubmit(m.encoder()), /owner/);
  pass.abort(encoder);
  assert.throws(() => pass.release(pub), /stale/);
  assert.ok(!isCharacterPosePublication(pub));

  const e2 = m.encoder();
  const pub2 = pass.encode(e2, input);
  pass.afterSubmit(e2);
  assert.throws(() => pass.abort(e2), /abort owner/);
  pass.release(pub2);
  assert.throws(() => pass.release(pub2), /stale|double/);

  assert.equal(m.submits.length, 0);
  const releaseFence = m.pending();
  const done = pass.dispose();
  await Promise.resolve();
  assert.equal(m.fenceCalls.length, 1);
  const owned = m.allocations.filter((b) => b.label?.startsWith('character-pose'));
  assert.ok(owned.every((b) => !b.destroyed));
  releaseFence();
  await done;
  assert.ok(owned.every((b) => b.destroyed));
  assert.throws(() => pass.encode(m.encoder(), input), /disposed/);

  const lostMock = mockDevice();
  const lostPass = await createCharacterPosePass(lostMock.device, {
    skinningSource: SKIN_SOURCE, supportSource: SUPPORT_SOURCE,
  });
  lostMock.loseDevice('lost');
  await Promise.resolve();
  assert.throws(() => lostPass.encode(lostMock.encoder(), packets()), /disposed/);
});

test('compile messages fail closed; snapshot writes ignore later host mutation', async () => {
  const bad = mockDevice({
    compileErrors: [{ type: 'error', message: 'bad wgsl' }],
  });
  await assert.rejects(createCharacterPosePass(bad.device, {
    skinningSource: SKIN_SOURCE, supportSource: SUPPORT_SOURCE,
  }), /WGSL/);
  assert.equal(bad.pipelines.length, 0);

  const { m, pass } = await readyPass();
  const input = packets({ revision: 5 });
  const bones = input.framePacket.boneMatrices;
  const encoder = m.encoder();
  const pub = pass.encode(encoder, input);
  const boneBuf = m.allocations.find((b) => b.label === 'character-pose-bones-0');
  const written = m.writes.find((w) => w.buffer === boneBuf);
  const saved = new Uint8Array(written.data);
  bones[0] = 9;
  assert.deepEqual(written.data, saved);
  pass.afterSubmit(encoder);
  pass.release(pub);
  await pass.dispose();
});
