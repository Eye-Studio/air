import { createRocketPlumeWGSL } from '../shaders/webgpu/rocket-plume.mjs';

export const MAX_ROCKET_PLUME_PARTICLES = 512;
export const MAX_ROCKET_PLUME_VIEWS = 16;
const STRIDE = 48, UNIFORM_BYTES = 96;

function bounded(value, min, max, label) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max)
    throw new RangeError(`Rocket plume ${label}`);
  return value;
}
function vector(value, min, max, label) {
  if ((!Array.isArray(value) && !(value instanceof Float32Array)) || value.length !== 3)
    throw new TypeError(`Rocket plume ${label} must have three components`);
  return Array.from(value, v => bounded(v, min, max, label));
}

/** Encoder-only browser WebGPU pass, not yet a native/scene integration.
 * Call beginFrame() only after previous encoders were submitted or discarded.
 * Queue writes are ordered after prior submissions; no per-frame GPU wait.
 * Disposal still requires caller-owned retirement. At most 16 nonempty views
 * per frame; each gets distinct 96B camera + 512*48B instance buffers. Pool size
 * reaches a bounded high-water mark; no per-frame GPU allocations after warmup.
 * By default one nonempty encode per encoder; explicit multi-view mode uses
 * distinct slots for stereo in the same encoder. No submit,
 * queue fence, GPU wait, error scope, attachment ownership, or postprocessing here.
 * Caller validates submission and fences before dispose(), including encode errors.
 *
 * Positions/radii are camera-relative metres in the SAME frame as column-major VP;
 * WebGPU clip depth [0,1], less-equal. Unit orthogonal cameraRight/cameraUp.
 * Bounds: |position|<=1e7, 0<radius<=1e5, |VP element|<=1e10, opacity [0,1].
 * Colors are unexposed linear RGB: flame [0,65504] emissive HDR, smoke [0,1]
 * authored lit color/coverage. litSmoke accepts prelit HDR smoke up to65504 and
 * uses analytic Beer coverage through each kernel; lighting stays in shared Rust.
 * No gamma, exposure, atmospheric simulation or GPU light loops here.
 * Caller emits smoke only in atmosphere. Approximate center-depth back-to-front
 * sorting; intersecting billboards are not order-independent volumetric transport.
 * Borrow matching single-sample attachments: rgba16float(default)/rgba8unorm/
 * bgra8unorm and depth32float(default)/depth24plus. Load/store after opaque depth,
 * before tone mapping; no depth writes or soft depth-intersection sampling.
 */
