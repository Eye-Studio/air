// Compile-only adapter for the official https://github.com/dawn-gpu/node-webgpu
// README create/globals API (external webgpu@0.6.2). No replay or resource allocation.
import { open } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { isAbsolute, basename, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildBodyQueryStage } from '../shaders/webgpu/body-query-stage.mjs';

export const STAGES = Object.freeze(['specularPrepare', 'specularExpand', 'specularLighting', 'specularSolarLighting', 'specularCompose']);
const check = (ok, message) => { if (!ok) throw Error(message); };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const integer = n => Number.isSafeInteger(n) && n >= 0;
const STORAGE_FORMATS = new Set(['r32uint', 'r32sint', 'r32float', 'rg32uint', 'rg32sint', 'rg32float',
  'rgba8unorm', 'rgba8snorm', 'rgba8uint', 'rgba8sint', 'rgba16uint', 'rgba16sint', 'rgba16float',
  'rgba32uint', 'rgba32sint', 'rgba32float']);
function keys(value, allowed) {
  check(value && typeof value === 'object' && !Array.isArray(value), 'Layout object required');
  check(Object.keys(value).every(k => allowed.includes(k)), 'Unknown layout field');
}

export function validateLayouts(groups) {
  check(Array.isArray(groups) && groups.length > 0 && groups.length <= 4, 'Invalid bindGroups');
  for (const group of groups) {
    keys(group, ['label', 'entries']);
    check(group.label === undefined || typeof group.label === 'string', 'Invalid layout label');
    check(Array.isArray(group.entries) && group.entries.length <= 1000, 'Invalid layout entries');
    const seen = new Set();
    for (const entry of group.entries) {
      keys(entry, ['binding', 'visibility', 'buffer', 'sampler', 'texture', 'storageTexture']);
      check(integer(entry.binding) && entry.binding < 1000 && !seen.has(entry.binding), 'Invalid/duplicate binding');
      seen.add(entry.binding);
      check(integer(entry.visibility) && entry.visibility > 0 && entry.visibility <= 7, 'Invalid visibility');
      const types = ['buffer', 'sampler', 'texture', 'storageTexture'].filter(k => entry[k] !== undefined);
      check(types.length === 1, 'Exactly one binding resource required');
      const type = types[0], d = entry[type];
      if (type === 'buffer') {
        keys(d, ['type', 'hasDynamicOffset', 'minBindingSize']);
        check(d.type === undefined || ['uniform', 'storage', 'read-only-storage'].includes(d.type), 'Invalid buffer type');
        check(d.hasDynamicOffset === undefined || typeof d.hasDynamicOffset === 'boolean', 'Invalid dynamic offset');
        check(d.minBindingSize === undefined || integer(d.minBindingSize), 'Invalid binding size');
      } else if (type === 'sampler') {
        keys(d, ['type']);
        check(d.type === undefined || ['filtering', 'non-filtering', 'comparison'].includes(d.type), 'Invalid sampler');
      } else {
        keys(d, type === 'texture' ? ['sampleType', 'viewDimension', 'multisampled'] : ['access', 'format', 'viewDimension']);
        check(d.viewDimension === undefined || ['1d', '2d', '2d-array', 'cube', 'cube-array', '3d'].includes(d.viewDimension), 'Invalid texture dimension');
        if (type === 'texture') {
          check(d.sampleType === undefined || ['float', 'unfilterable-float', 'depth', 'sint', 'uint'].includes(d.sampleType), 'Invalid sample type');
          check(d.multisampled === undefined || typeof d.multisampled === 'boolean', 'Invalid multisampled');
        } else {
          check(['write-only', 'read-only', 'read-write', undefined].includes(d.access), 'Invalid storage access');
          check(STORAGE_FORMATS.has(d.format), 'Invalid storage format');
        }
      }
    }
  }
}

export function validateMetadata(meta, stageId) {
  check(STAGES.includes(stageId), 'Unknown stage');
  check(meta?.schemaVersion === 1 && meta.kind === 'single-frame-specular-capture' && !meta.qaDiagnostic
    && meta.transport?.plan?.recordStride === 384 && meta.transport.passGrouping === 'grouped'
    && Array.isArray(meta.validationErrors) && meta.validationErrors.length === 0, 'Canonical dry capture required');
  check(Array.isArray(meta.manifest?.stages) && meta.manifest.stages.length === 5, 'Canonical five stages required');
  meta.manifest.stages.forEach((s, i) => {
    check(s?.id === STAGES[i] && s.entryPoint === 'specularMain' && typeof s.code === 'string' && s.code.trim(), 'Invalid canonical stage');
    validateLayouts(s.bindGroups);
  });
  return meta.manifest.stages.find(s => s.id === stageId);
}

