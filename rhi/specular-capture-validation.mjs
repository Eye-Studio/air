// CPU-only semantic preflight for decoded AIRSPC01, not WGSL or GPU validation.
const formats = { r32float: 4, rgba8unorm: 4, 'rgba8unorm-srgb': 4, rgba16float: 8, rgba32float: 16 };
const check = (ok, message) => { if (!ok) throw Error(`Specular capture: ${message}`); };
const uint = (n, min = 0) => Number.isSafeInteger(n) && n >= min && n <= 0xffffffff;
const safe = (n, min = 0) => Number.isSafeInteger(n) && n >= min;
const object = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const keys = (v, allowed) => object(v) && Object.keys(v).every(k => allowed.includes(k));
const list = v => Array.isArray(v) && v.length > 0;

function resource(r) {
  const d = r.descriptor;
  check(object(d) && list(r.parts), `resource descriptor/parts ${r.id}`);
  if (d.kind === 'buffer') {
    check(keys(d, ['kind', 'offset', 'size']) && safe(d.offset) && d.offset % 4 === 0
      && safe(d.size, 1) && d.size % 4 === 0 && Number.isSafeInteger(d.offset + d.size), `buffer descriptor ${r.id}`);
    check(r.parts.length === 1 && r.parts[0].bytes?.byteLength === d.size, `buffer extent ${r.id}`);
  } else {
    check(d.kind === 'texture' && keys(d, ['kind', 'width', 'height', 'layers', 'mipLevelCount', 'format'])
      && [d.width, d.height, d.layers, d.mipLevelCount].every(n => uint(n, 1))
      && Object.hasOwn(formats, d.format)
      && d.mipLevelCount <= Math.floor(Math.log2(Math.max(d.width, d.height))) + 1, `texture descriptor ${r.id}`);
    check(r.parts.length === d.layers * d.mipLevelCount, `mip/layer coverage ${r.id}`);
    const seen = new Set();
    for (const p of r.parts) {
      const key = `${p.mip}:${p.layer}`;
      check(uint(p.mip) && p.mip < d.mipLevelCount && uint(p.layer) && p.layer < d.layers && !seen.has(key), `mip/layer coverage ${r.id}`);
      seen.add(key);
      const w = Math.max(1, Math.floor(d.width / 2 ** p.mip)), h = Math.max(1, Math.floor(d.height / 2 ** p.mip));
      check(p.width === w && p.height === h && Number.isSafeInteger(w * h * formats[d.format])
        && p.bytes?.byteLength === w * h * formats[d.format], `texture part extent ${r.id}`);
    }
  }
  for (const p of r.parts) check(p.bytes instanceof Uint8Array && p.bytes.length > 0
    && (p.byteLength === undefined || p.byteLength === p.bytes.length)
    && (p.offset === undefined || uint(p.offset)), `decoded byte part ${r.id}`);
}

function sampler(d) {
  check(keys(d, ['label', 'addressModeU', 'addressModeV', 'addressModeW', 'magFilter', 'minFilter', 'mipmapFilter',
    'lodMinClamp', 'lodMaxClamp', 'compare', 'maxAnisotropy']), 'sampler descriptor');
  for (const k of ['addressModeU', 'addressModeV', 'addressModeW']) check(d[k] === undefined
    || ['clamp-to-edge', 'repeat', 'mirror-repeat'].includes(d[k]), 'sampler address mode');
  for (const k of ['magFilter', 'minFilter', 'mipmapFilter']) check(d[k] === undefined
    || ['nearest', 'linear'].includes(d[k]), 'sampler filter');
  const lo = d.lodMinClamp ?? 0, hi = d.lodMaxClamp ?? 32, aniso = d.maxAnisotropy ?? 1;
  check(Number.isFinite(lo) && Number.isFinite(hi) && lo >= 0 && hi >= lo
    && uint(aniso, 1) && aniso <= 16, 'sampler range');
  check(d.compare === undefined || ['never', 'less', 'equal', 'less-equal', 'greater', 'not-equal', 'greater-equal', 'always'].includes(d.compare), 'sampler comparison');
  if (aniso > 1) check(['magFilter', 'minFilter', 'mipmapFilter'].every(k => d[k] === 'linear'), 'anisotropic sampler filters');
}

