import { decodeSpecularCapture } from '../rhi/specular-capture-file.mjs';
import { validateSpecularCapture } from '../rhi/specular-capture-validation.mjs';
import { summarizeSpecularReplayCost } from '../rhi/specular-replay-cost.mjs';

const element = id => document.getElementById(id);
const fileInput = element('capture'), status = element('status'), results = element('results');
const buttons = Object.fromEntries(['load', 'staged', 'twice', 'sustained', 'expand', 'solar', 'compose', 'mutate', 'close', 'candidate', 'benchmark', 'counters', 'counter-control']
  .concat(['queue-run','queue-control']).map(id => [id, element(id)]));
const candidateQuery = new URLSearchParams(location.search).getAll('candidate');
const boxBoundsCandidate = candidateQuery[0] === 'box-bounds';
const orbitalBodyCandidate = candidateQuery[0] === 'orbital-body-bound';
const queryRetriesCandidate = candidateQuery[0] === 'query-retries';
const receiverQueueCandidate = candidateQuery[0] === 'receiver-queue';
const solarCountersCandidate = candidateQuery[0] === 'solar-counters';
const characterCountersCandidate = ['character-local','character-solar'].includes(candidateQuery[0]);
const counterStageId = candidateQuery[0] === 'character-local' ? 'specularLighting' : solarCountersCandidate || candidateQuery[0] === 'character-solar' ? 'specularSolarLighting' : 'specularExpand';
const queryCountersCandidate = candidateQuery[0] === 'query-counters' || queryRetriesCandidate || solarCountersCandidate || characterCountersCandidate;
const candidateId = queryCountersCandidate || receiverQueueCandidate || orbitalBodyCandidate ? candidateQuery[0] : boxBoundsCandidate ? 'box-sphere-reject' : 'body-query-first';
if (boxBoundsCandidate) buttons.candidate.textContent = 'Prepare box broadphase';
if (orbitalBodyCandidate) buttons.candidate.textContent = 'Prepare body-informed orbital bound';
if (queryCountersCandidate) buttons.candidate.textContent = 'Prepare query counters';
if (receiverQueueCandidate) buttons.candidate.textContent = 'Prepare receiver queue';
const allowed = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)
  && ['http:', 'https:'].includes(location.protocol)
  && new URLSearchParams(location.search).getAll('real').length === 1
  && new URLSearchParams(location.search).get('real') === '1'
  && candidateQuery.length <= 1 && (candidateQuery.length === 0 || boxBoundsCandidate || orbitalBodyCandidate || queryCountersCandidate || receiverQueueCandidate);
const MAX_FILE_BYTES = 1024 ** 3 + 16 * 1024 ** 2;
const limitNames = [
  'maxTextureDimension1D', 'maxTextureDimension2D', 'maxTextureDimension3D', 'maxTextureArrayLayers',
  'maxBindGroups', 'maxBindGroupsPlusVertexBuffers', 'maxBindingsPerBindGroup',
  'maxDynamicUniformBuffersPerPipelineLayout', 'maxDynamicStorageBuffersPerPipelineLayout',
  'maxSampledTexturesPerShaderStage', 'maxSamplersPerShaderStage', 'maxStorageBuffersPerShaderStage',
  'maxStorageTexturesPerShaderStage', 'maxUniformBuffersPerShaderStage', 'maxUniformBufferBindingSize',
  'maxStorageBufferBindingSize', 'minUniformBufferOffsetAlignment', 'minStorageBufferOffsetAlignment',
  'maxBufferSize', 'maxComputeWorkgroupStorageSize', 'maxComputeInvocationsPerWorkgroup',
  'maxComputeWorkgroupSizeX', 'maxComputeWorkgroupSizeY', 'maxComputeWorkgroupSizeZ',
  'maxComputeWorkgroupsPerDimension',
];
let owner = null, device = null, busy = false, leaving = false, active = Promise.resolve();
let closing = null;
let gpuFailure = null;
let loadedCapture = null, candidateReady = false;
const lifetime = new AbortController();

