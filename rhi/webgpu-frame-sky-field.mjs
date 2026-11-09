import {describeSkyRadianceField} from '../engine/render/sky-radiance-field-state.mjs';
import {createDiffuseSkyFieldBakeWGSL} from '../shaders/webgpu/diffuse-sky-field.mjs';
import {packSkyRadianceFieldBake} from './webgpu-sky-radiance-field.mjs';
import {packSkyRadianceFieldInput, skyRadianceInputLayoutDescriptor} from './webgpu-sky-radiance-input.mjs';
import {createPhaseFactoredSkyBakeWGSL} from '../shaders/webgpu/phase-factored-sky-field.mjs';

const MAX_TEXELS = 65536;

/** Frame-local radiance producer. CPU readiness means pipeline preparation,
 * NOT completed texels: encode() orders the bake before its consumers in the
 * caller-owned encoder. Caller still owns domain accuracy and error scopes.
 * An explicit sceneLayout borrows stage's sceneGroup unchanged: caller keeps
 * its camera/terrain/relief buffers immutable through the ticket's GPU fence.
 */
export function createWebGPUFrameSkyField({device, canonical, selectStageModuleSource,
  compile, revision, capabilities, maxResources = 3, representation = 'radiance', functionRange,
  packInput = packSkyRadianceFieldInput, sceneLayout: borrowedSceneLayout} = {}) {
  if (!device || typeof compile !== 'function' || typeof revision !== 'string' || !revision
    || !Number.isInteger(maxResources) || maxResources < 1 || maxResources > 8)
    throw TypeError('Frame sky field adapters, revision and bounded capacity required');
  if (!['radiance','phase-factored'].includes(representation)) throw TypeError('Unknown frame sky representation');
  if (typeof packInput !== 'function') throw TypeError('Frame sky input packer required');
  const borrowed = borrowedSceneLayout !== undefined;
  if (borrowed && (!borrowedSceneLayout || typeof borrowedSceneLayout !== 'object'))
    throw TypeError('Frame sky borrowed scene layout required');
  if (!capabilities || capabilities.worldGeometry !== true
    || typeof capabilities.globalRelief !== 'boolean' || capabilities.globalRelief && !borrowed
    || capabilities.cloudTransport !== false)
    throw Error('Frame sky field requires explicit world/cloud-free capabilities and borrowed layout for relief');
  const code = representation === 'phase-factored'
    ? createPhaseFactoredSkyBakeWGSL({canonical, functionRange, selectStageModuleSource})
    : createDiffuseSkyFieldBakeWGSL({canonical, selectStageModuleSource});
  if (!canonical.includes('fn uGravityBodyRadius() -> f32 { return u.characterParams.y; }')
    || code.includes('@group(0) @binding(18)') && (!borrowed || !capabilities.globalRelief))
    throw Error('Unsupported frame sky atmosphere source');
  let runtime = null, preparing = null, preparationFailure = null, closed = false, allocations = 0, retirements = 0;
  const slots = new Set(), tickets = new Set(), waiters = new Set(), errors = [];
  const notify = () => {for (const wake of waiters) wake(); waiters.clear();};
  const waitEmpty = async () => {while (tickets.size) await new Promise(resolve => waiters.add(resolve));};
  const destroySlot = slot => {
    slots.delete(slot);
    for (const resource of slot.resources.toReversed()) try {resource.destroy();} catch (error) {errors.push(error);}
    retirements++;
  };
  const prepare = () => {
    if (closed) return Promise.reject(Error('Frame sky field disposed'));
    if (runtime) return Promise.resolve();
    if (preparationFailure) return Promise.reject(preparationFailure);
    if (preparing) return preparing;
    preparing = Promise.resolve().then(async () => {
      const sceneLayout = borrowedSceneLayout ?? device.createBindGroupLayout({entries:[
        {binding:0, visibility:GPUShaderStage.COMPUTE, buffer:{type:'uniform', minBindingSize:512}},
        {binding:16, visibility:GPUShaderStage.COMPUTE, buffer:{type:'read-only-storage', minBindingSize:512}},
      ]});
      const fieldLayout = device.createBindGroupLayout({entries:[
        {binding:12, visibility:GPUShaderStage.COMPUTE, storageTexture:{access:'write-only', format:'rgba32float'}},
        {binding:13, visibility:GPUShaderStage.COMPUTE, buffer:{type:'uniform', minBindingSize:64}},
      ]});
      const consumerLayout = device.createBindGroupLayout(skyRadianceInputLayoutDescriptor());
      const layout = device.createPipelineLayout({bindGroupLayouts:[sceneLayout, fieldLayout]});
      const pipeline = await compile({code, layout, entryPoint:'bakeHouseSkyField', label:'frame-sky-field-bake'});
      if (!pipeline) throw Error('Frame sky compiler returned no pipeline');
      if (!closed) runtime = {sceneLayout, fieldLayout, consumerLayout, pipeline};
    }).catch(error => {preparationFailure = error; throw error;}).finally(() => {preparing = null;});
    return preparing;
  };
  const allocate = (width, height) => {
    const resources = [], own = resource => (resources.push(resource), resource);
    try {
      const frame = borrowed ? null : own(device.createBuffer({size:512, usage:GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST}));
      const config = own(device.createBuffer({size:64, usage:GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST}));
      const domain = own(device.createBuffer({size:80, usage:GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST}));
      const terrain = borrowed ? null : own(device.createBuffer({size:512, usage:GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST}));
      if (!borrowed) device.queue.writeBuffer(terrain, 0, new Float32Array(128));
      const texture = own(device.createTexture({label:'frame-sky-radiance', size:[width,height], format:'rgba32float',
        usage:GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING}));
      const view = texture.createView();
      const sceneGroup = borrowed ? null : device.createBindGroup({layout:runtime.sceneLayout, entries:[
        {binding:0, resource:{buffer:frame}}, {binding:16, resource:{buffer:terrain}},
      ]});
      const fieldGroup = device.createBindGroup({layout:runtime.fieldLayout, entries:[
        {binding:12, resource:view}, {binding:13, resource:{buffer:config}},
      ]});
      const consumerGroup = device.createBindGroup({layout:runtime.consumerLayout, entries:[
        {binding:0, resource:view}, {binding:1, resource:{buffer:domain}},
      ]});
      const slot = {width, height, resources, frame, config, domain, texture, sceneGroup, fieldGroup, consumerGroup, busy:false};
      slots.add(slot); allocations++; return slot;
    } catch (failure) {
      const cleanup = [];
      for (const resource of resources.toReversed()) try {resource.destroy();} catch (error) {cleanup.push(error);}
      if (cleanup.length) {errors.push(...cleanup); throw new AggregateError([failure, ...cleanup], 'Frame sky allocation cleanup');}
      throw failure;
    }
  };
  return Object.freeze({
    representation,
    prepare,
    stage({descriptor, renderOrigin, maxDistance, sceneGroup}) {
      if (closed) throw Error('Frame sky field disposed');
      const described = describeSkyRadianceField(descriptor);
      if (!described || !runtime || errors.length) return null;
      if (described.snapshot.modelRevision !== revision) throw Error('Frame sky model revision mismatch');
      const [width, height] = described.snapshot.resolution;
      if (width * height > MAX_TEXELS) throw RangeError('Frame sky texture budget exceeded');
      if (borrowed && (!sceneGroup || typeof sceneGroup !== 'object'))
        throw TypeError('Frame sky borrowed scene group required');
      let packed;
      if (borrowed) {
        if (!Array.isArray(renderOrigin) || renderOrigin.length !== 3 || !renderOrigin.every(Number.isFinite))
          throw TypeError('Invalid frame sky borrowed render origin');
        // Preserve the actual camera/terrain frame; subtract F64 before F32 conversion.
        const config = new Float32Array(16);
        config.set(described.snapshot.anchor.map((v, i) => v - renderOrigin[i]));
        config.set(described.snapshot.east, 4); config.set(described.snapshot.up, 8); config.set(described.snapshot.north, 12);
        if (!config.every(Number.isFinite)) throw RangeError('Sky bake packet overflows F32');
        packed = {config};
      } else packed = packSkyRadianceFieldBake(described.snapshot);
      const configuration = packInput(described.snapshot, renderOrigin, maxDistance, true);
      if (configuration === null) return null;
      if (!(configuration instanceof Float32Array) || configuration.length !== 20 || !configuration.every(Number.isFinite))
        throw Error('Frame sky input packer must return a finite 80-byte packet or null');
      let slot = [...slots].find(s => !s.busy && s.width === width && s.height === height);
      if (!slot) {
        const unused = [...slots].find(s => !s.busy);
        if (unused) {destroySlot(unused); if (errors.length) return null;}
        if (slots.size >= maxResources) return null;
        slot = allocate(width, height);
      }
      slot.busy = true;
      try {
        if (!borrowed) device.queue.writeBuffer(slot.frame, 0, packed.frame);
        device.queue.writeBuffer(slot.config, 0, packed.config);
        device.queue.writeBuffer(slot.domain, 0, configuration);
      } catch (error) {destroySlot(slot); throw error;}
      let state = 'staged', recordedEncoder = null;
      const ticket = {};
      tickets.add(ticket);
      const release = () => {slot.busy = false; state = 'released'; tickets.delete(ticket); notify();};
      return Object.freeze({
        descriptor:described.snapshot, configuration,
        get state() {return state;},
        get bindGroup() {
          if (state !== 'encoded' && state !== 'submitted') throw Error('Sky bake must precede its consumer');
          return slot.consumerGroup;
        },
        encode(encoder) {
          if (state !== 'staged') throw Error('Frame sky ticket already encoded or released');
          recordedEncoder = encoder; state = 'encoding';
          let pass;
          try {
            pass = encoder.beginComputePass({label:'frame-sky-radiance-bake'});
            pass.setPipeline(runtime.pipeline); pass.setBindGroup(0, borrowed ? sceneGroup : slot.sceneGroup); pass.setBindGroup(1, slot.fieldGroup);
            pass.dispatchWorkgroups(Math.ceil(width/8), Math.ceil(height/8));
            pass.end(); pass = null; state = 'encoded';
          } catch (error) {state = 'invalid'; if (pass) try {pass.end();} catch {} throw error;}
        },
        abort({discardedEncoder} = {}) {
          if (state !== 'staged' && !(['encoded', 'invalid'].includes(state) && recordedEncoder && discardedEncoder === recordedEncoder))
            throw Error('Encoded sky abort requires its discarded encoder; submitted tickets cannot abort');
          release();
        },
        submitted() {
          if (state !== 'encoded') throw Error('Only encoded sky tickets may submit');
          state = 'submitted';
          const completion = Promise.resolve().then(() => device.queue.onSubmittedWorkDone()).catch(async error => {
            errors.push(error); await device.lost; throw error;
          }).finally(release);
          completion.catch(() => {}); return completion;
        },
      });
    },
    get consumerLayout() {if (!runtime) throw Error('Frame sky pipeline not prepared'); return runtime.consumerLayout;},
    status() {return {closed, prepared:!!runtime, preparing:!!preparing, preparationFailure, resources:slots.size,
      liveTickets:tickets.size, allocations, retirements, errors:[...errors]};},
    async dispose() {
      closed = true; await waitEmpty();
      if (preparing) try {await preparing;} catch (error) {errors.push(error);}
      for (const slot of [...slots]) destroySlot(slot); runtime = null;
      if (errors.length) throw new AggregateError(errors, 'Frame sky retirement failed');
    },
  });
}
