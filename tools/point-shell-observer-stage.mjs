import { createHash } from 'node:crypto';
import { assembleBodyQueryModule } from '../shaders/webgpu/body-query-stage.mjs';

const sourceSha256 = '7955dc48bc46f6749a9206776d4fd4f62a5cb36f00cbd118fd9d7d4ec3c7e7cd';
const entryPoint = 'qaShellMain';
const entry = `
struct QaShellQuery { origin: vec3f, minT: f32, direction: vec3f, maxT: f32, }
@group(3) @binding(0) var<storage, read> qaShellQueries: array<QaShellQuery>;
@group(3) @binding(1) var<storage, read_write> qaShellResults: array<vec4f>;
@group(3) @binding(2) var<uniform> qaShellHeader: vec4f;
@compute @workgroup_size(64, 1, 1)
fn qaShellMain(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.y != 0u || gid.z != 0u) { return; }
  if (gid.x >= min(arrayLength(&qaShellQueries), arrayLength(&qaShellResults))) { return; }
  let query = qaShellQueries[gid.x];
  let radius = uGravityBodyRadius() + qaShellHeader.x;
  let shell = intersectGravityBodyShellRange(query.origin, query.direction, radius);
  qaShellResults[gid.x] = vec4f(shell.x, shell.y, max(max(query.minT, shell.x), 0.0), min(query.maxT, shell.y));
}
`;

/** Fixed current-Solar QA observer. No scene registration or root decision. */
export function buildPointShellObserverStage(baseSource, selector, originalGroups) {
  if (typeof baseSource !== 'string'
      || !Array.isArray(originalGroups) || originalGroups.length !== 3
      || typeof selector?.maskStageComments !== 'function' || typeof selector?.functionRange !== 'function') {
    throw TypeError('Current Solar stage and selector required');
  }
  const mask = selector.maskStageComments(baseSource);
  if (/\b(?:QaShellQuery|qaShellQueries|qaShellResults|qaShellHeader|qaShellMain)\b/.test(mask)
      || /@group\s*\(\s*3\s*\)/.test(mask)) throw Error('Shell observer namespace/group collision');
  if (createHash('sha256').update(baseSource).digest('hex') !== sourceSha256) throw Error('Current Solar source drift');
  const uniform = originalGroups[0]?.entries?.filter(e => e.binding === 0);
  if (uniform?.length !== 1 || uniform[0].buffer?.type !== 'uniform' || uniform[0].visibility !== 4
      || uniform[0].buffer.hasDynamicOffset === true || uniform[0].texture || uniform[0].storageTexture) {
    throw Error('Canonical compute uniform layout required');
  }
  const module = assembleBodyQueryModule(baseSource, selector, originalGroups, entry, entryPoint, [
    { binding: 0, visibility: 4, buffer: { type: 'read-only-storage', minBindingSize: 32 } },
    { binding: 1, visibility: 4, buffer: { type: 'storage', minBindingSize: 16 } },
    { binding: 2, visibility: 4, buffer: { type: 'uniform', minBindingSize: 16 } },
  ]);
  for (const [, name] of selector.maskStageComments(module.code).matchAll(/\bfn\s+(\w+)\s*\(/g)) {
    if (name !== entryPoint && selector.functionRange(module.code, name).text !== selector.functionRange(baseSource, name).text) {
      throw Error('Shell closure changed');
    }
  }
  if (module.bindGroups.slice(0, 3).flatMap((g, i) => g.entries.map(e => `${i}:${e.binding}`)).join() !== '0:0') {
    throw Error('Unexpected shell resource closure');
  }
  return { ...module, id: 'pointShellObserver', manifest: {
    qaOnly: true, sourceSha256, inputStride: 32, outputStride: 16, headerBytes: 16,
    queryGroup: 3, inputBinding: 0, outputBinding: 1, headerBinding: 2,
    originOffset: 0, minTOffset: 12, directionOffset: 16, maxTOffset: 28,
    workgroupSize: [64, 1, 1], maximumHeightLane: 0,
    activation: 'Offline QA observer only; no ordinary registration',
    canRejectRay: false, portableWgslCertificate: false, performanceAccepted: false, qualityAccepted: false,
  } };
}
