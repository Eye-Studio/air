const FILE = 'specular-solar-lighting.wgsl';
const WATER_PREFIX = `  if (waterMode) {
    if (leaf.status == f32(WATER_SEC_SKY)) {
      return getSkyColor(leaf.rd) * waterAttenuation(leaf.waterPath);
    }
    if (!(leaf.status == f32(WATER_SEC_OPAQUE))) { return vec3f(0.0); }
  } else {
`;
const FALSE_END = '  }\n  var color = shadeSolarInternal';
const WATER_COLOR = '  if (waterMode) { color *= waterAttenuation(leaf.waterPath); }\n';
function once(text, from, to) {
  if (text.split(from).length !== 2) throw Error('Dry Solar projection anchor drift');
  return text.replace(from, to);
}

/** Exact false-argument projection before dependency selection. This is NOT a
 * water-off rendering mode: every emitted caller must already pass literal false.
 */
export function applyDrySpecularSolarSource(source, range, select) {
  if (typeof source !== 'string' || source.length > 2 * 1024 * 1024
    || typeof range !== 'function' || typeof select !== 'function') throw TypeError('Canonical Solar source and selectors required');
  const fn = range(source, 'specularSolarLight'), entry = range(source, 'specularMain');
  for (const [name, value] of [['specularSolarLight', fn], ['specularMain', entry]]) {
    if (!value || !Number.isSafeInteger(value.start) || !Number.isSafeInteger(value.end)
      || value.start < 0 || value.end <= value.start || value.end > source.length
      || value.text !== source.slice(value.start, value.end) || !value.text.startsWith(`fn ${name}(`)) {
      throw Error('Dry Solar function range drift');
    }
  }
  let hash = 2166136261;
  for (const ch of fn.text) hash = Math.imul(hash ^ ch.charCodeAt(0), 16777619) >>> 0;
  if (hash !== 0x06276d98) throw Error('Dry Solar original helper drift');
  // The selector's comment masker is not an input dependency: generated source
  // is strict here, so even a comment mentioning an extra call rejects safely.
  const calls = [...source.matchAll(/\bspecularSolarLight\s*\(/g)];
  const invocation = calls.find(call => call.index !== fn.start + 3);
  if (calls.length !== 2 || !invocation || invocation.index < entry.start || invocation.index >= entry.end
    || source.slice(invocation.index, invocation.index + 'specularSolarLight(leaf, false)'.length) !== 'specularSolarLight(leaf, false)') {
    throw Error('Every dry Solar caller must be the literal-false compact entry');
  }
  let projected = once(fn.text, WATER_PREFIX, '');
  projected = once(projected, FALSE_END, '  var color = shadeSolarInternal');
  projected = once(projected, WATER_COLOR, '');
  const transformed = source.slice(0, fn.start) + projected + source.slice(fn.end);
  return select(transformed, 'specularMain');
}

export function applyDrySpecularSolarGraph(graph, range, select) {
  if (graph?.manifest?.entryPoint !== 'specularMain' || typeof graph?.files?.[FILE] !== 'string') {
    throw TypeError('Specular Solar graph required');
  }
  if (graph.manifest.primaryWater === true) return graph;
  if (graph.manifest.primaryWater !== false || graph.manifest.recordType !== 'SpecularCompactPixel') {
    throw TypeError('Explicit compact dry transport capability required');
  }
  return { ...graph, files: { ...graph.files, [FILE]: applyDrySpecularSolarSource(graph.files[FILE], range, select) } };
}
