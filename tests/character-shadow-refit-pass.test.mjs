import test from 'node:test';
import assert from 'node:assert/strict';
import { createCharacterShadowBvh } from '../engine/character/shadow-bvh.mjs';
import { createCharacterShadowGpuPlan } from '../engine/character/shadow-gpu-plan.mjs';
import { createCharacterSkinPoseOwner, readCharacterSkinPose } from '../rhi/character-skin-pose.mjs';
import {
  createCharacterShadowRefitPass,
  isCharacterShadowRefitPublication,
} from '../rhi/character-shadow-refit-pass.mjs';

const STORAGE = 128;
const COPY_DST = 8;
const SOURCE = `
struct ShadowRefitParams { model: mat4x4f, shape: vec4u, phase: vec4u };
@group(0) @binding(0) var<uniform> params: ShadowRefitParams;
@group(0) @binding(1) var<storage, read> pose: array<f32>;
@group(0) @binding(2) var<storage, read_write> transformed: array<vec4f>;
@group(0) @binding(3) var<storage, read> metadata: array<u32>;
@group(0) @binding(4) var<storage, read_write> output: array<f32>;
@group(0) @binding(5) var<storage, read_write> status: atomic<u32>;
@compute @workgroup_size(1) fn shadowRefitReset() { atomicStore(&status, 0u); }
@compute @workgroup_size(128) fn shadowRefitTransform(@builtin(global_invocation_id) gid: vec3u) {}
@compute @workgroup_size(128) fn shadowRefitLeaves(@builtin(global_invocation_id) gid: vec3u) {}
@compute @workgroup_size(128) fn shadowRefitReduce(@builtin(global_invocation_id) gid: vec3u) {}
`;

function planFixture() {
  const indices = new Uint32Array([0, 1, 2, 0, 2, 3]);
  const positions = new Float32Array([
    0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1,
  ]);
  const packet = createCharacterShadowBvh(positions, indices);
  const plan = createCharacterShadowGpuPlan(packet, indices, 4);
  const model = new Float32Array(16);
  model[0] = model[5] = model[10] = model[15] = 1;
  const uvs = new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]);
  const packetFloats = plan.triangleOffset + plan.triCount * 16;
  return { plan, positions, uvs, model, packetFloats };
}

