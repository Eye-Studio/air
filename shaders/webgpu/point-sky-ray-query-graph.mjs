import { buildPointSkyQueryGraph } from './point-sky-query-graph.mjs';

const rayDeclaration = `
struct DiagnosticPointSkyRay { origin: vec4f, direction: vec4f, }
@group(1) @binding(14) var<storage, read> inputRays: array<DiagnosticPointSkyRay>;
`;
const rayRead = `  if (node >= arrayLength(&inputRays)) { return; }
  let inputRay = inputRays[node];
  let origin = inputRay.origin.xyz;
  let inputDirection = inputRay.direction.xyz;
  if (!pointSkyFinite(origin) || !pointSkyFinite(inputDirection)) { return; }
  // Scale before normalization so finite large directions cannot overflow length.
  let directionScale = max(max(abs(inputDirection.x), abs(inputDirection.y)), abs(inputDirection.z));
  if (!(directionScale > 0.0)) { return; }
  let rd = normalize(inputDirection / directionScale);
`;
const tableDirection = `  let rd = diffuseSkyFieldDirection(vec2u(node % size.x, node / size.x), size,
    pointSkyConfig.east.xyz, pointSkyConfig.up.xyz, pointSkyConfig.north.xyz);`;
const firstInput = `  let origin = pointSkyConfig.origin.xyz;
  let localUp = normalize(origin - uBodyCenter());
${tableDirection}`;
const sharedInput = `  let origin = pointSkyConfig.origin.xyz;
${tableDirection}`;

function once(source, before, after) {
  if (source.split(before).length !== 2) throw Error(`Diagnostic point sky source drift: ${before}`);
  return source.replace(before, after);
}

function guardNamespace(source, selector) {
  const masked = selector.maskStageComments(source);
  // WGSL permits either attribute order; inspect within a single declaration.
  if (/\b(?:DiagnosticPointSkyRay|inputRays|inputRay|inputDirection|directionScale)\b/.test(masked)
    || /@group\s*\(\s*1\s*\)[^;{}]*@binding\s*\(\s*14\s*\)/.test(masked)
    || /@binding\s*\(\s*14\s*\)[^;{}]*@group\s*\(\s*1\s*\)/.test(masked)) {
    throw Error('Diagnostic point sky namespace/binding collision');
  }
}

/** Diagnostic-only per-node rays. Never pass this graph to the production
 * point-sky reuse owner: its geometry identity does not include inputRays.
 * Origins use the canonical render-relative metre frame; vec4 w is padding.
 * Config remains the real orthonormal scene frame, not a substitute ray packet.
 */
export function buildDiagnosticPointSkyRayGraph({ canonical, selector, sceneLayout } = {}) {
  if (typeof canonical !== 'string' || typeof selector?.maskStageComments !== 'function')
    throw TypeError('Diagnostic point sky canonical source and selector required');
  guardNamespace(canonical, selector);
  const graph = structuredClone(buildPointSkyQueryGraph({ canonical, selector, sceneLayout }));
  for (const stage of graph.stages) {
    if (!['firstGather', 'volumeGather', 'resolve'].includes(stage.id)) continue;
    guardNamespace(stage.code, selector);
    if (stage.bindGroups[1].entries.some(e => e.binding === 14)
      || Object.hasOwn(stage.resources, '1:14')
      || graph.manifest.stageBindings[stage.id].some(e => e.group === 1 && e.binding === 14))
      throw Error('Diagnostic point sky binding collision');
    stage.code = rayDeclaration + (stage.id === 'firstGather'
      ? once(stage.code, firstInput, rayRead + '  let localUp = normalize(origin - uBodyCenter());')
      : once(stage.code, sharedInput, rayRead.trimEnd()));
    stage.bindGroups[1].entries.push({ binding: 14, visibility: 4,
      buffer: { type: 'read-only-storage', minBindingSize: 32 } });
    stage.resources['1:14'] = 'diagnosticRays';
    graph.manifest.stageBindings[stage.id].push({ group: 1, binding: 14, resource: 'diagnosticRays' });
  }
  graph.manifest.resources.diagnosticRays = {
    group: 1, binding: 14, immutable: true, stride: 32, originOffset: 0, directionOffset: 16,
    fields: { origin: 'vec4f', direction: 'vec4f' },
    units: 'render-relative metres; direction normalized in shader; w padding ignored',
    indexing: 'node = x + width * y; missing nodes leave output unchanged',
    semantics: 'same immutable inputRays binding across firstGather, volumeGather and resolve',
  };
  graph.manifest.diagnosticOnly = true;
  graph.manifest.productionReuseCompatible = false;
  graph.manifest.hostRequirements.push(
    'Bind the same immutable per-node inputRays storage through graph completion; finite xyz and nonzero directions required.',
    'Diagnostic only: do not use the production point-sky reuse owner; its identity omits inputRays dependencies.');
  graph.manifest.activation = 'diagnostic-only source builder; no production reuse, GPU correctness or visual validation';
  return graph;
}
