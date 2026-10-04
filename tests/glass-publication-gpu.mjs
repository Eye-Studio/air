import { createGlassLiquidScene } from '../engine/game/glass-liquid-scene.mjs';
import { createLiquidSurfaceGpu } from '../rhi/liquid-surface-gpu.mjs';
import { createGlassLiquidRuntime } from '../rhi/glass-liquid-runtime.mjs';
import { prepareGlassControlFrame } from '../engine/game/glass-control-frame.mjs';

// Repurpose build-cell counter3 only in this diagnostic, not the production shader.
export function instrumentSurfacePublication(source) {
  const anchor = '  if (failed) {\n    // Invalid controls cannot determine the extent of rollback.';
  if (source.split(anchor).length !== 2) throw new Error('Publication diagnostic anchor changed');
  return source.replace(anchor, `  if (i == 0u) {
    var reasons = 0u;
    if (arrayLength(&surfaceStatus) < 4u) { reasons |= 1u; }
    if (!surface_capacities_ok()) { reasons |= 2u; }
    if (!surface_pose_meta_ok()) { reasons |= 4u; }
    if (surface_global_invalid()) { reasons |= 8u; }
    if (!lengthOk) { reasons |= 16u; }
    if (failed) { reasons |= 32u; }
    atomicStore(&surfaceStatus[3], reasons);
  }
${anchor}`);
}

export function explicitRootCapacity(source) {
  const start = source.indexOf('fn rootCapacityValid() -> bool {');
  const end = source.indexOf('\n}', start);
  if (start < 0 || end < start) throw new Error('Root capacity diagnostic anchor changed');
  return source.slice(0, start) + `fn rootCapacityValid() -> bool {
  let n = rootParameters.count;
  if (n > 8192u) { return false; }
  if (arrayLength(&rootStatus) < 132u) { return false; }
  if (arrayLength(&workingPositions) < n) { return false; }
  if (arrayLength(&workingVelocities) < n) { return false; }
  if (arrayLength(&committedPositions) < n) { return false; }
  if (arrayLength(&committedVelocities) < n) { return false; }
  if (arrayLength(&workingVessel) < 3u) { return false; }
  if (arrayLength(&committedVessel) < 3u) { return false; }
  return true;
}` + source.slice(end + 2);
}

export function instrumentDensityParams(source) {
  const anchor = 'fn buildCells(@builtin(global_invocation_id) gid: vec3u) {\n  let i = gid.x;';
  if (source.split(anchor).length !== 2) throw new Error('Density diagnostic anchor changed');
  return source.replace(anchor, `${anchor}
  if (i < params.count) {
    var reasons = 0u;
    if (!capacities_ok()) { reasons |= 1u; }
    if (!scalars_ok()) { reasons |= 2u; }
    if (!params_ok()) { reasons |= 4u; }
    let p = positions[i].xyz;
    let scaled = p / params.h;
    let floored = floor(scaled);
    if (!finite_vec3(p)) { reasons |= 8u; }
    if (!finite_f32(params.h) || params.h <= 0.0) { reasons |= 16u; }
    if (!finite_vec3(scaled)) { reasons |= 32u; }
    if (!finite_vec3(floored)) { reasons |= 64u; }
    if (any(abs(floored) > vec3f(MAX_CELL_ABS))) { reasons |= 128u; }
    var cell = vec3i(0);
    if (!try_signed_cell(p, &cell)) { reasons |= 256u; }
    atomicOr(&status[3], reasons);
  }`);
}

export function explicitDensityParams(source) {
  const anchor = '  return capacities_ok() && scalars_ok();';
  if (source.split(anchor).length !== 2) throw new Error('Density parameter diagnostic anchor changed');
  return source.replace(anchor, '  if (!capacities_ok()) { return false; }\n  if (!scalars_ok()) { return false; }\n  return true;');
}

export function tagDensityParameterReturns(source) {
  const start = source.indexOf('fn capacities_ok()');
  const end = source.indexOf('fn params_ok()', start);
  if (start < 0 || end < start) throw new Error('Density parameter return anchors changed');
  const sites = [];
  const body = source.slice(start, end).replace(/return false;/g, (match, offset) => {
    if (sites.length >= 31) throw new Error('Density parameter return tag budget exceeded');
    const bit = 2 ** sites.length;
    sites.push({ bit, line: source.slice(0, start + offset).split('\n').length });
    return `atomicOr(&status[3], ${bit}u); ${match}`;
  });
  return { code: source.slice(0, start) + body + source.slice(end), sites };
}

