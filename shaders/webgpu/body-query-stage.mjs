/** Prototype shared ray/body query stage. Ordinary frame graphs do not select it. */
export const BODY_QUERY_ABI = Object.freeze({ queryStride: 32, resultStride: 4, workgroupSize: 64, readyStride: 4, admissionBytes: 16 });
export function bodyQueryDispatch(count, maxGroups = 65535) {
  if (!Number.isSafeInteger(count) || count < 0 || !Number.isSafeInteger(maxGroups) || maxGroups <= 0
      || count > Math.min(0xffffffff, maxGroups * 64)) throw RangeError('Bounded body query count required');
  return { x: Math.ceil(count / 64), y: 1, z: 1, queryBytes: count * 32, resultBytes: count * 4 };
}

export function bodyQueryProtocolWGSL({ readiness = false, producer = false } = {}) {
  if (typeof readiness !== 'boolean' || typeof producer !== 'boolean' || (producer && !readiness)) throw TypeError('Explicit body query protocol required');
  return `
struct BodyQuery { origin: vec3f, direction: vec3f, }
@group(3) @binding(0) var<storage, ${producer ? 'read_write' : 'read'}> bodyQueries: array<BodyQuery>;
${producer ? '' : '@group(3) @binding(1) var<storage, read_write> bodyQueryResults: array<f32>;\n'}${readiness ? `struct BodyQueryAdmission { count: u32, tag: u32, viewport: vec2u, }
@group(3) @binding(2) var<storage, ${producer ? 'read_write' : 'read'}> bodyQueryReady: array<u32>;
@group(3) @binding(3) var<uniform> bodyQueryAdmission: BodyQueryAdmission;
` : ''}`;
}

export function bodyQueryProtocolLayouts({ readiness = false, producer = false } = {}) {
  if (typeof readiness !== 'boolean' || typeof producer !== 'boolean' || (producer && !readiness)) throw TypeError('Explicit body query protocol required');
  const buffer = (binding, type, minBindingSize) => ({ binding, visibility: 4, buffer: { type, minBindingSize } });
  return [buffer(0, producer ? 'storage' : 'read-only-storage', 32),
    ...(producer ? [] : [buffer(1, 'storage', 4)]),
    ...(readiness ? [buffer(2, producer ? 'storage' : 'read-only-storage', 4), buffer(3, 'uniform', 16)] : [])];
}

export function assembleBodyQueryModule(baseSource, selector, originalGroups, entry, entryPoint, queryLayouts) {
  if (typeof baseSource !== 'string' || !selector?.functionRange || !selector?.selectStageModuleSource
      || !selector?.maskStageComments || !Array.isArray(originalGroups) || originalGroups.length !== 3) {
    throw TypeError('Body query source, selector and three original layouts required');
  }
  const masked = selector.maskStageComments(baseSource);
  if (/@group\(3\)/.test(masked) || /\b(?:BodyQuery|bodyQueries|bodyQueryResults|bodyQueryMain|BodyQueryAdmission|bodyQueryReady|bodyQueryAdmission|skyBodyQueryGatherMain)\b/.test(masked)) {
    throw Error('Body query namespace/binding collision');
  }
  if (!Array.isArray(queryLayouts) || new Set(queryLayouts.map(e => e.binding)).size !== queryLayouts.length) throw TypeError('Unique query layouts required');
  let code = selector.selectStageModuleSource(baseSource + entry, entryPoint);
  // The shared selector prunes functions, not globals. Drop only unused bound
  // resources here so a small query stage does not inherit the transport ABI.
  const module = selector.maskStageComments(code);
  const resources = [...module.matchAll(/@group\(\d+\)\s*@binding\(\d+\)\s*var(?:<[^;{}]+>)?\s+([A-Za-z_]\w*)\s*:[^;{}]+;/g)];
  if (resources.length !== (module.match(/@group\b/g) || []).length) throw Error('Unsupported query resource declaration');
  let uses = module;
  for (const resource of [...resources].reverse()) uses = uses.slice(0, resource.index) + uses.slice(resource.index + resource[0].length);
  for (const resource of [...resources].reverse()) {
    if (!new RegExp(`\\b${resource[1]}\\b`).test(uses)) code = code.slice(0, resource.index) + code.slice(resource.index + resource[0].length);
  }
  const selected = selector.maskStageComments(code);
  const bindings = [...selected.matchAll(/@group\((\d+)\)\s*@binding\((\d+)\)/g)];
  if (bindings.length !== (selected.match(/@group\b/g) || []).length) throw Error('Unsupported query binding syntax');
  const keys = new Set();
  const bindGroups = Array.from({ length: 4 }, () => ({ entries: [] }));
  for (const [, groupText, bindingText] of bindings) {
    const group = Number(groupText), binding = Number(bindingText), key = `${group}:${binding}`;
    if (keys.has(key) || group > 3) throw Error('Invalid query binding');
    keys.add(key);
    if (group === 3) {
      const layout = queryLayouts.find(e => e.binding === binding);
      if (!layout) throw Error('Invalid body query binding');
      bindGroups[group].entries.push(structuredClone(layout));
    } else {
      const entries = originalGroups[group]?.entries?.filter(e => e.binding === binding);
      if (entries?.length !== 1) throw Error('Missing or duplicate original query layout');
      bindGroups[group].entries.push(structuredClone(entries[0]));
    }
  }
  if (queryLayouts.some(e => !keys.has(`3:${e.binding}`))) throw Error('Missing body query buffers');
  for (const group of bindGroups) group.entries.sort((a, b) => a.binding - b.binding);
  return { code, entryPoint, bindGroups };
}

export function buildBodyQueryStage(baseSource, selector, originalGroups, { readiness = false } = {}) {
  if (typeof readiness !== 'boolean') throw TypeError('Explicit readiness boolean required');
  const canonical = selector?.functionRange(baseSource, 'intersectGravityBody').text;
  // Keep the default module byte-identical; readiness is a separate ABI version.
  const entry = bodyQueryProtocolWGSL({ readiness }) + `@compute @workgroup_size(64, 1, 1)
fn bodyQueryMain(@builtin(global_invocation_id) gid: vec3u) {
  let count = ${readiness ? 'min(bodyQueryAdmission.count, min(arrayLength(&bodyQueryReady), min(arrayLength(&bodyQueries), arrayLength(&bodyQueryResults))))' : 'min(arrayLength(&bodyQueries), arrayLength(&bodyQueryResults))'};
  if (gid.x >= count) { return; }
${readiness ? '  if (bodyQueryAdmission.tag == 0u || bodyQueryReady[gid.x] != bodyQueryAdmission.tag) { return; }\n' : ''}  let query = bodyQueries[gid.x];
  bodyQueryResults[gid.x] = intersectGravityBody(query.origin, query.direction);
}
`;
  const module = assembleBodyQueryModule(baseSource, selector, originalGroups, entry, 'bodyQueryMain', bodyQueryProtocolLayouts({ readiness }));
  if (selector.functionRange(module.code, 'intersectGravityBody').text !== canonical) throw Error('Body query root changed');
  return { id: 'bodyQuery', ...module,
    manifest: { queryStride: 32, originOffset: 0, directionOffset: 16, resultStride: 4,
      readiness, ...(readiness ? { abiVersion: 2, readyStride: 4, admissionBytes: 16 } : {}),
      workgroupSize: [64, 1, 1], queryGroup: 3, requiresTiledAdmission: true,
      coordinateSpace: 'same immutable render-relative scene snapshot as canonical root',
      activation: 'prototype-only; no ordinary host dispatch or scene integration' } };
}
