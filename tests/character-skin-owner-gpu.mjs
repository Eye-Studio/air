import { createCharacterSkinPoseOwner, readCharacterSkinPose } from '../rhi/character-skin-pose.mjs';
import { createWaterFrameAdmissionPass } from '../rhi/water-frame-admission-pass.mjs';

const check = (value, message) => { if (!value) throw Error(message); };
const identity = () => Float32Array.from([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]);
const limitNames = ['maxStorageBuffersPerShaderStage', 'maxStorageBufferBindingSize', 'maxBufferSize',
  'maxComputeWorkgroupSizeX', 'maxComputeInvocationsPerWorkgroup', 'maxComputeWorkgroupsPerDimension',
  'maxBindingsPerBindGroup', 'maxBindGroups', 'maxUniformBuffersPerShaderStage', 'maxUniformBufferBindingSize'];
const limitsOf = limits => Object.fromEntries(limitNames.map(key => [key, limits[key]]));
const printable = values => Array.from(values, value => Number.isFinite(value) ? value : String(value));
function half(word) {
  const sign = word & 0x8000 ? -1 : 1, exponent = (word >>> 10) & 31, fraction = word & 1023;
  return sign * (exponent === 31 ? (fraction ? NaN : Infinity)
    : exponent === 0 ? fraction * 2 ** -24 : (1 + fraction / 1024) * 2 ** (exponent - 15));
}