function log(value) {
  // Bound DOM history; outputBytes never enters this log.
  const lines = results.textContent.split('\n').filter(Boolean);
  lines.push(JSON.stringify(value));
  results.textContent = lines.slice(-64).join('\n');
}
function errorMessage(error) { return error?.message ?? String(error); }
function refresh() {
  fileInput.disabled = !allowed || busy || leaving;
  for (const [id, button] of Object.entries(buttons)) {
    button.disabled = !allowed || busy || leaving || (id === 'load'
      ? !fileInput.files?.length : id === 'staged' ? false : !owner)
      || Boolean(gpuFailure && !['load', 'staged', 'close'].includes(id));
    if (id === 'benchmark' && (!candidateReady || queryCountersCandidate)) button.disabled = true;
    if (id === 'sustained' && queryCountersCandidate) button.disabled = true;
    if (['counters', 'counter-control'].includes(id) && (!queryCountersCandidate || !candidateReady)) button.disabled = true;
    if (['queue-run','queue-control'].includes(id) && (!receiverQueueCandidate || !candidateReady)) button.disabled = true;
  }
}
async function release() {
  const retiringOwner = owner, retiringDevice = device;
  owner = null; device = null;
  loadedCapture = null; candidateReady = false;
  try { await retiringOwner?.close(); }
  finally { retiringDevice?.destroy(); }
}
function action(label, work) {
  if (!allowed || busy || leaving) return;
  busy = true; status.textContent = label; refresh();
  active = (async () => {
    try { await work(); if (!leaving) status.textContent = gpuFailure
      ? `${label}: GPU ERROR: ${gpuFailure}` : `${label}: finished`; }
    catch (error) {
      status.textContent = `${label}: ERROR: ${errorMessage(error)}`;
      log({ operation: label, error: errorMessage(error) });
    } finally { busy = false; refresh(); }
  })();
}
function compact(result) {
  const { outputBytes, ...summary } = result;
  return summary;
}
function failDevice(selectedDevice, error) {
  if (device !== selectedDevice) return;
  gpuFailure = errorMessage(error);
  status.textContent = `GPU ERROR: ${gpuFailure}`;
  log({ error: gpuFailure, source: 'device-failure' }); refresh();
}
async function checkedRun(options) {
  if (gpuFailure) throw Error(gpuFailure);
  const result = await owner.run(options);
  if (gpuFailure) throw Error(gpuFailure);
  return result;
}
async function load(file = fileInput.files?.[0]) {
  if (!file || file.size < 16 || file.size > MAX_FILE_BYTES) throw Error('Capture file outside size budget');
  const header = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  if (new TextDecoder().decode(header.subarray(0, 8)) !== 'AIRSPC01') throw Error('Invalid AIRSPC01 header');
  let capture = decodeSpecularCapture(new Uint8Array(await file.arrayBuffer()));
  validateSpecularCapture(capture);
  if (boxBoundsCandidate) {
    const { prepareBoxBoundCapture } = await import('../rhi/specular-box-bounds.mjs');
    const prepared = prepareBoxBoundCapture(capture);
    capture = prepared.capture;
    validateSpecularCapture(capture);
    log({ operation: 'box-certificates', ...prepared.stats,
      note: 'Same certified padding inputs used by reference and candidate; original capture remains immutable' });
  }
  if (leaving) return;
  await release();
  if (leaving) return;
  gpuFailure = null;
  try {
    if (!navigator.gpu) throw Error('WebGPU unavailable');
    if (!navigator.gpu.wgslLanguageFeatures?.has('readonly_and_readwrite_storage_textures')) {
      throw Error('WGSL readonly_and_readwrite_storage_textures language feature required');
    }
    const adapter = await navigator.gpu.requestAdapter();
    if (!adapter) throw Error('No WebGPU adapter');
    if (leaving) return;
    const requiredLimits = {};
    for (const key of limitNames) {
      const value = adapter.limits[key];
      if (typeof value === 'number' && Number.isFinite(value)) requiredLimits[key] = value;
    }
    // Readonly storage is a WGSL language feature, not a GPUDevice feature.
    if (!adapter.features.has('timestamp-query')) throw Error('GPU timestamps required for this cost QA');
    device = await adapter.requestDevice({ requiredLimits, requiredFeatures: ['timestamp-query'] });
    const selectedDevice = device;
    device.addEventListener('uncapturederror', event => {
      failDevice(selectedDevice, event.error);
    });
    device.lost.then(info => {
      if (info.reason !== 'destroyed') {
        failDevice(selectedDevice, info.message);
      }
    });
    if (leaving) return;
    if (typeof device.createComputePipelineAsync !== 'function') throw Error('createComputePipelineAsync required');
    const { createSpecularBrowserReplay } = await import('../rhi/specular-browser-replay.mjs');
    if (leaving) return;
    owner = await createSpecularBrowserReplay({ device, capture, timestamps: true, gpuResidentRestore:true, onCompile(stage, state) {
      const entry = typeof stage === 'object' && stage !== null ? stage : { stage, state };
      status.textContent = `Compile ${entry.id ?? entry.stage ?? entry.name ?? '?'}: ${entry.state ?? '?'}`;
      log({ compile: entry });
    } });
    if (gpuFailure) throw Error(gpuFailure);
    loadedCapture = capture;
    log({ operation: 'load', file: file.name, bytes: file.size, state: 'ready' });
  } catch (error) {
    try { await release(); } catch (closeError) { log({ closeError: errorMessage(closeError) }); }
    throw error;
  }
}

