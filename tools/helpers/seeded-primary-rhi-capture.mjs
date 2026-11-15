/** Descriptor-only QA observer. All GPU objects remain borrowed and untouched. */
export function encodeCapturedSeedPrimary(owner,inputs,encodeSeed,sourceGeneration){
  return owner.encode({encoder:inputs.encoder,sceneBindGroup:inputs.sceneBindGroup,primaryBindGroup:inputs.primaryBindGroup,
    frame:{uniforms:Float32Array.from(inputs.uniforms),targetWidth:inputs.targetWidth,targetHeight:inputs.targetHeight,
      viewport:inputs.viewport,targetGeneration:inputs.targetGeneration,viewSlot:inputs.viewSlot,sourceGeneration},encodeSeed});
}

export function createSeededPrimaryRhiCapture() {
  const sources = new WeakMap(), layouts = new WeakMap(), proxies = new WeakMap(), groupKeys = new WeakMap();
  const scenes = new Map();
  let trace = null, failure = null;
  const fail = message => { failure ??= new Error(message); };
  const clean = value => Array.isArray(value) ? value.map(clean) : value && typeof value === 'object'
    ? Object.fromEntries(Object.keys(value).filter(k=>k!=='label').sort().map(k=>[k,clean(value[k])])) : value;
  const layoutKey = layout => groupKeys.get(layout) ?? layout;

  function wrap(device) {
    if (proxies.has(device)) return proxies.get(device);
    const methods = new Map();
    const proxy = new Proxy(device, { get(target, key) {
      const value = Reflect.get(target, key, target);
      if (typeof value !== 'function') return value;
      if (methods.has(key)) return methods.get(key);
      let method = value.bind(target);
      if (key === 'createShaderModule') method = descriptor => {
        const code = descriptor.code;
        const module = value.call(target, descriptor);
        sources.set(module, code);
        return module;
      };
      if (key === 'createBindGroupLayout') method = descriptor => {
        const shape=clean({...descriptor,entries:[...descriptor.entries].sort((a,b)=>a.binding-b.binding)});
        const layout=value.call(target,descriptor);groupKeys.set(layout,JSON.stringify(shape));return layout;
      };
      if (key === 'createPipelineLayout') method = descriptor => {
        const groups = Object.freeze([...descriptor.bindGroupLayouts]);
        const layout = value.call(target, descriptor);
        layouts.set(layout, groups);
        return layout;
      };
      if (key === 'createComputePipelineAsync') method = async descriptor => {
        const isTrace = descriptor.compute?.entryPoint === 'traceMain';
        const source = isTrace ? sources.get(descriptor.compute.module) : null;
        const groups = isTrace && descriptor.layout !== 'auto' ? layouts.get(descriptor.layout) : null;
        const pipeline = await value.call(target, descriptor);
        if (isTrace) {
          if (typeof source !== 'string' || !source.length) fail('Trace shader source was not captured');
          else if (!groups?.[0] || !groups[1]) fail('Trace requires captured explicit scene and primary layouts');
          else if (trace && (trace.source !== source || layoutKey(trace.sceneBindGroupLayout) !== layoutKey(groups[0]) ||
            layoutKey(trace.primaryBindGroupLayout) !== layoutKey(groups[1]))) fail('Distinct incompatible second trace pipeline');
          else trace ??= Object.freeze({ source, sceneBindGroupLayout: groups[0], primaryBindGroupLayout: groups[1] });
        }
        return pipeline;
      };
      if (key === 'createBindGroup') method = descriptor => {
        const entries = [...descriptor.entries];
        const uniform = entries.find(entry => entry.binding === 0)?.resource;
        const sampler = entries.find(entry => entry.binding === 2)?.resource;
        const view = entries.find(entry => entry.binding === 3)?.resource;
        const candidate = uniform?.buffer?.size === 496 && sampler && view &&
          !('buffer' in sampler) && !('buffer' in view);
        const copy = candidate ? Object.freeze({ ...descriptor,
          layout: descriptor.layout,
          entries: Object.freeze(entries.map(entry => Object.freeze({ ...entry,
            resource: entry.resource?.buffer ? Object.freeze({ ...entry.resource }) : entry.resource }))),
        }) : null;
        const group = value.call(target, descriptor);
        if (copy) scenes.set(layoutKey(descriptor.layout), Object.freeze({
          sceneBindGroup: group, sceneBindGroupDescriptor: copy,
          groundSampler: sampler, groundTextureView: view,
        }));
        return group;
      };
      methods.set(key, method);
      return method;
    } });
    proxies.set(device, proxy);
    return proxy;
  }

  return Object.freeze({ wrap, snapshot() {
    if (failure) throw failure;
    if (!trace) throw new Error('Successful traceMain pipeline has not been captured');
    const scene = scenes.get(layoutKey(trace.sceneBindGroupLayout));
    if (!scene) throw new Error('Actual scene material bind group has not been captured');
    return Object.freeze({ ...trace, groundSampler: scene.groundSampler, groundTextureView: scene.groundTextureView });
  } });
}
