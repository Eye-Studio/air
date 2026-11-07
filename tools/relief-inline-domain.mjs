import { buildReliefRadialDomainStage } from './relief-radial-domain-stage.mjs';
import { buildReliefCoreRectangleStage } from './relief-core-rectangle-stage.mjs';

const fail = message => { throw Error(`Relief inline domain: ${message}`); };
function once(source, before, after) {
  if (source.split(before).length !== 2) fail('standalone source anchor drift');
  return source.replace(before, after);
}
function rangeOf(code, name, selector) {
  const mask = selector.maskStageComments(code), range = selector.functionRange(code, name);
  const matches = [...mask.matchAll(new RegExp('\\bfn\\s+' + name + '\\s*\\(', 'g'))];
  if (mask.length !== code.length || matches.length !== 1 || !range || !Number.isInteger(range.start)
    || !Number.isInteger(range.end) || range.start < 0 || range.end <= range.start || range.end > code.length
    || range.start !== matches[0].index || code.slice(range.start, range.end) !== range.text
    || !range.text.startsWith(`fn ${name}(`) || !range.text.endsWith('}')) fail('selector function range drift');
  return range;
}
function returnsResult(text, name) {
  if (!text.includes('return;')) fail('entry early-return drift');
  return text.replace(/\breturn;/g, `return ${name};`).slice(0, -1) + `  return ${name};\n}`;
}