fileInput.addEventListener('change', refresh);
buttons.load.addEventListener('click', () => action('Load capture', load));
buttons.staged.addEventListener('click', () => action('Load staged capture', async () => {
  const response = await fetch(new URL('./capture.airspc', import.meta.url), { signal: lifetime.signal });
  if (!response.ok) throw Error(`Staged capture HTTP ${response.status}`);
  const declared = response.headers.get('content-length');
  if (declared !== null && (!Number.isSafeInteger(Number(declared)) || Number(declared) > MAX_FILE_BYTES)) throw Error('Staged capture outside size budget');
  const reader = response.body.getReader(), chunks = []; let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read(); if (done) break;
      size += value.byteLength;
      if (size > MAX_FILE_BYTES || leaving) { await reader.cancel(); throw Error('Staged capture retired or too large'); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  await load(new File(chunks, 'staged-capture.airspc', { type: 'application/octet-stream' }));
}));
buttons.sustained.addEventListener('click', () => action('Sustained reference (8 frames)', async () => {
  if (queryCountersCandidate) throw Error('Instrumentation cannot run sustained reference');
  if (gpuFailure) throw Error(gpuFailure);
  const result = await owner.runBatch({ iterations: 8 });
  if (gpuFailure) throw Error(gpuFailure);
  log({ operation: 'sustained-reference', ...compact(result), samples: result.samples.map(compact) });
  if (!result.exact) throw Error('Sustained reference output differs from the captured reference');
}));
buttons.twice.addEventListener('click', () => action('Replay twice', async () => {
  const first = compact(await checkedRun());
  log({ operation: 'normal', repeat: 1, result: first });
  if (leaving) return;
  const second = compact(await checkedRun());
  log({ operation: 'normal', repeat: 2, result: second });
  log({ operation: 'Replay twice', exact: first.exact === true && second.exact === true });
}));
for (const [id, omitStage] of [['expand', 'specularExpand'], ['solar', 'specularSolarLighting'], ['compose', 'specularCompose'], ['mutate', null]]) {
  buttons[id].addEventListener('click', () => action(buttons[id].textContent, async () => {
    const result = await checkedRun({ omitStage, mutateLitColor: id === 'mutate' });
    log({ operation: buttons[id].textContent, negativeControl: true, result: compact(result) });
  }));
}
buttons.close.addEventListener('click', () => action('Close replay', async () => {
  await release(); log({ operation: 'close', state: 'closed' });
}));
buttons.candidate.addEventListener('click', () => action(receiverQueueCandidate ? 'Prepare receiver queue' : queryCountersCandidate ? 'Prepare query counters' : boxBoundsCandidate ? 'Prepare box broadphase' : 'Prepare body-query ordering', async () => {
  if (candidateReady) throw Error('Candidate already compiled');
  const source = loadedCapture.manifest.stages.find(stage => stage.id === counterStageId).code;
  if (receiverQueueCandidate) {
    const { createSpecularReceiverQueue } = await import('../rhi/specular-receiver-queue.mjs');
    const plan = createSpecularReceiverQueue(source, {capacity:loadedCapture.transport.plan.capacity});
    await owner.compileReceiverQueueVariant(candidateId,{...plan,stageId:'specularExpand'});
    candidateReady=true;
    log({operation:'receiver-queue-ready',capacity:plan.capacity,method:'GPU active-pixel queue; original Expand body and ray math; scan/reset/finalize included in cost'});
    return;
  }
  if (queryCountersCandidate) {
    const instrument = characterCountersCandidate
      ? (await import('../rhi/specular-character-counters.mjs')).instrumentCharacterSpecularQueries
      : solarCountersCandidate
      ? (await import('../rhi/specular-solar-counters.mjs')).instrumentSolarQueries
      : (await import('../rhi/specular-query-counters.mjs')).instrumentSpecularQueries;
    const plan = instrument(source, {
      width: loadedCapture.output[0].descriptor.width, height: loadedCapture.output[0].descriptor.height, stageId: counterStageId,
      ...(queryRetriesCandidate ? { profile: 'march-retry' } : {}) });
    await owner.compileVariant(candidateId, { [counterStageId]: plan.code }, {}, {
      stageId: counterStageId, wordsPerPixel: plan.wordsPerPixel, channels: plan.channels });
    candidateReady = true;
    log({ operation: 'query-counter-compile', channels: plan.channels, instrumentationOnly: true,
      note: 'Per-invocation private counts; no ordinary frame-time comparison' });
    return;
  }
  const changed = boxBoundsCandidate
    ? (await import('../rhi/specular-box-bounds.mjs')).boxBoundsExpand(source)
    : orbitalBodyCandidate
      ? (await import('../rhi/specular-orbital-body-bound.mjs')).orbitalBodyBoundExpand(source)
      : (await import('../rhi/specular-body-query-order.mjs')).bodyQueryBeforeLocals(source);
  await owner.compileVariant(candidateId, { specularExpand: changed });
  candidateReady = true;
  log({ operation: 'candidate', state: 'ready', id: candidateId, method: boxBoundsCandidate
    ? 'Conservative certified box broadphase; admitted OBB/body queries unchanged'
    : orbitalBodyCandidate ? 'Actual admitted body endpoint rejects hidden tube intervals; hoops and surviving brackets/ties/bodyDistance unchanged'
      : 'Expand body query before local Hit accumulation; original body application/ties/endpoints and dispatch' });
}));
buttons.counters.addEventListener('click', () => action('Measure query counts', async () => {
  if (!queryCountersCandidate || !candidateReady) throw Error('Explicit compiled query counters required');
  const result = compact(await checkedRun({ variant: candidateId }));
  log({ operation: 'query-counters', result });
  if (!result.exact) throw Error('Instrumented complete output differs from the captured reference');
}));
buttons['counter-control'].addEventListener('click', () => action('Counter write control', async () => {
  if (!queryCountersCandidate || !candidateReady) throw Error('Explicit compiled query counters required');
  try {
    await checkedRun({ variant: candidateId, omitStage: counterStageId });
  } catch (error) {
    if (error.code !== 'AIR_QUERY_COUNTER_COVERAGE') throw error;
    log({ operation: 'query-counter-write-control', negativeControl: true, rejected: true, message: errorMessage(error) });
    return;
  }
  throw Error('Missing counter writes were not detected');
}));
for (const id of ['queue-run','queue-control']) buttons[id].addEventListener('click',()=>action(buttons[id].textContent,async()=>{
  if (!receiverQueueCandidate || !candidateReady) throw Error('Explicit compiled receiver queue required');
  const negative=id==='queue-control';
  const result=compact(await checkedRun({variant:candidateId,...(negative?{omitReceiverStage:'scan'}:{})}));
  log({operation:negative?'receiver-queue-control':'receiver-queue',negativeControl:negative,result});
  if (negative?result.exact:!result.exact) throw Error(negative?'Missing receiver scan was not detected':'Receiver queue changed the complete output');
}));
buttons.benchmark.addEventListener('click', () => action('Benchmark A/B', async () => {
  if (queryCountersCandidate) throw Error('Instrumentation is not a performance candidate');
  const a = [], b = [], observations = [];
  // Fixed before the run: no source/tile/quality retuning after results.
  for (let block = -2; block < 16; block++) {
    const order = block % 2 === 0 ? ['reference', candidateId] : [candidateId, 'reference'];
    for (const variant of order) for (let sample = 0; sample < 4; sample++) {
      if (leaving) throw Error('Benchmark retired');
      const result = compact(await checkedRun({ variant }));
      if (!result.exact || !(result.gpuMilliseconds > 0)) {
        log({ operation: 'benchmark-invalid', block, variant, sample, result });
        throw Error('Cost gate requires every output exact and a positive GPU interval');
      }
      if (block >= 0) { (variant === 'reference' ? a : b).push(result.gpuMilliseconds);
        observations.push({ block, variant, sample, ms: result.gpuMilliseconds }); }
    }
    status.textContent = `Benchmark block ${block + 1}/16; all outputs exact`;
  }
  log({ operation: 'benchmark', ...summarizeSpecularReplayCost(a,b), observations,
    note:'Captured Specular component only; not whole-engine FPS or production promotion' });
}));
window.addEventListener('pagehide', () => {
  leaving = true; refresh();
  lifetime.abort();
  // Drain pending load/run first, then close the owner before device destruction.
  closing ??= active.then(release).catch(error => log({ closeError: errorMessage(error) }));
});
status.textContent = allowed ? 'Select a capture, then click Load capture.' : 'Blocked: exact loopback URL with ?real=1 required.';
refresh();