export async function runCharacterSkinOwnerGpu(publish = () => {}) {
  const report = { state: 'running', ok: false, scope: 'production pose owner + scalar frame admission, four 1x1 frames',
    adapter: null, limits: null, cases: [], errors: [], validationErrors: [], uncapturedErrors: [], deviceLosses: [],
    retirement: { buffers: false, textures: false, maps: false, poseOwner: false, admissionOwner: false, device: false } };
  let device, owner, admission, scope = false, retiring = false, activeEncoder;
  const buffers = [], textures = [], maps = new Set(), tokens = new Set();
  const deadline = performance.now() + 45000;
  const emit = () => publish(report);
  async function bounded(promise, label, cleanup = false) {
    let timer;
    try {
      return await Promise.race([promise, new Promise((_, reject) => {
        timer = setTimeout(() => {
          device?.destroy();
          reject(Error(`Timeout: ${label}`));
        }, cleanup ? 5000 : Math.max(1, Math.min(10000, deadline - performance.now())));
      })]);
    } finally { clearTimeout(timer); }
  }
  const remember = buffer => (buffers.push(buffer), buffer);
  async function map(buffer) {
    const pending = buffer.mapAsync(GPUMapMode.READ);
    maps.add(pending);
    try {
      await bounded(pending, 'readback map');
      return buffer.getMappedRange().slice(0);
    } finally {
      if (buffer.mapState === 'mapped' || buffer.mapState === 'pending') buffer.unmap();
      await bounded(Promise.allSettled([pending]), 'cancel/drain map', true);
      maps.delete(pending);
    }
  }
  async function popScope() {
    if (!scope) return;
    scope = false;
    const error = await bounded(device.popErrorScope(), 'validation scope', retiring);
    if (error) report.validationErrors.push(error.message);
  }
  emit();
  try {
    check(navigator.gpu, 'WebGPU unavailable');
    const adapter = await bounded(navigator.gpu.requestAdapter(), 'request adapter');
    check(adapter, 'No WebGPU adapter');
    report.adapter = Object.fromEntries(['vendor', 'architecture', 'device', 'description', 'isFallbackAdapter']
      .map(key => [key, adapter.info?.[key] ?? adapter[key] ?? null]));
    report.limits = { adapter: limitsOf(adapter.limits) };
    const requested = adapter.requestDevice({ requiredLimits: { maxStorageBuffersPerShaderStage: 5 } });
    requested.then(value => { if (retiring) value.destroy(); }, () => {});
    device = await bounded(requested, 'request device');
    report.limits.device = limitsOf(device.limits);
    device.addEventListener('uncapturederror', event => { report.uncapturedErrors.push(event.error.message); emit(); });
    device.lost.then(info => { if (!retiring) { report.deviceLosses.push({ reason: info.reason, message: info.message }); emit(); } });
    const creatingOwner = createCharacterSkinPoseOwner(device);
    creatingOwner.then(value => { owner = value; if (retiring) value.dispose().catch(() => {}); }, () => {});
    owner = await bounded(creatingOwner, 'create production pose pipeline');
    device.pushErrorScope('validation'); scope = true;
    const creatingAdmission = createWaterFrameAdmissionPass(device, { bufferStatus: true });
    creatingAdmission.then(value => { admission = value; if (retiring) value.dispose().catch(() => {}); }, () => {});
    admission = await bounded(creatingAdmission, 'create production admission pipelines');
    await popScope();
    check(!report.validationErrors.length, 'Pipeline validation failed');
    const source = { boneCount: 1, uvs: new Float32Array([0.25, 0.5]), skinData: {
      vertexCount: 1, bindPositions: new Float32Array([2,0,0]), bindNormals: new Float32Array([0,2,0]),
      skinIndices: new Uint32Array(4), skinWeights: new Float32Array([1,0,0,0]),
    } };
    const colors = { candidate: [1,2,4,0.5], previous: [8,16,32,1], accumulated: [0.25,0.5,0.75,0.25] };
    const words = { candidate: [0x3c00,0x4000,0x4400,0x3800], previous: [0x4800,0x4c00,0x5000,0x3c00],
      accumulated: [0x3400,0x3800,0x3a00,0x3400], poison: [0x7e00,0x7e00,0x7e00,0x7e00] };
    const targets = Object.fromEntries(['candidate','previous','accumulated','output','history'].map(name => {
      const texture = device.createTexture({ label: name, size: [1,1], format: 'rgba16float',
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST });
      textures.push(texture); return [name, texture];
    }));
    const staging = remember(device.createBuffer({ label: 'pose and paired padded RGBA16F readback', size: 560,
      usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }));
    const poison = remember(device.createBuffer({ label: 'NaN staging poison', size: 560,
      usage: GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST }));
    device.queue.writeBuffer(poison, 0, new Uint32Array(140).fill(0x7fc00000));
    let shared;
    for (const [name, axis, rejected] of [['valid',null,0], ['position-overflow',0,1], ['normal-overflow',5,1], ['recovery',null,0]]) {
      device.pushErrorScope('validation'); scope = true;
      for (const [key, texture] of Object.entries(targets)) {
        const color = key === 'candidate' && rejected ? words.poison : words[key] ?? words.poison;
        device.queue.writeTexture({ texture }, new Uint16Array(color), { bytesPerRow: 8 }, [1,1]);
      }
      const bones = identity(); if (axis !== null) bones[axis] = Math.fround(3e38);
      check(Array.from(bones).every(Number.isFinite), 'Inputs must be finite f32');
      if (axis !== null) check(!Number.isFinite(Math.fround(bones[axis] * 2)), 'Overflow stimulus must exceed f32');
      const encoder = device.createCommandEncoder({ label: name }); activeEncoder = encoder;
      admission.begin(encoder);
      const publication = owner.encode(encoder, { source, pose: { boneMatrices: bones, bindMatrixInverse: identity(),
        matrixWorld: identity(), vertexCount: 1 }, previousPositions: new Float32Array([7,8,9]) });
      const pose = readCharacterSkinPose(publication, { device, encoder });
      check(pose.positions === pose.pose && (!shared || shared.positions === pose.positions && shared.status === pose.status
        && shared.normals === pose.normals), 'Source buffers must be shared across frames');
      shared = pose;
      admission.reduceBuffer(encoder, pose.status);
      admission.compose(encoder, Object.fromEntries(Object.entries(targets).map(([key, texture]) => [key, texture.createView()])), 1, 1);
      const token = admission.captureResult(encoder); tokens.add(token);
      encoder.copyBufferToBuffer(poison, 0, staging, 0, 560);
      encoder.copyTextureToBuffer({ texture: targets.output }, { buffer: staging, offset: 0, bytesPerRow: 256 }, [1,1]);
      encoder.copyTextureToBuffer({ texture: targets.history }, { buffer: staging, offset: 256, bytesPerRow: 256 }, [1,1]);
      encoder.copyBufferToBuffer(pose.status, 0, staging, 512, 4);
      encoder.copyBufferToBuffer(pose.positions, 0, staging, 516, 20);
      encoder.copyBufferToBuffer(pose.normals, 0, staging, 536, 12);
      device.queue.submit([encoder.finish()]);
      owner.afterSubmit(encoder); activeEncoder = null;
      await bounded(device.queue.onSubmittedWorkDone(), `${name} submission fence`);
      await popScope();
      check(!report.validationErrors.length && !report.uncapturedErrors.length && !report.deviceLosses.length, 'GPU errors before readback');
      const result = await bounded(admission.readResult(token), 'admission read');
      const data = await map(staging), status = new Uint32Array(data, 512, 1)[0];
      const output = Array.from(new Uint16Array(data, 0, 4), half);
      const history = Array.from(new Uint16Array(data, 256, 4), half);
      const positions = new Float32Array(data, 516, 5), normals = new Float32Array(data, 536, 3);
      const row = { name, expectedRejected: rejected, rejected: result.rejected, poseStatus: status,
        candidatePoisoned: rejected === 1,
        output: printable(output), history: printable(history), positions: printable(positions), normals: printable(normals), ok: false };
      report.cases.push(row); emit();
      check(status === rejected && result.rejected === rejected, `${name}: pose/admission status mismatch`);
      for (const [key, actual, expected] of [['output',output,colors[rejected ? 'previous' : 'candidate']],
        ['history',history,colors[rejected ? 'accumulated' : 'candidate']]]) {
        check(actual.every((value, index) => Number.isFinite(value) && value === expected[index]), `${name}: full ${key} mismatch`);
      }
      check(positions[3] === 0.25 && positions[4] === 0.5, `${name}: static UV corruption`);
      if (name === 'normal-overflow') {
        check([2,0,0].every((value, index) => positions[index] === value), 'Normal-only stimulus changed position');
      }
      if (name === 'position-overflow') {
        check([0,1,0].every((value, index) => normals[index] === value), 'Position-only stimulus changed normal');
      }
      if (!rejected) {
        check([2,0,0].every((value, index) => positions[index] === value)
          && [0,1,0].every((value, index) => normals[index] === value), `${name}: valid pose mismatch`);
      }
      row.ok = true;
      await bounded(admission.retireResult(token), 'retire admission result'); tokens.delete(token);
      emit();
    }
  } catch (error) { report.errors.push(String(error.stack ?? error)); }
  finally {
    retiring = true;
    const cleanup = async (name, action) => {
      try { await bounded(Promise.resolve().then(action), `retire ${name}`, true); report.retirement[name] = true; }
      catch (error) { report.errors.push(`Retirement ${name}: ${error.message}`); }
    };
    if (activeEncoder && owner) { try { owner.abort(activeEncoder); } catch {} }
    if (device) {
      try { await popScope(); } catch (error) { report.errors.push(error.message); }
      await cleanup('maps', async () => {
        for (const buffer of buffers) if (buffer.mapState !== 'unmapped') buffer.unmap();
        await Promise.allSettled([...maps]); maps.clear();
      });
      await cleanup('admissionOwner', async () => { if (admission) { for (const token of tokens) await admission.retireResult(token); await admission.dispose(); } });
      await cleanup('poseOwner', async () => { if (owner) await owner.dispose(); });
      await cleanup('buffers', async () => { await device.queue.onSubmittedWorkDone(); for (const buffer of buffers) buffer.destroy(); });
      await cleanup('textures', () => { for (const texture of textures) texture.destroy(); });
      device.destroy(); report.retirement.device = true;
      // Destruction cancels any operation whose bounded retirement failed.
      for (const buffer of buffers) { if (buffer.mapState !== 'unmapped') buffer.unmap(); buffer.destroy(); }
    }
    report.ok = report.cases.length === 4 && report.cases.every(row => row.ok)
      && [report.errors, report.validationErrors, report.uncapturedErrors, report.deviceLosses].every(errors => errors.length === 0)
      && Object.values(report.retirement).every(Boolean);
    report.state = 'complete'; emit();
  }
  return report;
}

if (typeof document !== 'undefined') {
  const button = document.querySelector('#run'), output = document.querySelector('#report');
  button.addEventListener('click', () => {
    button.disabled = true;
    runCharacterSkinOwnerGpu(report => { output.textContent = JSON.stringify(report, null, 2); })
      .catch(error => { output.textContent = JSON.stringify({ state: 'complete', ok: false, errors: [String(error.stack ?? error)] }); });
  }, { once: true });
}
