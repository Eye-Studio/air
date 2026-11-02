import {
  SPECULAR_RECONSTRUCTION_ABI as ABI,
  createSpecularReconstructionWGSL,
  packSpecularReconstructionParams,
} from '../shaders/webgpu/specular-reconstruction.mjs';

const INPUTS = ['coarseRadiance', 'primaryHit', 'primaryColor', 'primaryMaterial',
  'sampleCompletion', 'cellAdmission'];
const OUTPUTS = ['reconstructed', 'repairRequired'];
const THRESHOLDS = ['normalCosine', 'minimumRoughness', 'relativeDepth',
  'absoluteDepth', 'reflectivityTolerance', 'roughnessTolerance'];

/** Opt-in encoder adapter for the shared shader ABI, not a native host.
 * All textures and command submission belong to the caller. Pass GPUTextures,
 * not views. No admission certificates or completion nonces are generated here.
 * After submitting ALL preceding encodes, await retireSubmitted(). Later encodes
 * are excluded from that fence. Before dispose(), submit or discard all encoded
 * commands; disposal closes encoding immediately and asynchronously drains the
 * queue. Never submit discarded commands after their snapshots are retired.
 * Partial command-encoding failures must also be submitted or discarded.
 */
export async function createSpecularReconstructionPass({ device, label = 'specular-reconstruction' } = {}) {
  for (const method of ['createShaderModule', 'createBindGroupLayout', 'createPipelineLayout',
    'createComputePipelineAsync', 'createBuffer', 'createBindGroup']) {
    if (typeof device?.[method] !== 'function') throw new TypeError(`Missing device.${method}`);
  }
  if (typeof device.queue?.writeBuffer !== 'function'
    || typeof device.queue?.onSubmittedWorkDone !== 'function') throw new TypeError('Missing device queue methods');
  if (typeof label !== 'string') throw new TypeError('Pass label must be a string');

  const module = device.createShaderModule({ label, code: createSpecularReconstructionWGSL() });
  if (module.getCompilationInfo) {
    const errors = (await module.getCompilationInfo()).messages.filter(m => m.type === 'error');
    if (errors.length) throw new Error(`Specular reconstruction WGSL: ${errors.map(m => m.message).join('; ')}`);
  }
  // Numeric WebGPU flags keep this module importable in non-browser hosts.
  const layout = device.createBindGroupLayout({ label, entries: [
    { binding: 0, visibility: 4, buffer: { type: 'uniform', minBindingSize: ABI.uniformBytes } },
    ...INPUTS.map((_, i) => ({ binding: i + 1, visibility: 4,
      texture: { sampleType: i < 4 ? 'unfilterable-float' : 'uint', viewDimension: '2d', multisampled: false } })),
    ...OUTPUTS.map((_, i) => ({ binding: i + 7, visibility: 4,
      storageTexture: { access: 'write-only', format: i ? ABI.repairFormat : ABI.radianceFormat, viewDimension: '2d' } })),
  ] });
  const pipeline = await device.createComputePipelineAsync({ label,
    layout: device.createPipelineLayout({ label, bindGroupLayouts: [layout] }),
    compute: { module, entryPoint: ABI.entryPoint },
  });
  const owned = new Set();
  let closed = false, encoding = false, disposal;

  function idle() {
    if (encoding) throw new Error('Specular reconstruction encode is in progress');
  }
  function release(records) {
    const errors = [];
    for (const record of records) {
      if (!owned.has(record)) continue;
      try { record.buffer.destroy(); owned.delete(record); } catch (error) { errors.push(error); }
    }
    if (errors.length) throw new AggregateError(errors, 'Specular reconstruction cleanup');
  }
  function drain() {
    const records = [...owned];
    // Capture before invoking the queue, including under synchronous mock reentry.
    try {
      return Promise.resolve(device.queue.onSubmittedWorkDone()).then(() => release(records));
    } catch (error) { return Promise.reject(error); }
  }
  function retireSubmitted() {
    idle();
    if (closed) return disposal;
    return drain();
  }
  function dispose() {
    idle();
    if (disposal) return disposal;
    closed = true;
    // Publish the promise before invoking external queue code (reentrant-safe).
    disposal = Promise.resolve().then(drain);
    return disposal;
  }
  function encode(encoder, { viewOrigin, viewSize, nonce, thresholds = {}, inputs, outputs } = {}) {
    if (closed) throw new Error('Specular reconstruction disposed');
    idle();
    if (typeof encoder?.beginComputePass !== 'function') throw new TypeError('Compute encoder required');
    if (!thresholds || typeof thresholds !== 'object' || Array.isArray(thresholds))
      throw new TypeError('Reconstruction thresholds must be an object');
    const params = {};
    for (const key of Reflect.ownKeys(thresholds)) {
      if (!THRESHOLDS.includes(key)) throw new TypeError(`Unknown reconstruction threshold: ${String(key)}`);
      params[key] = thresholds[key];
    }
    if (viewOrigin === undefined) throw new TypeError('viewOrigin required');
    const bytes = packSpecularReconstructionParams({ ...params, origin: viewOrigin, size: viewSize, nonce });
    const packed = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const dispatch = [Math.ceil(packed.getUint32(8, true) / ABI.workgroupSize[0]),
      Math.ceil(packed.getUint32(12, true) / ABI.workgroupSize[1])];
    const textures = [...INPUTS.map(key => inputs?.[key]), ...OUTPUTS.map(key => outputs?.[key])];
    textures.forEach((texture, i) => {
      if (typeof texture?.createView !== 'function')
        throw new TypeError(`GPUTexture required: ${[...INPUTS, ...OUTPUTS][i]}`);
    });
    if (textures[6] === textures[7] || textures.slice(0, 6).some(t => t === textures[6] || t === textures[7]))
      throw new TypeError('Reconstruction outputs must not alias inputs or each other');
    encoding = true;
    let record, pass, referenced = false, failed = false, failure;
    try {
      const views = textures.map(texture => texture.createView());
      const buffer = device.createBuffer({ label, size: ABI.uniformBytes, usage: 64 | 8 });
      record = { buffer, group: null };
      owned.add(record);
      device.queue.writeBuffer(buffer, 0, bytes);
      record.group = device.createBindGroup({ label, layout, entries: [
        { binding: 0, resource: { buffer, size: ABI.uniformBytes } },
        ...views.map((resource, i) => ({ binding: i + 1, resource })),
      ] });
      pass = encoder.beginComputePass({ label });
      // Even partially encoded commands remain quarantined until caller retirement.
      referenced = true;
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, record.group);
      pass.dispatchWorkgroups(...dispatch, 1);
    } catch (error) { failed = true; failure = error; }
    finally {
      try { if (pass) pass.end(); } catch (error) {
        failure = failed ? new AggregateError([failure, error], 'Specular reconstruction encode') : error;
        failed = true;
      }
      if (record && !referenced) {
        try { release([record]); } catch (error) {
          failure = new AggregateError([failure, error], 'Specular reconstruction allocation');
          failed = true;
        }
      }
      encoding = false;
    }
    if (failed) throw failure;
  }
  return Object.freeze({ encode, retireSubmitted, dispose });
}