function mockDevice({ fenceError = false, limits = {} } = {}) {
  const layouts = [];
  const pipelines = [];
  const modules = [];
  const allocations = [];
  const groups = [];
  const writes = [];
  const scopes = [];
  const passes = [];
  const fenceCalls = [];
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
      maxComputeWorkgroupSizeX: 256,
      maxComputeInvocationsPerWorkgroup: 256,
      maxBindingsPerBindGroup: 1000,
      maxBindGroups: 4,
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
      return { ...desc, async getCompilationInfo() { return { messages: [] }; } };
    },
    async createComputePipelineAsync(desc) {
      pipelines.push(desc);
      return desc;
    },
    createBindGroup(desc) { groups.push(desc); return desc; },
    createBuffer({ size, usage, label }) {
      const buffer = {
        size, usage, label, destroyed: false, destroyCalls: 0,
        destroy() { buffer.destroyed = true; buffer.destroyCalls++; },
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
      beginComputePass() {
        const commands = [];
        const pass = { commands };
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
    device, layouts, pipelines, modules, allocations, groups, writes, scopes, passes, fenceCalls,
    encoder, loseDevice,
    pending() { let release; completion = new Promise((r) => { release = r; }); return release; },
  };
}

async function readyPass(m = mockDevice()) {
  const pass = await createCharacterShadowRefitPass(m.device, { source: SOURCE });
  return { m, pass };
}

function skinInput(vertexCount = 4) {
  const { positions, uvs, model } = planFixture();
  const skinWeights = new Float32Array(vertexCount * 4);
  const bindNormals = new Float32Array(vertexCount * 3);
  for (let i = 0; i < vertexCount; i++) {
    skinWeights[i * 4] = 1;
    bindNormals[i * 3 + 1] = 1;
  }
  return {
    source: {
      boneCount: 1,
      uvs: uvs.slice(0, vertexCount * 2),
      skinData: {
        vertexCount,
        bindPositions: positions.slice(0, vertexCount * 3),
        bindNormals,
        skinIndices: new Uint32Array(vertexCount * 4),
        skinWeights,
      },
    },
    pose: { vertexCount, boneMatrices: model, bindMatrixInverse: model, matrixWorld: model },
    previousPositions: positions.slice(0, vertexCount * 3),
  };
}

test('refit borrows real skin pose bindings without uploads and only the owner destroys them', async () => {
  const { m, pass } = await readyPass();
  const owner = await createCharacterSkinPoseOwner(m.device);
  const fixture = planFixture();
  const input = skinInput();
  const output = m.device.createBuffer({ size: fixture.packetFloats * 4, usage: STORAGE | COPY_DST });
  let borrowed;
  for (let frame = 0; frame < 2; frame++) {
    const encoder = m.encoder();
    const gpuSkinPublication = owner.encode(encoder, input);
    const buffers = readCharacterSkinPose(gpuSkinPublication, { device: m.device, encoder });
    if (borrowed) assert.equal(buffers.pose, borrowed.pose, 'owner reuses pose across submitted frames');
    borrowed = buffers;
    const writesBefore = m.writes.length;
    const publication = pass.encode(encoder, {
      ...fixture, gpuSkinPublication, outputBuffer: output,
      outputBaseFloats: 0, outputFloatCapacity: fixture.packetFloats,
    });
    assert.ok(isCharacterShadowRefitPublication(publication));
    const groups = [...new Set(encoder.id.passes.at(-1).commands
      .filter(command => command.op === 'bind').map(command => command.group))];
    assert.equal(groups.length, 1 + fixture.plan.levels.length);
    for (const group of groups) {
      assert.equal(group.layout, pass.sharedBGL);
      assert.equal(group.entries.find(entry => entry.binding === 1).resource.buffer, buffers.pose);
    }
    const writes = m.writes.slice(writesBefore);
    const ownerBuffers = m.allocations.filter(buffer => buffer.label?.startsWith('character skin '));
    assert.ok(writes.length > 0, 'refit still uploads its own uniforms/topology');
    assert.ok(writes.every(write => !ownerBuffers.includes(write.buffer)), 'refit never writes owner buffers');
    assert.equal(m.allocations.some(buffer => buffer.label === 'character-shadow-refit-pose'), false);
    pass.afterSubmit(encoder);
    owner.afterSubmit(encoder);
  }
  const owned = m.allocations.filter(buffer => buffer.label?.startsWith('character skin '));
  const refitOwned = m.allocations.filter(buffer => buffer.label?.startsWith('character-shadow-refit'));
  const releaseRefit = m.pending();
  const refitDisposal = pass.dispose();
  await Promise.resolve();
  assert.ok(refitOwned.every(buffer => buffer.destroyCalls === 0));
  releaseRefit();
  await refitDisposal;
  assert.ok(refitOwned.every(buffer => buffer.destroyCalls === 1));
  assert.ok(owned.every(buffer => buffer.destroyCalls === 0));
  assert.equal(borrowed.pose.destroyed, false);
  const releaseOwner = m.pending();
  const ownerDisposal = owner.dispose();
  assert.equal(owner.dispose(), ownerDisposal, 'owner disposal is idempotent');
  assert.ok(owned.every(buffer => buffer.destroyCalls === 0), 'borrowed buffers survive until owner drain');
  releaseOwner();
  await ownerDisposal;
  assert.ok(owned.every(buffer => buffer.destroyCalls === 1));
  assert.equal(output.destroyCalls, 0);
});

for (const invalid of ['vertex count', 'foreign device', 'foreign encoder', 'forged', 'submitted', 'aborted', 'disposed']) {
  test(`refit rejects ${invalid} skin publication before GPU side effects`, async () => {
    const { m, pass } = await readyPass();
    const skinMock = invalid === 'foreign device' ? mockDevice() : m;
    const owner = await createCharacterSkinPoseOwner(skinMock.device);
    const fixture = planFixture();
    const output = m.device.createBuffer({ size: fixture.packetFloats * 4, usage: STORAGE | COPY_DST });
    const skinEncoder = skinMock.encoder();
    let gpuSkinPublication = owner.encode(skinEncoder, skinInput(invalid === 'vertex count' ? 3 : 4));
    const encoder = invalid === 'foreign encoder' ? m.encoder() : skinEncoder;
    if (invalid === 'forged') gpuSkinPublication = Object.freeze(Object.create(null));
    if (invalid === 'submitted') owner.afterSubmit(skinEncoder);
    if (invalid === 'aborted') owner.abort(skinEncoder);
    if (invalid === 'disposed') await owner.dispose();
    const events = () => [m.writes.length, m.allocations.length, m.groups.length, m.passes.length];
    const before = events();
    assert.throws(() => pass.encode(encoder, {
      ...fixture, gpuSkinPublication, outputBuffer: output,
      outputBaseFloats: 0, outputFloatCapacity: fixture.packetFloats,
    }), invalid === 'vertex count' ? /external pose topology mismatch/ : /Invalid, stale or foreign/);
    assert.deepEqual(events(), before);
    await pass.dispose();
    await owner.dispose();
    assert.equal(output.destroyCalls, 0);
  });
}

test('failed initialization drains all sibling compilers before rejecting', async () => {
  const m = mockDevice();
  const releases = [];
  m.device.createComputePipelineAsync = descriptor => {
    if (descriptor.compute.entryPoint === 'shadowRefitReset') throw Error('compiler rejected');
    return new Promise(resolve => releases.push(() => resolve(descriptor)));
  };
  let settled = false;
  const pending = createCharacterShadowRefitPass(m.device,{source:SOURCE});
  const observed = pending.then(() => { settled=true; }, () => { settled=true; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(releases.length,3,'synchronous failure must not skip sibling admission');
  assert.equal(settled,false);
  assert.equal(m.scopes.length,1,'pipeline error scope remains owned until compilation drains');
  releases.splice(0,2).forEach(release => release());
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(settled,false);
  releases[0]();
  await assert.rejects(pending,/compiler rejected/);
  await observed;
  assert.equal(m.scopes.length,0);
});

test('shared BGL and four async entry pipelines match Vulkan-validated contract', async () => {
  const { m, pass } = await readyPass();
  assert.equal(m.layouts.length, 1);
  assert.equal(pass.sharedBGL, m.layouts[0]);
  assert.deepEqual(m.layouts[0].entries.map((e) => [
    e.binding, e.buffer.type, e.buffer.minBindingSize ?? null,
  ]), [
    [0, 'uniform', 96],
    [1, 'read-only-storage', null],
    [2, 'storage', null],
    [3, 'read-only-storage', null],
    [4, 'storage', null],
    [5, 'storage', 4],
  ]);
  assert.deepEqual(m.pipelines.map((p) => p.compute.entryPoint), [
    'shadowRefitReset', 'shadowRefitTransform', 'shadowRefitLeaves', 'shadowRefitReduce',
  ]);
  assert.ok(m.pipelines.every((p) => p.layout.bindGroupLayouts[0] === m.layouts[0]));
  assert.equal(m.scopes.length, 0);
  assert.equal(m.modules[0].code, SOURCE);
});

test('status observation is private, current-encoder owned and copyable without exposing buffer handles', async () => {
  const { m, pass } = await readyPass();
  const { plan, positions, uvs, model, packetFloats } = planFixture();
  const outputBuffer = m.device.createBuffer({ size: packetFloats * 4, usage: STORAGE | COPY_DST });
  const encoder = m.encoder(), copies = [];
  const publication = pass.encode(encoder, { plan, positions, uvs, model, outputBuffer,
    outputBaseFloats: 0, outputFloatCapacity: packetFloats });
  const monitor = { encode: (owner, status) => { copies.push({ owner, status }); return true; } };
  assert.throws(() => pass.observeStatus(m.encoder(), publication, monitor), /foreign/);
  assert.throws(() => pass.observeStatus(encoder, {}, monitor), /foreign/);
  assert.equal(pass.observeStatus(encoder, publication, monitor), true);
  assert.equal(copies[0].owner, encoder);
  assert.equal(copies[0].status.size, 4);
  assert.equal(copies[0].status.usage & 4, 4);
  assert.deepEqual(Object.keys(publication), []);
  pass.afterSubmit(encoder);
  assert.throws(() => pass.observeStatus(encoder, publication, monitor), /stale/);
  await pass.dispose();
});

test('preflight rejects invalid source/plan/output before GPU events', async () => {
  const bad = mockDevice();
  await assert.rejects(createCharacterShadowRefitPass(bad.device, { source: '' }), /nonempty/);
  assert.equal(bad.layouts.length, 0);
  assert.equal(bad.pipelines.length, 0);
  assert.equal(bad.writes.length, 0);

  const low = mockDevice({ limits: { maxStorageBuffersPerShaderStage: 4 } });
  await assert.rejects(createCharacterShadowRefitPass(low.device, { source: SOURCE }), /limits/);

  const { m, pass } = await readyPass();
  const { plan, positions, uvs, model, packetFloats } = planFixture();
  const encoder = m.encoder();
  const before = {
    writes: m.writes.length,
    passes: m.passes.length,
    alloc: m.allocations.length,
  };
  const badOutput = { size: packetFloats * 4, usage: STORAGE };
  assert.throws(() => pass.encode(encoder, {
    plan, positions, uvs, model, outputBuffer: badOutput,
    outputBaseFloats: 0, outputFloatCapacity: packetFloats,
  }), /STORAGE\|COPY_DST/);
  assert.throws(() => pass.encode(encoder, {
    plan, positions, uvs, model: new Float32Array(15),
    outputBuffer: m.device.createBuffer({size:packetFloats*4,usage:STORAGE|COPY_DST}),
    outputBaseFloats: 0, outputFloatCapacity: packetFloats,
  }), /model/);
  const tiny = m.device.createBuffer({ size: 16, usage: STORAGE | COPY_DST });
  assert.throws(() => pass.encode(encoder, {
    plan, positions, uvs, model, outputBuffer: tiny,
    outputBaseFloats: 0, outputFloatCapacity: 4,
  }), /capacity|outputFloatCapacity|addressing/);
  assert.equal(m.writes.length, before.writes);
  assert.equal(m.passes.length, before.passes);
  assert.equal(m.allocations.filter((b) => b.label?.startsWith('character-shadow-refit')).length, 0);
});

test('encode binding layout, dispatch order, and distinct body/level uniforms', async () => {
  const { m, pass } = await readyPass();
  const { plan, positions, uvs, model, packetFloats } = planFixture();
  const base = 8;
  const output = m.device.createBuffer({
    size: (base + packetFloats) * 4,
    usage: STORAGE | COPY_DST,
    label: 'borrowed-output',
  });
  const encoder = m.encoder();
  const publication = pass.encode(encoder, {
    plan, positions, uvs, model, outputBuffer: output,
    outputBaseFloats: base, outputFloatCapacity: base + packetFloats,
  });

  assert.ok(isCharacterShadowRefitPublication(publication));
  assert.equal('statusBuffer' in publication, false);
  assert.equal(publication.ready, undefined);
  assert.equal(publication.validated, undefined);

  assert.equal(m.passes.length, 1);
  const ops = m.passes[0].commands.filter((c) => c.op !== 'end');
  const pipelines = ops.filter((c) => c.op === 'pipeline').map((c) => c.pipeline.compute.entryPoint);
  assert.deepEqual(pipelines, [
    'shadowRefitReset', 'shadowRefitTransform', 'shadowRefitLeaves',
    ...plan.levels.map(() => 'shadowRefitReduce'),
  ]);
  const dispatches = ops.filter((c) => c.op === 'dispatch').map((c) => c.args);
  assert.deepEqual(dispatches[0], [1, 1, 1]);
  assert.deepEqual(dispatches[1], [Math.ceil(plan.vertexCount / 128), 1, 1]);
  assert.deepEqual(dispatches[2], [Math.ceil(plan.triCount / 128), 1, 1]);
  for (let i = 0; i < plan.levels.length; i++) {
    assert.deepEqual(dispatches[3 + i], [Math.ceil(plan.levels[i].count / 128), 1, 1]);
  }

  const bodyUniform = m.allocations.find((b) => b.label === 'character-shadow-refit-body-uniform');
  const levelUniforms = m.allocations.filter((b) => b.label?.startsWith('character-shadow-refit-level-uniform'));
  assert.ok(bodyUniform);
  assert.equal(levelUniforms.length, plan.levels.length);
  assert.equal(new Set([bodyUniform, ...levelUniforms]).size, 1 + plan.levels.length);

  const boundUniforms = m.groups.map((g) => g.entries[0].resource.buffer);
  assert.ok(boundUniforms.includes(bodyUniform));
  for (const level of levelUniforms) assert.ok(boundUniforms.includes(level));

  for (const group of m.groups) {
    assert.deepEqual(group.entries.map((e) => e.binding), [0, 1, 2, 3, 4, 5]);
    assert.equal(group.entries[4].resource.buffer, output);
    assert.equal(group.entries[5].resource.buffer.label, 'character-shadow-refit-status');
    assert.equal(group.layout, pass.sharedBGL);
  }

  const topoWrite = m.writes.find((w) => w.buffer === output);
  assert.ok(topoWrite);
  assert.equal(topoWrite.offset, base * 4);
  assert.equal(topoWrite.data.byteLength, plan.topology.byteLength);
});

test('repeated pose/UV rewriting reuses plan/output/base resources and reseeds topology once', async () => {
  const { m, pass } = await readyPass();
  const { plan, positions, uvs, model, packetFloats } = planFixture();
  const output = m.device.createBuffer({
    size: packetFloats * 4, usage: STORAGE | COPY_DST, label: 'borrowed-output',
  });
  const first = m.encoder();
  pass.encode(first, {
    plan, positions, uvs, model, outputBuffer: output,
    outputBaseFloats: 0, outputFloatCapacity: packetFloats,
  });
  pass.afterSubmit(first);
  const ownedAfterFirst = m.allocations.filter((b) => b.label?.startsWith('character-shadow-refit')).length;
  const topoWrites = m.writes.filter((w) => w.buffer === output).length;
  const metaBuffer = m.allocations.find((b) => b.label === 'character-shadow-refit-metadata');
  const metaWrites = m.writes.filter((w) => w.buffer === metaBuffer).length;

  const nextPose = new Float32Array(positions);
  nextPose[0] = 3.5;
  const nextUvs = new Float32Array(uvs);
  nextUvs[0] = -0;
  const nextModel = new Float32Array(model);
  nextModel[12] = 9;
  const second = m.encoder();
  pass.encode(second, {
    plan, positions: nextPose, uvs: nextUvs, model: nextModel, outputBuffer: output,
    outputBaseFloats: 0, outputFloatCapacity: packetFloats,
  });

  assert.equal(
    m.allocations.filter((b) => b.label?.startsWith('character-shadow-refit')).length,
    ownedAfterFirst,
  );
  assert.equal(m.writes.filter((w) => w.buffer === output).length, topoWrites);
  assert.equal(m.writes.filter((w) => w.buffer === metaBuffer).length, metaWrites);

  const poseBuffer = m.allocations.find((b) => b.label === 'character-shadow-refit-pose');
  const poseWrites = m.writes.filter((w) => w.buffer === poseBuffer);
  assert.equal(poseWrites.length, 2);
  const firstPose = new Float32Array(poseWrites[0].data.buffer, poseWrites[0].data.byteOffset, plan.vertexCount * 5);
  const secondPose = new Float32Array(poseWrites[1].data.buffer, poseWrites[1].data.byteOffset, plan.vertexCount * 5);
  assert.equal(firstPose[0], 0);
  assert.equal(secondPose[0], 3.5);
  assert.equal(secondPose[plan.vertexCount * 3], -0);
  assert.ok(Object.is(secondPose[plan.vertexCount * 3], -0));

  const body = m.allocations.find((b) => b.label === 'character-shadow-refit-body-uniform');
  const bodyWrites = m.writes.filter((w) => w.buffer === body);
  assert.equal(bodyWrites.length, 2);
  const secondModel = new Float32Array(bodyWrites[1].data.buffer, bodyWrites[1].data.byteOffset, 16);
  assert.equal(secondModel[12], 9);

  nextPose[0] = 99;
  nextUvs[0] = 99;
  nextModel[12] = 99;
  assert.equal(secondPose[0], 3.5);
});

test('plan swaps and overlapping packet regions reseed cached topology', async () => {
  const { m, pass } = await readyPass();
  const a = planFixture();
  const indices = new Uint32Array([0, 1, 2]);
  const packet = createCharacterShadowBvh(a.positions, indices);
  const b = createCharacterShadowGpuPlan(packet, indices, 4);
  const capacity = a.packetFloats + 8;
  const output = m.device.createBuffer({ size: capacity * 4, usage: STORAGE | COPY_DST });
  for (const [plan, base] of [[a.plan, 0], [b, 0], [a.plan, 0], [b, 8], [a.plan, 0]]) {
    const encoder = m.encoder();
    pass.encode(encoder, { ...a, plan, outputBuffer: output,
      outputBaseFloats: base, outputFloatCapacity: capacity });
    pass.afterSubmit(encoder);
  }
  const seeds = m.writes.filter((write) => write.buffer === output);
  assert.equal(seeds.length, 5);
  assert.deepEqual(seeds.map((write) => write.offset), [0, 0, 0, 32, 0]);
  assert.deepEqual(seeds[4].data, new Uint8Array(a.plan.topology.buffer));
  await pass.dispose();
});

test('external CPU packet writes require idle output invalidation and reseed on GPU reuse', async () => {
  const { m, pass } = await readyPass();
  const a = planFixture();
  const output = m.device.createBuffer({ size: a.packetFloats * 4, usage: STORAGE | COPY_DST });
  const input = { ...a, outputBuffer: output, outputBaseFloats: 0, outputFloatCapacity: a.packetFloats };
  const first = m.encoder(); pass.encode(first, input);
  assert.throws(() => pass.invalidateOutput(output), /idle owner/);
  pass.afterSubmit(first);
  pass.invalidateOutput(output);
  const second = m.encoder(); pass.encode(second, input); pass.afterSubmit(second);
  assert.equal(m.writes.filter(write => write.buffer === output).length, 2);
  await pass.dispose();
  assert.throws(() => pass.invalidateOutput(output), /idle owner/);
});

test('encoder duplicate and reentry reject without extra dispatches', async () => {
  const { m, pass } = await readyPass();
  const { plan, positions, uvs, model, packetFloats } = planFixture();
  const output = m.device.createBuffer({
    size: packetFloats * 4, usage: STORAGE | COPY_DST,
  });
  const encoder = m.encoder();
  pass.encode(encoder, {
    plan, positions, uvs, model, outputBuffer: output,
    outputBaseFloats: 0, outputFloatCapacity: packetFloats,
  });
  const passes = m.passes.length;
  assert.throws(() => pass.encode(encoder, {
    plan, positions, uvs, model, outputBuffer: output,
    outputBaseFloats: 0, outputFloatCapacity: packetFloats,
  }), /duplicate/);
  assert.equal(m.passes.length, passes);
  pass.afterSubmit(encoder);

  const hook = m.encoder();
  const original = hook.beginComputePass.bind(hook);
  hook.beginComputePass = (...args) => {
    assert.throws(() => pass.encode(m.encoder(), {
      plan, positions, uvs, model, outputBuffer: output,
      outputBaseFloats: 0, outputFloatCapacity: packetFloats,
    }), /reentry/);
    return original(...args);
  };
  pass.encode(hook, {
    plan, positions, uvs, model, outputBuffer: output,
    outputBaseFloats: 0, outputFloatCapacity: packetFloats,
  });
});

test('dispose fences owned resources and never destroys borrowed output', async () => {
  const { m, pass } = await readyPass();
  const { plan, positions, uvs, model, packetFloats } = planFixture();
  const output = m.device.createBuffer({
    size: packetFloats * 4, usage: STORAGE | COPY_DST, label: 'borrowed-output',
  });
  const encoder=m.encoder();
  pass.encode(encoder, {
    plan, positions, uvs, model, outputBuffer: output,
    outputBaseFloats: 0, outputFloatCapacity: packetFloats,
  });
  pass.afterSubmit(encoder);
  const owned = m.allocations.filter((b) => b.label?.startsWith('character-shadow-refit'));
  assert.ok(owned.length > 0);
  const release = m.pending();
  const done = pass.dispose();
  await Promise.resolve();
  assert.equal(m.fenceCalls.length, 1);
  assert.ok(owned.every((b) => !b.destroyed));
  assert.equal(output.destroyed, false);
  release();
  await done;
  assert.ok(owned.every((b) => b.destroyed));
  assert.equal(output.destroyed, false);
  assert.throws(() => pass.encode(m.encoder(), {
    plan, positions, uvs, model, outputBuffer: output,
    outputBaseFloats: 0, outputFloatCapacity: packetFloats,
  }), /disposed/);
});

test('failed dispose fence retains ownership for retry and encode failure keeps cache', async () => {
  const m = mockDevice({ fenceError: true });
  const pass = await createCharacterShadowRefitPass(m.device, { source: SOURCE });
  const { plan, positions, uvs, model, packetFloats } = planFixture();
  const output = m.device.createBuffer({
    size: packetFloats * 4, usage: STORAGE | COPY_DST, label: 'borrowed-output',
  });
  const encoder=m.encoder();
  pass.encode(encoder, {
    plan, positions, uvs, model, outputBuffer: output,
    outputBaseFloats: 0, outputFloatCapacity: packetFloats,
  });
  pass.afterSubmit(encoder);
  const owned = m.allocations.filter((b) => b.label?.startsWith('character-shadow-refit'));
  await assert.rejects(pass.dispose(), /fence rejected/);
  assert.ok(owned.every((b) => !b.destroyed));
  assert.equal(output.destroyed, false);

  // Clear fence error for retry path via second dispose after recovering queue.
  m.device.queue.onSubmittedWorkDone = () => Promise.resolve();
  await pass.dispose();
  assert.ok(owned.every((b) => b.destroyed));
  assert.equal(output.destroyed, false);
});

test('unsubmitted encoders cannot overwrite input resources; status tokens are private and one-shot',async()=>{
  const {m,pass}=await readyPass();
  const {plan,positions,uvs,model,packetFloats}=planFixture();
  const output=m.device.createBuffer({size:packetFloats*4,usage:STORAGE|COPY_DST});
  const input={plan,positions,uvs,model,outputBuffer:output,outputBaseFloats:0,outputFloatCapacity:packetFloats};
  const first=m.encoder(),publication=pass.encode(first,input),writes=m.writes.length;
  assert.deepEqual(Object.keys(publication),[]);
  assert.throws(()=>pass.encode(m.encoder(),input),/not been submitted/);
  assert.equal(m.writes.length,writes);
  assert.throws(()=>pass.dispose(),/outstanding encoder/);
  assert.throws(()=>pass.afterSubmit(m.encoder()),/owner/);
  const calls=[],admission={reduceBuffer(encoder,status){calls.push({encoder,status});}};
  assert.throws(()=>pass.reduceStatus(first,{},admission),/foreign/);
  pass.reduceStatus(first,publication,admission);
  assert.equal(calls[0].encoder,first);
  assert.equal(calls[0].status.label,'character-shadow-refit-status');
  assert.throws(()=>pass.reduceStatus(first,publication,admission),/repeated/);
  pass.afterSubmit(first);
  assert.throws(()=>pass.reduceStatus(first,publication,admission),/stale/);
  const second=m.encoder();pass.encode(second,input);pass.afterSubmit(second);
  await pass.dispose();
});

test('snapshot getters and partial encoding failures cannot reenter or reuse a damaged owner',async()=>{
  const {m,pass}=await readyPass();
  const {plan,positions,uvs,model,packetFloats}=planFixture();
  const output=m.device.createBuffer({size:packetFloats*4,usage:STORAGE|COPY_DST});
  const input={plan,positions,uvs,model,outputBuffer:output,outputBaseFloats:0,outputFloatCapacity:packetFloats};
  const observed={...input,get plan(){assert.throws(()=>pass.encode(m.encoder(),input),/reentry/);return plan;}};
  const encoder=m.encoder();pass.encode(encoder,observed);pass.afterSubmit(encoder);
  const bad=m.encoder();bad.beginComputePass=()=>{throw Error('injected encode failure');};
  assert.throws(()=>pass.encode(bad,input),/injected/);
  assert.throws(()=>pass.encode(m.encoder(),input),/disposed/);
  pass.abort(bad);await pass.dispose();assert.equal(output.destroyed,false);
});

test('unsafe arithmetic and oversized pose storage fail before allocations or writes',async()=>{
  const {m,pass}=await readyPass();
  const {plan,positions,uvs,model,packetFloats}=planFixture();
  const output=m.device.createBuffer({size:packetFloats*4,usage:STORAGE|COPY_DST});
  const overflow=positions.slice();overflow[0]=1e30;
  const large=model.slice();large[0]=1e30;
  assert.throws(()=>pass.encode(m.encoder(),{plan,positions:overflow,uvs,model:large,
    outputBuffer:output,outputBaseFloats:0,outputFloatCapacity:packetFloats}),/finite arithmetic budget/);
  assert.equal(m.writes.length,0);assert.equal(m.allocations.length,1);
  await pass.dispose();
  const low=mockDevice({limits:{maxStorageBufferBindingSize:512}}),limited=await readyPass(low);
  const pos=new Float32Array(300),index=new Uint32Array([0,1,2]);
  const packet=createCharacterShadowBvh(pos,index),bigPlan=createCharacterShadowGpuPlan(packet,index,100);
  const smallOutput=low.device.createBuffer({size:96,usage:STORAGE|COPY_DST});
  assert.throws(()=>limited.pass.encode(low.encoder(),{plan:bigPlan,positions:pos,uvs:new Float32Array(200),model,
    outputBuffer:smallOutput,outputBaseFloats:0,outputFloatCapacity:24}),/storage allocation/);
  assert.equal(low.writes.length,0);assert.equal(low.allocations.length,1);
  await limited.pass.dispose();
});