/** Throws on invalid input; does not mutate capture or allocate GPU resources. */
export function validateSpecularCapture(capture) {
  check(capture?.schemaVersion === 1 && capture.kind === 'single-frame-specular-capture', 'unknown schema');
  const { frame: f, transport: t, manifest: m } = capture;
  check(object(f) && safe(f.serial, 1) && safe(f.viewSlot) && uint(f.viewWidth, 1) && uint(f.viewHeight, 1)
    && f.viewOffsetX === 0 && f.targetWidth === f.viewWidth && f.targetHeight === f.viewHeight, 'full-target mono frame');
  check(safe(capture.targetGeneration) && Array.isArray(capture.validationErrors) && capture.validationErrors.length === 0, 'capture status');
  check(list(capture.inputs) && list(capture.output) && capture.output.length === 1
    && capture.output[0].id === 'group1:9', 'output identity');
  const resources = new Map();
  for (const r of [...capture.inputs, ...capture.output]) {
    check(object(r) && /^group[012]:(0|[1-9]\d*)$/.test(r.id) && !resources.has(r.id), 'unique binding IDs');
    resource(r); resources.set(r.id, r);
  }
  check(capture.sampler?.id === 'group0:2' && !resources.has(capture.sampler.id), 'unique sampler binding ID');
  sampler(capture.sampler.descriptor);
  resources.set(capture.sampler.id, { descriptor: { kind: 'sampler' } });
  check(Array.isArray(capture.views), 'texture views');
  const views = new Map();
  for (const v of capture.views) {
    const d = resources.get(v.id)?.descriptor, vd = v.descriptor;
    check(d?.kind === 'texture' && !views.has(v.id) && keys(vd, ['label', 'format', 'dimension', 'aspect',
      'baseMipLevel', 'mipLevelCount', 'baseArrayLayer', 'arrayLayerCount', 'usage']), 'texture view descriptor');
    const baseMip = vd.baseMipLevel ?? 0, baseLayer = vd.baseArrayLayer ?? 0;
    const mipCount = vd.mipLevelCount ?? d.mipLevelCount - baseMip, layers = vd.arrayLayerCount ?? d.layers - baseLayer;
    const dimension = vd.dimension ?? (d.layers === 1 ? '2d' : '2d-array');
    check((vd.format === undefined || vd.format === d.format) && (vd.aspect === undefined || vd.aspect === 'all')
      && uint(baseMip) && uint(baseLayer) && uint(mipCount, 1) && uint(layers, 1)
      && baseMip + mipCount <= d.mipLevelCount && baseLayer + layers <= d.layers
      && ['2d', '2d-array', 'cube', 'cube-array'].includes(dimension)
      && (dimension !== '2d' || layers === 1)
      && (!dimension.startsWith('cube') || (d.width === d.height && layers % 6 === 0 && (dimension !== 'cube' || layers === 6)))
      && (vd.usage === undefined || uint(vd.usage, 1)), 'texture view range');
    views.set(v.id, { dimension, mipCount });
  }
  check([...resources].every(([id, r]) => r.descriptor.kind !== 'texture' || views.has(id)), 'complete texture views');
  const out = capture.output[0].descriptor;
  check(out.kind === 'texture' && out.width === f.targetWidth && out.height === f.targetHeight
    && out.layers === 1 && out.mipLevelCount === 1, 'output target extent');
  const p = t?.plan;
  check(object(p) && p.width === f.viewWidth && p.height === f.viewHeight && p.offsetX === 0
    && p.targetWidth === f.targetWidth && p.targetHeight === f.targetHeight, 'plan mono extent');
  check(uint(p.recordStride, 1) && p.recordStride % 16 === 0 && uint(p.capacity, 1)
    && Number.isSafeInteger(p.capacity * p.recordStride) && p.scratchBytes === p.capacity * p.recordStride
    && uint(p.parameterStride, 16) && Number.isInteger(Math.log2(p.parameterStride))
    && list(p.tiles) && uint(p.parameterBytes, 1) && p.parameterBytes === p.tiles.length * p.parameterStride, 'plan capacities');
  const scratch = resources.get('group2:0'), parameters = resources.get('group2:1');
  check(scratch?.descriptor.kind === 'buffer' && parameters?.descriptor.kind === 'buffer'
    && scratch.descriptor.offset === 0 && parameters.descriptor.offset === 0
    && scratch.descriptor.size >= p.scratchBytes && parameters.descriptor.size >= p.parameterBytes, 'required scratch/parameters capacities');
  const bytes = parameters.parts[0].bytes, words = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const events = [], offsets = new Set(); let area = 0;
  for (const [i, tile] of p.tiles.entries()) {
    check(object(tile) && uint(tile.x) && uint(tile.y) && uint(tile.width, 1) && uint(tile.height, 1)
      && tile.x + tile.width <= p.width && tile.y + tile.height <= p.height
      && tile.width * tile.height <= p.capacity && tile.workgroupsX === Math.ceil(tile.width / 8)
      && tile.workgroupsY === Math.ceil(tile.height / 8), 'tile extent/dispatch');
    check(uint(tile.dynamicOffset) && tile.dynamicOffset % p.parameterStride === 0
      && tile.dynamicOffset + 16 <= p.parameterBytes && !offsets.has(tile.dynamicOffset), 'dynamic offset alignment/range');
    offsets.add(tile.dynamicOffset);
    check(tile.dynamicOffset === i * p.parameterStride, 'packed tile offset order');
    check([tile.x, tile.y, tile.width, tile.height].every((n, j) => words.getUint32(tile.dynamicOffset + j * 4, true) === n), 'packed tile parameters');
    area += tile.width * tile.height;
    check(Number.isSafeInteger(area), 'tile area overflow');
    events.push({ x: tile.x, add: true, tile }, { x: tile.x + tile.width, add: false, tile });
  }
  // Sweep rectangle edges, not target pixels. End events precede starts at a shared edge.
  events.sort((a, b) => a.x - b.x || Number(a.add) - Number(b.add));
  const active = new Set();
  for (const event of events) {
    if (!event.add) { active.delete(event.tile); continue; }
    const a = event.tile;
    for (const b of active) check(a.y >= b.y + b.height || b.y >= a.y + a.height, 'overlapping tiles');
    active.add(a);
  }
  check(Number.isSafeInteger(p.width * p.height) && area === p.width * p.height, 'full tile coverage');
  check(m?.schemaVersion === 1 && m.recordStride === p.recordStride && list(m.stages)
    && Array.isArray(t.schedule) && t.schedule.length === m.stages.length
    && ['grouped', 'stage-per-dispatch'].includes(t.passGrouping), 'manifest/schedule schema');
  const stageIds = new Set(), declared = new Set();
  for (const [i, stage] of m.stages.entries()) {
    const scheduled = t.schedule[i];
    check(typeof stage.id === 'string' && stage.id.length > 0 && !stageIds.has(stage.id)
      && typeof stage.code === 'string' && stage.code.trim().length > 0
      && typeof stage.entryPoint === 'string' && stage.entryPoint.length > 0
      && typeof stage.readonly === 'boolean' && uint(stage.workgroupsZ, 1)
      && scheduled?.id === stage.id && scheduled.readonly === stage.readonly && scheduled.depth === stage.workgroupsZ, 'exact stage schedule');
    stageIds.add(stage.id);
    check(Array.isArray(stage.bindGroups) && stage.bindGroups.length === 3, 'complete layout groups');
    for (const [group, layout] of stage.bindGroups.entries()) {
      check(object(layout) && Array.isArray(layout.entries), 'layout entries');
      const bindings = new Set();
      for (const entry of layout.entries) {
        check(keys(entry, ['binding', 'visibility', 'buffer', 'texture', 'storageTexture', 'sampler'])
          && uint(entry.binding) && !bindings.has(entry.binding) && uint(entry.visibility, 1)
          && entry.visibility <= 7 && (entry.visibility & 4), 'layout binding descriptor');
        bindings.add(entry.binding);
        const id = `group${group}:${entry.binding}`, r = resources.get(id);
        const kinds = ['buffer', 'texture', 'storageTexture', 'sampler'].filter(k => Object.hasOwn(entry, k));
        check(r && kinds.length === 1, `missing/ambiguous layout binding ${id}`);
        declared.add(id);
        const kind = kinds[0], d = entry[kind];
        check(object(d) && r.descriptor.kind === (kind === 'storageTexture' ? 'texture' : kind), `layout resource kind ${id}`);
        if (kind === 'buffer') {
          check(keys(d, ['type', 'hasDynamicOffset', 'minBindingSize']) && ['uniform', 'storage', 'read-only-storage'].includes(d.type ?? 'uniform')
            && (d.hasDynamicOffset === undefined || typeof d.hasDynamicOffset === 'boolean')
            && (d.minBindingSize === undefined || uint(d.minBindingSize))
            && (d.minBindingSize ?? 0) <= r.descriptor.size, `buffer layout ${id}`);
          check(!d.hasDynamicOffset || id === 'group2:1', 'unsupported dynamic binding');
          if (id === 'group2:0') check(d.type === (stage.readonly ? 'read-only-storage' : 'storage') && !d.hasDynamicOffset, 'scratch layout');
          if (id === 'group2:1') check(d.type === 'uniform' && d.hasDynamicOffset === true && (d.minBindingSize ?? 0) <= 16, 'parameters layout');
        } else if (kind === 'sampler') {
          check(keys(d, ['type']) && ['filtering', 'non-filtering', 'comparison'].includes(d.type ?? 'filtering')
            && ((d.type === 'comparison') === (capture.sampler.descriptor.compare !== undefined)), 'sampler layout');
        } else {
          const view = views.get(id);
          check((d.viewDimension ?? '2d') === view.dimension, `texture layout dimension ${id}`);
          if (kind === 'storageTexture') check(keys(d, ['access', 'format', 'viewDimension'])
            && ['write-only', 'read-only', 'read-write'].includes(d.access ?? 'write-only')
            && d.format === r.descriptor.format && view.mipCount === 1, `storage texture layout ${id}`);
          else check(keys(d, ['sampleType', 'viewDimension', 'multisampled'])
            && ['float', 'unfilterable-float'].includes(d.sampleType ?? 'float')
            && (d.multisampled === undefined || d.multisampled === false), `sampled texture layout ${id}`);
        }
      }
      if (group === 2) check(bindings.size === 2 && bindings.has(0) && bindings.has(1), 'complete transport layout');
    }
  }
  check([...resources.keys()].every(id => declared.has(id)), 'undeclared capture binding');
  return Object.freeze({ schemaVersion: 1, resourceCount: resources.size - 1, tileCount: p.tiles.length,
    stageCount: m.stages.length, width: p.width, height: p.height,
    derivedContracts: Object.freeze({ group2ParameterBindingSize: 16,
      source: 'rhi/webgpu-glass-transport.js: snapshot bind group resource size (not captured metadata)' }) });
}