export async function readCaptureMetadata(file, stageId, openFile = open) {
  check(STAGES.includes(stageId), 'Unknown stage');
  const handle = await openFile(file, 'r');
  try {
    const stat = await handle.stat();
    check(stat.isFile() && stat.size >= 16, 'Capture file/header required');
    async function readExactly(size, position) {
      const bytes = Buffer.alloc(size);
      let offset = 0;
      while (offset < size) {
        const { bytesRead } = await handle.read(bytes, offset, size - offset, position + offset);
        check(bytesRead > 0, 'Truncated capture'); offset += bytesRead;
      }
      return bytes;
    }
    const header = await readExactly(16, 0);
    check(header.subarray(0, 8).toString() === 'AIRSPC01', 'Capture magic');
    const size = header.readUInt32LE(8), payload = header.readUInt32LE(12);
    check(size > 0 && size <= 16 * 1024 * 1024 && stat.size === 16 + size + payload, 'Capture extent');
    const bytes = await readExactly(size, 16);
    const metadata = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    const stage = validateMetadata(metadata, stageId);
    return { metadata, stage, metadataSHA256: sha(bytes), selectedCodeSHA256: sha(stage.code), metadataBytes: size, payloadBytes: payload };
  } finally { await handle.close(); }
}

export function parseArgs(args) {
  check(args.length === 4 || (args.length === 5 && args[4] === '--dump-shaders')
    || (args.length === 6 && args[4] === '--dump-shaders' && args[5] === '--root-context'),
  'Usage: FILE.airspc d3d12|vulkan STAGE ABSOLUTE_WEBGPU_INDEX_JS [--dump-shaders [--root-context]]');
  const [file, backend, stageId, modulePath] = args;
  check(['d3d12', 'vulkan'].includes(backend), 'Unknown backend');
  check(STAGES.includes(stageId) || stageId === 'bodyQuery', 'Unknown stage');
  check(isAbsolute(modulePath) && !modulePath.includes('://') && !/^[\\/]{2}/.test(modulePath)
    && !/[?#\0]/.test(modulePath) && basename(modulePath) === 'index.js', 'Absolute local webgpu index.js path required');
  const dumpShaders = args.length >= 5, rootContext = args.length === 6;
  check(!rootContext || (backend === 'd3d12' && stageId === 'bodyQuery'), 'Root context requires bodyQuery/d3d12 shader dump');
  dawnCreateOptions(backend, dumpShaders);
  return { file, backend, stageId, modulePath, dumpShaders, ...(rootContext ? { rootContext: true } : {}) };
}

export function dawnCreateOptions(backend, dumpShaders = false) {
  check(['d3d12', 'vulkan'].includes(backend) && typeof dumpShaders === 'boolean', 'Invalid Dawn options');
  check(!dumpShaders || backend === 'd3d12', 'Shader dump requires d3d12');
  return [`backend=${backend}`, ...(dumpShaders ? ['enable-dawn-features=dump_shaders'] : [])];
}

export function requiredLimits(stage, supported) {
  validateLayouts(stage.bindGroups);
  const counts = { maxStorageBuffersPerShaderStage: 0, maxStorageTexturesPerShaderStage: 0,
    maxSampledTexturesPerShaderStage: 0, maxUniformBuffersPerShaderStage: 0, maxSamplersPerShaderStage: 0 };
  for (const g of stage.bindGroups) for (const e of g.entries) {
    if (!(e.visibility & 4)) continue;
    const key = e.buffer ? ((e.buffer.type ?? 'uniform') === 'uniform' ? 'maxUniformBuffersPerShaderStage' : 'maxStorageBuffersPerShaderStage')
      : e.storageTexture ? 'maxStorageTexturesPerShaderStage' : e.texture ? 'maxSampledTexturesPerShaderStage' : 'maxSamplersPerShaderStage';
    counts[key]++;
  }
  for (const [key, count] of Object.entries(counts)) check(Number.isFinite(supported[key]) && supported[key] >= count, `Unsupported limit ${key}: ${count}`);
  return counts;
}

export async function compileStage(gpu, stage) {
  const timings = {};
  async function timed(name, fn) { const t = performance.now(); try { return await fn(); } finally { timings[name] = performance.now() - t; } }
  const adapter = await timed('adapterMs', () => gpu.requestAdapter({ forceFallbackAdapter: false, powerPreference: 'high-performance' }));
  check(adapter?.info?.isFallbackAdapter === false, 'Hardware adapter required (explicit non-fallback info)');
  const adapterInfo = {};
  for (const key of ['vendor', 'architecture', 'device', 'description', 'isFallbackAdapter', 'subgroupMinSize', 'subgroupMaxSize']) {
    if (adapter.info[key] !== undefined) adapterInfo[key] = adapter.info[key];
  }
  const limits = requiredLimits(stage, adapter.limits);
  const device = await timed('deviceMs', () => adapter.requestDevice({ requiredLimits: limits }));
  const errors = [], diagnostics = [];
  let destroying = false;
  const uncaptured = event => errors.push(`Uncaptured: ${event.error?.message ?? event.error}`);
  device.addEventListener('uncapturederror', uncaptured);
  const lost = device.lost.then(info => {
    if (!(destroying && info.reason === 'destroyed')) errors.push(`Device lost: ${info.reason}: ${info.message}`);
  }, error => errors.push(`Device lost promise: ${error}`));
  try {
    device.pushErrorScope('validation');
    try {
      const layouts = stage.bindGroups.map(d => device.createBindGroupLayout(d));
      const layout = device.createPipelineLayout({ bindGroupLayouts: layouts });
      const module = await timed('shaderModuleMs', () => device.createShaderModule({ code: stage.code }));
      const info = await timed('compilationInfoMs', () => module.getCompilationInfo());
      diagnostics.push(...info.messages.map(m => ({ type: m.type, message: m.message, lineNum: m.lineNum, linePos: m.linePos })));
      if (!diagnostics.some(m => m.type === 'error')) await timed('pipelineMs', () => device.createComputePipelineAsync({ layout, compute: { module, entryPoint: stage.entryPoint } }));
    } catch (error) { errors.push(String(error)); }
    finally { const error = await device.popErrorScope(); if (error) errors.push(`Validation: ${error.message}`); }
    await Promise.resolve();
  } finally {
    destroying = true;
    device.destroy();
    await lost;
    device.removeEventListener('uncapturederror', uncaptured);
  }
  return { ok: errors.length === 0 && !diagnostics.some(m => m.type === 'error'), errors, diagnostics, timings, requiredLimits: limits,
    adapterInfo, compileOnly: true, image: false, fps: null };
}

export async function main(args, { importModule = url => import(url), log = console.log, standalone = false } = {}) {
  const options = parseArgs(args);
  const bodyQuery = options.stageId === 'bodyQuery';
  const capture = await readCaptureMetadata(options.file, bodyQuery ? 'specularSolarLighting' : options.stageId);
  let stage = capture.stage;
  if (bodyQuery) {
    const { window } = await import('../tests/helpers/ray-transport.mjs').then(m => m.loadRayTransport('specular'));
    stage = buildBodyQueryStage(stage.code, window.EngineWgslModuleSelector, stage.bindGroups);
    if (options.rootContext) {
      const { buildReliefRootContextCandidate } = await import('./relief-root-context-candidate.mjs');
      stage = buildReliefRootContextCandidate(stage, window.EngineWgslModuleSelector);
    }
  }
  const sourceMode = options.rootContext ? 'body-query-root-context' : bodyQuery ? 'body-query-prototype' : 'captured-stage';
  log(JSON.stringify({ event: 'provenance', backend: options.backend, stage: options.stageId, entryPoint: stage.entryPoint,
    sourceMode, baseCodeSHA256: capture.selectedCodeSHA256,
    metadataSHA256: capture.metadataSHA256, selectedCodeSHA256: sha(stage.code), dumpShaders: options.dumpShaders, compileOnly: true, image: false, fps: null }));
  const start = performance.now();
  const api = await importModule(pathToFileURL(options.modulePath).href);
  const moduleImportMs = performance.now() - start;
  if (standalone) Object.assign(globalThis, api.globals);
  const createStart = performance.now();
  const gpu = api.create(dawnCreateOptions(options.backend, options.dumpShaders));
  const createMs = performance.now() - createStart;
  const result = await compileStage(gpu, stage);
  result.timings.moduleImportMs = moduleImportMs;
  result.timings.createMs = createMs;
  result.dumpShaders = options.dumpShaders;
  result.sourceMode = sourceMode;
  log(JSON.stringify(result));
  return result;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const args = process.argv.slice(2);
  // Native shader dumps use stdout and can interleave with Node writes.
  const log = args[4] === '--dump-shaders' ? console.error : console.log;
  main(args, { standalone: true, log }).then(result => { if (!result.ok) process.exitCode = 1; })
    .catch(error => { console.error(error); process.exitCode = 1; });
}