/** Tools-only callable helpers. Caller owns source generation, broad guards and dispatch. */
export function createReliefInlineDomainWGSL({ pointFrame, grid, selector } = {}) {
  if (typeof selector?.functionRange !== 'function' || typeof selector?.maskStageComments !== 'function') fail('canonical selector required');
  const worldStage = buildReliefRadialDomainStage(pointFrame), rectangleStage = buildReliefCoreRectangleStage(grid);
  let world = worldStage.code, rectangle = rectangleStage.code;
  for (const source of [world, rectangle]) {
    if (/\b(?:qaInlineFrameWord|qaInlineWorldDomain|qaInlineSourceRectangle|qaInlineWorldResult|qaInlineRectResult)\b/.test(selector.maskStageComments(source))) fail('inline namespace collision');
  }
  const w = rangeOf(world, worldStage.entryPoint, selector);
  let text = once(w.text, 'fn qaReliefWorldDomainMain(@builtin(global_invocation_id) gid: vec3u) {',
    'fn qaInlineWorldDomain(sample: QaWorldInput) -> QaWorldOutput {');
  text = once(text, '  let id=gid.x; if (id>=min(arrayLength(&qaWorldInputs),arrayLength(&qaWorldOutputs))) { return; }\n', '');
  text = once(text, '  qaWorldOutputs[id]=QaWorldOutput(vec4f(0.0),vec4f(0.0),vec4f(0.0),vec4f(0.0));',
    '  var qaInlineWorldResult=QaWorldOutput(vec4f(0.0),vec4f(0.0),vec4f(0.0),vec4f(0.0));');
  text = once(text, 'qaDValid=true; let sample=qaWorldInputs[id];', 'qaDValid=true;');
  text = text.replaceAll('qaWorldOutputs[id]', 'qaInlineWorldResult');
  world = world.slice(0, w.start) + returnsResult(text, 'qaInlineWorldResult') + world.slice(w.end);
  world = once(world, '@compute @workgroup_size(64,1,1)\n', '');
  for (const declaration of [
    '@group(0) @binding(0) var<storage,read> qaWorldInputs: array<QaWorldInput>;\n',
    '@group(0) @binding(1) var<storage,read_write> qaWorldOutputs: array<QaWorldOutput>;\n',
    '@group(0) @binding(2) var<uniform> qaWorldFrame: QaWorldFrame;\n',
    '@group(0) @binding(3) var<uniform> qaRadialFrame: QaRadialFrame;\n',
  ]) world = once(world, declaration, '');
  let frameReads = 0;
  world = world.replace(/\bqaWorldFrame\.words\[(\d+)u?\]/g, (_, index) => {
    if (+index > 7) fail('point frame index drift'); frameReads++;
    return `qaInlineFrameWord(${index}u)`;
  });
  if (!frameReads) fail('point frame reads missing');
  world = once(world, 'qaRadialFrame.cameraHeight', 'vec4f(uCamPos(),uCameraHeight())');
  world = once(world, 'qaRadialFrame.bodyRadius', 'vec4f(uBodyCenter(),uGravityBodyRadius())');
  const r = rangeOf(rectangle, rectangleStage.entryPoint, selector);
  text = once(r.text, 'fn qaReliefCoreRectangleMain(@builtin(global_invocation_id) gid: vec3u) {',
    'fn qaInlineSourceRectangle(query: QaRectWorld) -> QaRectOutput {');
  text = once(text, '  let id = gid.x;\n  if (id >= min(arrayLength(&qaRectWorlds), arrayLength(&qaRectOutputs))) { return; }\n', '');
  text = once(text, '  qaRectOutputs[id] = QaRectOutput(vec4f(0.0), vec4f(0.0));',
    '  var qaInlineRectResult = QaRectOutput(vec4f(0.0), vec4f(0.0));');
  text = once(text, '  let query = qaRectWorlds[id];\n', '');
  text = text.replaceAll('qaRectOutputs[id]', 'qaInlineRectResult');
  rectangle = rectangle.slice(0, r.start) + returnsResult(text, 'qaInlineRectResult') + rectangle.slice(r.end);
  rectangle = once(rectangle, '@compute @workgroup_size(64, 1, 1)\n', '');
  rectangle = once(rectangle, '@group(0) @binding(0) var<storage, read> qaRectCells: array<QaRectCell>;',
    '@group(3) @binding(6) var<storage, read> qaRectCells: array<QaRectCell>;');
  for (const declaration of [
    '@group(0) @binding(1) var<storage, read> qaRectWorlds: array<QaRectWorld>;\n',
    '@group(0) @binding(2) var<storage, read_write> qaRectOutputs: array<QaRectOutput>;\n',
  ]) rectangle = once(rectangle, declaration, '');
  const frameReader = `\nfn qaInlineFrameWord(index: u32) -> vec4f {
  return globalReliefPointVector(u32(globalRelief[15]) + 4u + index * 4u);
}\n`;
  const code = world + rectangle + frameReader, mask = selector.maskStageComments(code);
  if (/@compute|@builtin|var<uniform>|\b(?:qaWorldInputs|qaWorldOutputs|qaWorldFrame|qaRadialFrame|qaRectWorlds|qaRectOutputs|gid)\b/.test(mask)) fail('standalone resources remain');
  const bindings = [...mask.matchAll(/@group\((\d+)\)\s*@binding\((\d+)\)/g)];
  if (bindings.length !== 1 || bindings[0][1] !== '3' || bindings[0][2] !== '6') fail('inline resource layout drift');
  const names = [...mask.matchAll(/\bfn\s+(\w+)\s*\(/g)].map(m => m[1]);
  if (new Set(names).size !== names.length) fail('function namespace collision');
  return { code, manifest: { qaOnly: true, activation: 'Tools-only inline QA; no root registration or skipping',
    worldFunction: 'qaInlineWorldDomain', rectangleFunction: 'qaInlineSourceRectangle',
    cellsName: 'qaRectCells', cellsGroup: 3, cellsBinding: 6, cellStride: 32,
    cellsLayout: { binding: 6, visibility: 4, buffer: { type: 'read-only-storage', minBindingSize: 32 } },
    gridShape: [grid.width, grid.height], pointFrame: Array.from(pointFrame),
    externalFunctions: ['globalReliefPointVector', 'uCamPos', 'uCameraHeight', 'uBodyCenter', 'uGravityBodyRadius'],
    externalStorage: ['globalRelief'], broadGuardIncluded: false,
    hostUploadInvariant: rectangleStage.manifest.hostUploadInvariant,
    conditionalFiniteParentRequired: true, arbitraryReassociationSupported: false,
    canRejectRay: false, fieldCertificate: false, portableWgslCertificate: false,
    completeFieldAccepted: false, performanceAccepted: false } };
}