export function accumulatedDensityParameters(source, scope = 'both') {
  const start = source.indexOf(scope === 'scalars' ? 'fn scalars_ok()' : 'fn capacities_ok()');
  const end = source.indexOf(scope === 'capacities' ? 'fn scalars_ok()' : 'fn params_ok()', start);
  if (start < 0 || end < start) throw new Error('Density accumulated parameter anchors changed');
  const body = source.slice(start, end)
    .replace(/(fn \w+\(\) -> bool \{\n(?:  \/\/[^\n]*\n)*)/g, '$1  var valid = true;\n')
    .replaceAll('return false;', 'valid = false;')
    .replaceAll('return true;', 'return valid;');
  return source.slice(0, start) + body + source.slice(end);
}

export function earlyReturnDensityCapacity(source) {
  const start = source.indexOf('fn capacities_ok()');
  const end = source.indexOf('fn scalars_ok()', start);
  if (start < 0 || end < start) throw new Error('Density capacity regression anchors changed');
  const body = source.slice(start, end).replace('  var valid = true;\n', '')
    .replaceAll('valid = false;', 'return false;').replace('return valid;', 'return true;');
  return source.slice(0, start) + body + source.slice(end);
}

export function explicitDensityGuards(source) {
  const guards = source.match(/if \(!params_ok\(\)\) \{/g) ?? [];
  if (guards.length !== 4) throw new Error('Density guard diagnostic anchors changed');
  return source.replace(/if \(!params_ok\(\)\) \{/g, `var rejectParams = false;
  if (!capacities_ok()) { rejectParams = true; }
  if (!scalars_ok()) { rejectParams = true; }
  if (rejectParams) {`);
}

export function tagDensityRejections(source) {
  const sites = [];
  const end = source.indexOf('fn densityLambda(');
  if (end < 0) throw new Error('Density build diagnostic anchor changed');
  const code = source.slice(0, end).replace(/\bflag_invalid\(\);/g, (match, offset) => {
    if (sites.length >= 31) throw new Error('Density rejection tag budget exceeded');
    const bit = 2 ** sites.length;
    sites.push({ bit, line: source.slice(0, offset).split('\n').length });
    return `${match} atomicOr(&status[3], ${bit}u);`;
  }) + source.slice(end);
  return { code, sites };
}

export function combinedPublicationPredicate(source) {
  const anchor = `  var failed = false;
  if (arrayLength(&surfaceStatus) < 4u) { failed = true; }
  if (!surface_capacities_ok()) { failed = true; }
  if (!surface_pose_meta_ok()) { failed = true; }
  if (surface_global_invalid()) { failed = true; }
  if (!lengthOk) { failed = true; }`;
  if (source.split(anchor).length !== 2) throw new Error('Publication regression anchor changed');
  return source.replace(anchor, `  let failed = arrayLength(&surfaceStatus) < 4u
    || !surface_capacities_ok()
    || !surface_pose_meta_ok()
    || surface_global_invalid()
    || !lengthOk;`);
}

function traceDensityPasses(device, shortBinding = false) {
  let status, positions;
  const snapshots = [];
  const bind = (target, key) => typeof target[key] === 'function' ? target[key].bind(target) : target[key];
  const wrapped = new Proxy(device, { get(target, key) {
    if (key === 'createBuffer') return descriptor => {
      const buffer = target.createBuffer(descriptor);
      if (descriptor.label === 'liquid-fluid-status') status = buffer;
      return buffer;
    };
    if (key === 'createBindGroup') return descriptor => {
      if (descriptor.label === 'liquid-fluid-density') {
        positions = descriptor.entries.find(e => e.binding === 1).resource.buffer;
        if (shortBinding) descriptor = { ...descriptor, entries: descriptor.entries.map(e =>
          e.binding === 4 ? { ...e, resource: { ...e.resource, size: 16 } } : e) };
      }
      return target.createBindGroup(descriptor);
    };
    if (key === 'createCommandEncoder') return descriptor => {
      const encoder = target.createCommandEncoder(descriptor);
      return new Proxy(encoder, { get(targetEncoder, encoderKey) {
        if (encoderKey !== 'beginComputePass') return bind(targetEncoder, encoderKey);
        return passDescriptor => {
          const pass = targetEncoder.beginComputePass(passDescriptor);
          return new Proxy(pass, { get(targetPass, passKey) {
            if (passKey !== 'end') return bind(targetPass, passKey);
            return () => {
              targetPass.end();
              if (!passDescriptor.label?.startsWith('liquid-fluid-density-')) return;
              const buffer = device.createBuffer({ size: 32, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
              snapshots.push({ label: passDescriptor.label, buffer });
              encoder.copyBufferToBuffer(status, 256, buffer, 0, 16);
              encoder.copyBufferToBuffer(positions, 0, buffer, 16, 16);
            };
          } });
        };
      } });
    };
    return bind(target, key);
  } });
  return { device: wrapped, snapshots };
}

async function probeFluidFrame(device, sources, { dt = .025, iterations = 4, trace = false, shortBinding = false } = {}) {
  const scene = createGlassLiquidScene();
  scene.density = { ...scene.density, iterations };
  const traced = trace || shortBinding ? traceDensityPasses(device, shortBinding) : null;
  const runtime = await createGlassLiquidRuntime(traced?.device ?? device, scene, sources, scene.surfaceRuntime);
  let readback;
  try {
    await runtime.initialized;
    const packets = prepareGlassControlFrame(scene, {}, dt);
    const result = runtime.submitFrame(packets);
    await result.render.completion;
    readback = device.createBuffer({ size: 528, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    const encoder = device.createCommandEncoder();
    encoder.copyBufferToBuffer(result.simulation.status, 0, readback, 0, 528);
    device.queue.submit([encoder.finish()]);
    await readback.mapAsync(GPUMapMode.READ);
    const status = Array.from(new Uint32Array(readback.getMappedRange()));
    readback.unmap();
    const stages = [];
    for (const { label, buffer } of traced?.snapshots ?? []) {
      await buffer.mapAsync(GPUMapMode.READ);
      const bytes = buffer.getMappedRange().slice(0); buffer.unmap();
      stages.push({ label, status: Array.from(new Uint32Array(bytes, 0, 4)),
        firstPosition: Array.from(new Float32Array(bytes, 16, 4)) });
    }
    return { substeps: packets.length, iterations, status, stages };
  } finally { await retireProbeResources(device, runtime,
    [...(readback ? [readback] : []), ...(traced?.snapshots.map(s => s.buffer) ?? [])]); }
}

export async function retireProbeResources(device, owner, buffers) {
  const results = await Promise.allSettled([
    Promise.resolve().then(() => owner?.dispose()),
    Promise.resolve().then(() => device.queue.onSubmittedWorkDone()),
  ]);
  // A rejected fence does not establish retirement; abort this diagnostic device.
  if (results[1].status === 'rejected') { device.destroy(); await device.lost; }
  buffers.forEach(buffer => buffer.destroy());
  const errors = results.filter(result => result.status === 'rejected').map(result => result.reason);
  if (errors.length) throw new AggregateError(errors, 'GPU diagnostic retirement failed');
}

export async function probeGlassPublication(device, scene, source) {
  const owned = [];
  let surface;
  const buffer = (label, data) => {
    const b = device.createBuffer({ label, size: data.byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST, mappedAtCreation: true });
    new Float32Array(b.getMappedRange()).set(data); b.unmap(); owned.push(b); return b;
  };
  try {
    const particles = buffer('authored publication particles', scene.positions);
    const vessel = buffer('authored publication vessel', scene.initialVessel);
    surface = await createLiquidSurfaceGpu(device, source, scene.surface, {
      ...scene.surfaceRuntime, fitDomain: scene.surfaceRuntime.fitSurfaceDomain,
    });
    const result = surface.reconstruct(particles, scene.count, vessel);
    await result.completion;
    const readback = device.createBuffer({ label: 'publication witness', size: 144,
      usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    owned.push(readback);
    const encoder = device.createCommandEncoder();
    encoder.copyBufferToBuffer(result.field, 0, readback, 0, 128);
    encoder.copyBufferToBuffer(result.status, 0, readback, 128, 16);
    device.queue.submit([encoder.finish()]);
    await readback.mapAsync(GPUMapMode.READ);
    const bytes = readback.getMappedRange().slice(0); readback.unmap();
    return { header: Array.from(new Float32Array(bytes, 0, 32)),
      status: Array.from(new Uint32Array(bytes, 128, 4)) };
  } finally {
    await retireProbeResources(device, surface, owned);
  }
}

async function run() {
  const output = document.getElementById('results');
  let device;
  const report = { kind: 'authored-glass-publication-browser-v1', variants: [] };
  const show = () => { output.textContent = JSON.stringify(report, null, 2); };
  try {
    const adapter = await navigator.gpu?.requestAdapter();
    if (!adapter) throw new Error('WebGPU adapter unavailable');
    report.adapter = { vendor: adapter.info.vendor, architecture: adapter.info.architecture,
      device: adapter.info.device, description: adapter.info.description };
    device = await adapter.requestDevice();
    report.errors = [];
    device.addEventListener('uncapturederror', e => { report.errors.push(e.error.message); show(); });
    const response = await fetch('../shaders/compute/liquid-surface.wgsl', { cache: 'no-store' });
    if (!response.ok) throw new Error(`surface WGSL HTTP ${response.status}`);
    const source = (await response.text()).replaceAll('\r\n', '\n');
    report.shaderSha256 = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',
      new TextEncoder().encode(source))), b => b.toString(16).padStart(2, '0')).join('');
    for (const [name, code] of [['original', source], ['branch-diagnostic', instrumentSurfacePublication(source)],
      ['combined-regression-witness', instrumentSurfacePublication(combinedPublicationPredicate(source))]]) {
      report.phase = name; show();
      report.variants.push({ name, ...await probeGlassPublication(device, createGlassLiquidScene(), code) });
      show();
    }
    const invalidScene = createGlassLiquidScene(); invalidScene.initialVessel[7] = 0;
    const invalidPose = await probeGlassPublication(device, invalidScene, source);
    report.variants.push({ name: 'invalid-pose-negative', ...invalidPose });
    if (!invalidPose.status[0] || invalidPose.header.some(n => n !== 0)) throw new Error('Invalid pose publication was accepted');
    const sources = { surface: source };
    for (const name of ['contact', 'motion', 'density', 'frame', 'root']) {
      const file = name === 'contact' ? 'liquid-glass-contact' : `liquid-${name}`;
      const response = await fetch(`../shaders/compute/${file}.wgsl`, { cache: 'no-store' });
      if (!response.ok) throw new Error(`${file} HTTP ${response.status}`);
      sources[name] = await response.text();
    }
    if (new URLSearchParams(location.search).has('parameterReturns')) {
      const regression = earlyReturnDensityCapacity(sources.density.replaceAll('\r\n', '\n'));
      const tagged = tagDensityParameterReturns(regression);
      report.parameterReturnSites = tagged.sites;
      report.phase = 'fluid-parameter-returns'; show();
      report.variants.push({ name: report.phase,
        ...await probeFluidFrame(device, { ...sources, density: tagged.code },
          { dt: 1 / 120, iterations: 1, trace: true }) });
      for (const scope of ['both', 'capacities', 'scalars']) {
        report.phase = `fluid-accumulated-${scope}`; show();
        report.variants.push({ name: report.phase,
          ...await probeFluidFrame(device, { ...sources,
            density: accumulatedDensityParameters(regression, scope) },
            { dt: 1 / 120, iterations: 1, trace: true }) });
      }
      report.phase = 'fluid-accumulated-full-frame'; show();
      report.variants.push({ name: report.phase,
        ...await probeFluidFrame(device, { ...sources,
          density: accumulatedDensityParameters(regression) }) });
      report.phase = 'fluid-production-full-frame'; show();
      const production = await probeFluidFrame(device, sources);
      report.variants.push({ name: report.phase, ...production });
      if (production.status[0]) throw new Error('Production fluid frame rejected');
      report.phase = 'fluid-short-binding-negative'; show();
      const short = await probeFluidFrame(device, sources,
        { dt: 1 / 120, iterations: 1, trace: true, shortBinding: true });
      report.variants.push({ name: report.phase, ...short });
      if (!short.status[0]) throw new Error('Short density binding accepted');
      report.phase = 'complete'; return;
    }
    for (const [name, root] of [['fluid-original', sources.root], ['fluid-explicit-root-capacity', explicitRootCapacity(sources.root)]]) {
      report.phase = name; show();
      report.variants.push({ name, ...await probeFluidFrame(device, { ...sources, root }) });
      show();
    }
    report.phase = 'fluid-density-diagnostic'; show();
    report.variants.push({ name: report.phase,
      ...await probeFluidFrame(device, { ...sources, density: instrumentDensityParams(sources.density.replaceAll('\r\n', '\n')) }) });
    report.phase = 'fluid-explicit-density-params'; show();
    report.variants.push({ name: report.phase,
      ...await probeFluidFrame(device, { ...sources, density: explicitDensityParams(sources.density) }) });
    for (const iterations of [1, 4]) {
      report.phase = `fluid-first-step-${iterations}-iterations`; show();
      report.variants.push({ name: report.phase, ...await probeFluidFrame(device, sources,
        { dt: 1 / 120, iterations, trace: iterations === 1 }) });
    }
    const tagged = tagDensityRejections(sources.density.replaceAll('\r\n', '\n'));
    report.densityRejectionSites = tagged.sites;
    report.phase = 'fluid-density-rejection-sites'; show();
    report.variants.push({ name: report.phase,
      ...await probeFluidFrame(device, { ...sources, density: tagged.code }, { dt: 1 / 120, iterations: 1, trace: true }) });
    report.phase = 'fluid-explicit-density-guards'; show();
    report.variants.push({ name: report.phase,
      ...await probeFluidFrame(device, { ...sources, density: explicitDensityGuards(sources.density) },
        { dt: 1 / 120, iterations: 4, trace: true }) });
    report.phase = 'complete';
  } catch (error) { report.failure = error.message; report.phase = 'failed'; }
  finally { device?.destroy(); show(); }
}

if (typeof document !== 'undefined') void run();
