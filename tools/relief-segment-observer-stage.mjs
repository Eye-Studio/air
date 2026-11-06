import { createHash } from 'node:crypto';
import { assembleBodyQueryModule } from '../shaders/webgpu/body-query-stage.mjs';

const sha = text => createHash('sha256').update(text).digest('hex');
// Published capture and freshly generated source differ only in wrap comments.
const closurePins = new Set(['8546ba9e9606ea1576ca4c37878505cb4730b6f8e82b69498017f63f7077ca34',
  '7aa767f219df6fcc96c859df8611fb62d2422708fe4bd5b6eb7d1e3c4c2b2670']);
const structurePins = {
  FrameUniforms: '04d13eb349e6d061442c7c6f8e9760a615bb69a80d641e7a707457871ab3d530',
  PointHeightFrame: '804092708b4ce6319a6784d2606eac34261fa4d196fae774d8055fef2e2ed2b9',
};
const entryPoint = 'qaReliefSegmentObserverMain';
const entry = `
struct QaReliefSegmentInput { origin: vec3f, parameter: f32, direction: vec3f, pad: f32, }
@group(3) @binding(0) var<storage, read> qaReliefSegmentInputs: array<QaReliefSegmentInput>;
@group(3) @binding(4) var<storage, read_write> qaReliefSegmentOutputs: array<vec4f>;
@compute @workgroup_size(64, 1, 1)
fn qaReliefSegmentObserverMain(@builtin(global_invocation_id) gid: vec3u) {
  let idx = gid.x;
  if (idx >= min(arrayLength(&qaReliefSegmentInputs), arrayLength(&qaReliefSegmentOutputs))) { return; }
  let sample = qaReliefSegmentInputs[idx];
  let position = sample.origin + sample.direction * sample.parameter;
  qaReliefSegmentOutputs[idx] = vec4f(position, globalReliefField(position));
}
`;
const fail = message => { throw Error(`Relief segment observer: ${message}`); };