export async function createRocketPlumePass(device, {
  format = 'rgba16float', depthFormat = 'depth32float',
  metricDepth=false,allowMultipleViewsPerEncoder=false,litSmoke=false,
} = {}) {
  if(typeof metricDepth!=='boolean'||typeof allowMultipleViewsPerEncoder!=='boolean')throw TypeError('Rocket plume options');
  if(typeof litSmoke!=='boolean')throw TypeError('Rocket plume litSmoke');
  if (!['rgba16float', 'rgba8unorm', 'bgra8unorm'].includes(format)
    || !['depth32float', 'depth24plus'].includes(depthFormat))
    throw new RangeError('Rocket plume attachment formats');
  if (!device?.createRenderPipelineAsync || !device?.queue?.writeBuffer)
    throw new TypeError('Rocket plume WebGPU device');
  if ((device.limits?.maxBufferSize ?? 268435456) < MAX_ROCKET_PLUME_PARTICLES * STRIDE
    || (device.limits?.maxUniformBufferBindingSize ?? 65536) < UNIFORM_BYTES)
    throw new RangeError('Rocket plume device buffer limits');
  const module = device.createShaderModule({ label: 'rocket-plume', code: createRocketPlumeWGSL({metricDepth,litSmoke}) });
  if (module.getCompilationInfo) {
    const errors = (await module.getCompilationInfo()).messages.filter(m => m.type === 'error');
    if (errors.length) throw new Error(`Rocket plume WGSL: ${errors.map(m => m.message).join('; ')}`);
  }
  const blend = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' };
  const layout=metricDepth?device.createPipelineLayout({bindGroupLayouts:[device.createBindGroupLayout({entries:[
    {binding:0,visibility:3,buffer:{type:'uniform',minBindingSize:UNIFORM_BYTES}},
    {binding:1,visibility:2,texture:{sampleType:'unfilterable-float'}},
  ]})]}):'auto';
  const pipeline = await device.createRenderPipelineAsync({
    label: 'rocket-plume', layout,
    vertex: { module, entryPoint: 'plumeVertex', buffers: [{
      arrayStride: STRIDE, stepMode: 'instance', attributes: [
        { shaderLocation: 0, offset: 0, format: 'float32x4' },
        { shaderLocation: 1, offset: 16, format: 'float32x4' },
        { shaderLocation: 2, offset: 32, format: 'float32' },
      ],
    }] },
    fragment: { module, entryPoint: 'plumeFragment', targets: [{ format, blend: { color: blend,
      alpha: metricDepth?{srcFactor:'zero',dstFactor:'one',operation:'add'}:blend } }] },
    primitive: { topology: 'triangle-list', cullMode: 'none' },
    depthStencil: { format: depthFormat, depthWriteEnabled: false, depthCompare: 'less-equal' },
    multisample: { count: 1 },
  });
  const slots = [], owned = new Set(), encoders = new WeakSet();
  let next = 0, started = false, closed = false;
  function live() { if (closed) throw new Error('Rocket plume disposed'); }
  function release(buffers) {
    const errors = [];
    for (const buffer of buffers) {
      try { buffer.destroy(); owned.delete(buffer); } catch (e) { errors.push(e); }
    }
    if (errors.length) throw new AggregateError(errors, 'Rocket plume cleanup');
  }
  function allocate() {
    const buffers = [];
    const make = (size, usage) => {
      const buffer = device.createBuffer({ label: 'rocket-plume', size, usage });
      owned.add(buffer); buffers.push(buffer); return buffer;
    };
    try {
      const uniform = make(UNIFORM_BYTES, 64 | 8);
      const vertices = make(MAX_ROCKET_PLUME_PARTICLES * STRIDE, 32 | 8);
      const group = metricDepth?null:device.createBindGroup({ layout: pipeline.getBindGroupLayout(0),
        entries: [{ binding: 0, resource: { buffer: uniform, size: UNIFORM_BYTES } }] });
      return { uniform, vertices, group };
    } catch (e) {
      try { release(buffers); } catch (cleanup) {
        throw new AggregateError([e, cleanup], 'Rocket plume allocation');
      }
      throw e;
    }
  }
  function beginFrame() { live(); next = 0; started = true; }
  function encode(encoder, { colorView, depthView, viewProjection, cameraRight, cameraUp, particles,sceneHitView,viewport } = {}) {
    live();
    if (!Array.isArray(particles) || particles.length > MAX_ROCKET_PLUME_PARTICLES)
      throw new RangeError('Rocket plume particles must be an array of at most 512');
    if (!particles.length) return;
    if (!started) throw new Error('Rocket plume beginFrame required after caller retirement');
    if (!encoder || typeof encoder.beginRenderPass !== 'function' || !allowMultipleViewsPerEncoder&&encoders.has(encoder))
      throw new Error('Rocket plume invalid or duplicate encoder');
    if (!colorView || !depthView || colorView === depthView) throw new TypeError('Rocket plume attachments');
    if(metricDepth&&!sceneHitView)throw TypeError('Rocket plume metric depth requires sceneHitView');
    if(viewport&&(![viewport.x,viewport.y,viewport.width,viewport.height].every(Number.isSafeInteger)
      ||viewport.x<0||viewport.y<0||viewport.width<1||viewport.height<1))throw RangeError('Rocket plume viewport');
    if (!(viewProjection instanceof Float32Array) || viewProjection.length !== 16)
      throw new TypeError('Rocket plume viewProjection must be Float32Array(16)');
    const vp = Array.from(viewProjection, v => bounded(v, -1e10, 1e10, 'viewProjection'));
    const right = vector(cameraRight, -1, 1, 'cameraRight'), up = vector(cameraUp, -1, 1, 'cameraUp');
    const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
    if (Math.abs(dot(right, right) - 1) > 0.001 || Math.abs(dot(up, up) - 1) > 0.001
      || Math.abs(dot(right, up)) > 0.001) throw new RangeError('Rocket plume orthonormal camera basis');
    const rows = particles.map(p => {
      if (!p || !['flame', 'smoke'].includes(p.kind)) throw new RangeError('Rocket plume kind');
      const position = vector(p.position, -1e7, 1e7, 'position');
      const radius = bounded(p.radius, 0, 1e5, 'radius');
      if (Math.fround(radius) <= 0) throw new RangeError('Rocket plume positive f32 radius');
      const color = vector(p.color, 0, p.kind === 'flame' || litSmoke ? 65504 : 1, 'linear color');
      const opacity = bounded(p.opacity, 0, 1, 'opacity');
      const z = vp[2] * position[0] + vp[6] * position[1] + vp[10] * position[2] + vp[14];
      const w = vp[3] * position[0] + vp[7] * position[1] + vp[11] * position[2] + vp[15];
      return { position, radius, color, opacity, kind: p.kind === 'smoke' ? 1 : 0, depth: w > 0 ? z / w : -Infinity };
    }).sort((a, b) => b.depth - a.depth);
    if (next >= MAX_ROCKET_PLUME_VIEWS) throw new RangeError('Rocket plume frame view budget exceeded');
    const camera = new Float32Array(24);
    camera.set(vp); camera.set(right, 16); camera.set(up, 20);
    const data = new Float32Array(rows.length * STRIDE / 4);
    rows.forEach((p, i) => {
      const offset = i * STRIDE / 4;
      data.set([...p.position, p.radius, ...p.color, p.opacity, p.kind], offset);
    });
    const slot = slots[next] ?? (slots[next] = allocate());
    if(metricDepth&&slot.sceneHitView!==sceneHitView){
      slot.group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[
        {binding:0,resource:{buffer:slot.uniform,size:UNIFORM_BYTES}},{binding:1,resource:sceneHitView}]});
      slot.sceneHitView=sceneHitView;
    }
    next++; encoders.add(encoder); // Quarantine even partial writes/encoding until caller retirement.
    device.queue.writeBuffer(slot.uniform, 0, camera);
    device.queue.writeBuffer(slot.vertices, 0, data);
    const pass = encoder.beginRenderPass({ label: 'rocket-plume',
      colorAttachments: [{ view: colorView, loadOp: 'load', storeOp: 'store' }],
      depthStencilAttachment: { view: depthView, depthLoadOp: 'load', depthStoreOp: 'store' },
    });
    try {
      pass.setPipeline(pipeline); pass.setBindGroup(0, slot.group);
      if(viewport){pass.setViewport(viewport.x,viewport.y,viewport.width,viewport.height,0,1);
        pass.setScissorRect(viewport.x,viewport.y,viewport.width,viewport.height);}
      pass.setVertexBuffer(0, slot.vertices); pass.draw(6, rows.length, 0, 0);
    } finally { pass.end(); }
  }
  function dispose() { closed = true; release([...owned]); slots.length = 0; }
  return Object.freeze({ beginFrame, encode, dispose });
}