/** QA-only actual WGSL position/field observer, not a ray-rejection stage. */
export function buildReliefSegmentObserverStage(baseStage, selector, options = {}) {
  if (!options || typeof options !== 'object' || Array.isArray(options)
      || Object.keys(options).some(k => !['coordinates', 'samples', 'geography'].includes(k))
      || ['coordinates', 'samples', 'geography'].some(k => options[k] !== undefined && typeof options[k] !== 'boolean')
      || options.samples === true && options.coordinates !== true
      || options.geography === true && options.samples !== true) fail('invalid observer options');
  const coordinates = options.coordinates === true;
  const samples = options.samples === true;
  const geography = options.geography === true;
  const outputStride = geography ? 80 : samples ? 48 : coordinates ? 32 : 16;
  const observerEntry = coordinates ? entry
    .replace('array<vec4f>;', 'array<QaReliefSegmentOutput>;')
    .replace('struct QaReliefSegmentInput', 'struct QaReliefSegmentOutput { positionField: vec4f, coordinate: vec4f,' +
      (samples ? ' pointSample: vec4f,' : '') +
      (geography ? ' geographyDirection: vec4f, geographyParent: vec4f,' : '') + ' }\nstruct QaReliefSegmentInput')
    .replace('qaReliefSegmentOutputs[idx] = vec4f(position, globalReliefField(position));',
      'qaReliefSegmentOutputs[idx].positionField = vec4f(position, globalReliefField(position));\n' +
      '  let coordinate = pointHeightCoordinate(globalReliefPointFrameAt(u32(globalRelief[15])), position);\n' +
      '  qaReliefSegmentOutputs[idx].coordinate = vec4f(coordinate, 0.0, 0.0);' +
      (samples ? '\n  let pointSample = pointHeightSample(u32(globalRelief[u32(globalRelief[15]) + 2u]), ' +
        'globalReliefPointFrameAt(u32(globalRelief[15])), coordinate);\n' +
        '  qaReliefSegmentOutputs[idx].pointSample = vec4f(pointSample, 0.0, 0.0);' : '') +
      (geography ? '\n  let direction = globalReliefDirection(position);\n' +
        '  let latLon = globalReliefLatLon(direction);\n' +
        '  qaReliefSegmentOutputs[idx].geographyDirection = vec4f(direction, latLon.x);\n' +
        '  qaReliefSegmentOutputs[idx].geographyParent = vec4f(latLon.y, globalReliefSampleHeight(latLon.x, latLon.y), ' +
        'globalReliefRadialAltitude(position), 0.0);' : '')) : entry;
  if (!baseStage || typeof baseStage.code !== 'string' || baseStage.code.length > 16 * 1024 * 1024
    || typeof baseStage.entryPoint !== 'string' || !Array.isArray(baseStage.bindGroups)
    || baseStage.bindGroups.length !== 3 || !baseStage.bindGroups.every(group => Array.isArray(group?.entries))
    || typeof selector?.maskStageComments !== 'function' || typeof selector?.functionRange !== 'function'
    || typeof selector?.selectStageModuleSource !== 'function') fail('complete three-group Solar stage and selector required');
  const code = baseStage.code, mask = selector.maskStageComments(code);
  if (mask.length !== code.length) fail('mask offset drift');
  if (/\b(?:QaReliefSegmentOutput|QaReliefSegmentInput|qaReliefSegmentInputs|qaReliefSegmentOutputs|qaReliefSegmentObserverMain)\b/.test(mask)) fail('observer namespace collision');
  if (/@group\s*\(\s*3\s*\)/.test(mask)) fail('group3 source collision');
  for (const marker of ['singlePointReliefSource:v3-parent1-no-camera', 'pointSampleFusion:v3-single-invocation',
    'pointParentElision:exact-weight-one']) {
    if (code.split(`// ${marker}\n`).length !== 2 || code.split(marker.split(':')[0] + ':').length !== 2) fail('specialization marker drift');
  }
  const get = (source, name) => {
    const masked = selector.maskStageComments(source), range = selector.functionRange(source, name);
    const matches = [...masked.matchAll(new RegExp('\\bfn\\s+' + name + '\\s*\\(', 'g'))];
    if (!range || matches.length !== 1 || !Number.isInteger(range.start) || !Number.isInteger(range.end)
      || range.start < 0 || range.end <= range.start || range.end > source.length
      || matches[0].index !== range.start || source.slice(range.start, range.end) !== range.text
      || !range.text.startsWith(`fn ${name}(`)) fail(`function range drift: ${name}`);
    return range.text;
  };
  get(code, baseStage.entryPoint);
  for (const [name, pin] of Object.entries(structurePins)) {
    const structures = [...mask.matchAll(new RegExp('\\bstruct\\s+' + name + '\\s*\\{[^{}]*\\}', 'g'))];
    if (structures.length !== 1 || sha(structures[0][0].replace(/\s/g, '')) !== pin) fail(`canonical layout drift: ${name}`);
  }
  if (!mask.includes('@group(0) @binding(18) var<storage, read> globalRelief: array<f32>;')) fail('readonly relief source required');
  for (const group of baseStage.bindGroups) {
    const bindings = group.entries.map(item => item?.binding);
    if (bindings.some(binding => !Number.isInteger(binding) || binding < 0) || new Set(bindings).size !== bindings.length) fail('layout binding collision');
  }
  const field = baseStage.bindGroups[0].entries.find(item => item.binding === 18);
  if (field?.buffer?.type !== 'read-only-storage' || field.texture || field.storageTexture || field.visibility !== 4
    || (field.buffer.hasDynamicOffset !== undefined && field.buffer.hasDynamicOffset !== false)) fail('readonly compute binding18 layout required');
  const module = assembleBodyQueryModule(code, selector, structuredClone(baseStage.bindGroups), observerEntry, entryPoint, [
    { binding: 0, visibility: 4, buffer: { type: 'read-only-storage', minBindingSize: 32 } },
    { binding: 4, visibility: 4, buffer: { type: 'storage', minBindingSize: outputStride } },
  ]);
  if (get(module.code, entryPoint) !== observerEntry.slice(observerEntry.indexOf('fn ')).trimEnd()) fail('observer entry drift');
  const names = [...selector.maskStageComments(module.code).matchAll(/\bfn\s+(\w+)\s*\(/g)]
    .map(match => match[1]).filter(name => name !== entryPoint).sort();
  const functions = names.map(name => {
    const original = get(code, name);
    if (get(module.code, name) !== original) fail(`retained function changed: ${name}`);
    return [name, original];
  });
  const closureSHA256 = sha(JSON.stringify(functions));
  if (!closurePins.has(closureSHA256)) fail('canonical field closure drift');
  for (const group of module.bindGroups.slice(0, 3)) for (const item of group.entries) {
    if (!['uniform', 'read-only-storage'].includes(item.buffer?.type) || item.texture || item.storageTexture
      || item.visibility !== 4) fail('readonly observer scene layout required');
  }
  return { ...structuredClone(baseStage), ...module, id: 'reliefSegmentObserver',
    manifest: { activation: 'QA observer only; no ordinary registration or rejection', qaOnly: true,
      inputName: 'qaReliefSegmentInputs', outputName: 'qaReliefSegmentOutputs', inputStride: 32, outputStride,
      ...(coordinates ? { recordsActualWgslCoordinates: true, coordinateFunction: 'pointHeightCoordinate' } : {}),
      ...(samples ? { recordsActualWgslPointSample: true, sampleFunction: 'pointHeightSample' } : {}),
      ...(geography ? { recordsActualWgslGeography: true, recordsActualWgslRadial: true } : {}),
      inputGroup: 3, inputBinding: 0, outputGroup: 3, outputBinding: 4, workgroupSize: [64, 1, 1],
      recordsActualWgslPosition: true, fieldFunction: 'globalReliefField', closureSHA256,
      canRejectRay: false, mappingCertificate: false, portableWgslCertificate: false,
      qualityAccepted: false, performanceAccepted: false, fullSceneAccepted: false } };
}
