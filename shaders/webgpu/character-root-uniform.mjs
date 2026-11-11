const storage = '@group(0) @binding(7) var<storage, read> characterTris: array<f32>;';
const rootDeclaration = `struct QaCharacterRootUniform {
  lo: vec4f,
  hi: vec4f,
}
@group(3) @binding(0) var<uniform> qaCharacterRootUniform: QaCharacterRootUniform;
`;
const knownSlab = `    let parallel = abs(rd) < vec3f(1e-20);
    // Parallel slabs use the original interval and never divide by zero.
    let denominator = select(rd, vec3f(1.0), parallel);
    let t0 = (lo - ro) / denominator;
    let t1 = (hi - ro) / denominator;
    let lower = select(min(t0, t1), vec3f(0.001), parallel);
    let upper = select(max(t0, t1), vec3f(best), parallel);
    let near = max(0.001, max(lower.x, max(lower.y, lower.z)));
    let far = min(best, min(upper.x, min(upper.y, upper.z)));
    let overlap = !any(parallel & ((ro < lo) | (ro > hi)));
`;
function require(condition, message) { if (!condition) throw Error(`Character root uniform: ${message}`); }
// A source-drift pin, not authentication of untrusted shader or packet contents.
function checksum(source) {
  let value = 0xcbf29ce484222325n;
  for (let i = 0; i < source.length; i++)
    value = BigInt.asUintN(64, (value ^ BigInt(source.charCodeAt(i))) * 0x100000001b3n);
  return value.toString(16);
}

/** OFF QA-only source transform; no registration or physical-resource ownership.
 * Caller must bind the SAME root node bytes as a 32B uniform at group3/binding0,
 * with UNIFORM usage, device-correct offset alignment and completed refit writes.
 * Missing/drifted queries reject. This does not validate topology or alias legality.
 */
export function buildCharacterRootUniform(source, {entryPoint, rootFloatBase, selector, canonicalCharacterSource} = {}) {
  require(Number.isSafeInteger(rootFloatBase) && rootFloatBase >= 0 && rootFloatBase <= 2147483647,
    'rootFloatBase must be a safe nonnegative i32');
  require(typeof source === 'string' && typeof entryPoint === 'string' && /^[A-Za-z_]\w*$/.test(entryPoint), 'source and entry point required');
  require(typeof selector?.functionRange === 'function' && typeof selector?.maskStageComments === 'function'
    && typeof selector?.selectStageModuleSource === 'function', 'complete selector required');
  selector.selectStageModuleSource(source, entryPoint);
  const canonical = typeof canonicalCharacterSource === 'function' ? canonicalCharacterSource() : canonicalCharacterSource;
  require(typeof canonical === 'string', 'canonical character factory/source required');
  const original = selector.functionRange(canonical, 'characterBvhQuery').text;
  require(original.length === 1665 && checksum(original) === '328e27ab64ba5847', 'canonical query drift');
  const start = original.indexOf('    let parallel ='), end = original.indexOf('    if (!overlap || near > far) {');
  const slab = original.slice(start, end);
  require(start >= 0 && end > start && slab === knownSlab, 'canonical slab drift');
  const query = selector.functionRange(source, 'characterBvhQuery');
  require(query.text === original, 'query body drift');
  const syntax = selector.maskStageComments(source);
  require(!/\b(?:QaCharacterRoot\w*|qaCharacterRoot\w*)\b/.test(syntax), 'namespace collision');
  for (const match of syntax.matchAll(/@group\s*\(([^)]*)\)/g)) {
    const group = match[1].trim();
    require(/^(?:0x[0-9a-f]+|\d+)[ui]?$/i.test(group), 'unknown group expression; cannot rule out group3');
    require(Number(group.replace(/[ui]$/i, '')) !== 3, 'group3 collision');
  }
  const storageAt = syntax.indexOf(storage);
  require(storageAt >= 0 && syntax.indexOf(storage, storageAt + 1) < 0
    && source.slice(storageAt, storageAt + storage.length) === storage, 'scalar storage declaration drift');
  // The outer guards establish exact f32 node encoding and nonoverflowing
  // nodes*8/subtraction before any root access. All failures retain original code.
  const prefix = `
  if (nodes > 0 && nodes < 16777216 && triBase >= 0 && nodes <= triBase / 8) {
    if (triBase - nodes * 8 == ${rootFloatBase} && qaCharacterRootUniform.lo.w == f32(nodes)) {
      let lo = qaCharacterRootUniform.lo.xyz;
      let hi = qaCharacterRootUniform.hi.xyz;
      let best = maxDist;
${slab}      if (!overlap || near > far) { return -1.0; }
    }
  }
`;
  const bodyAt = query.text.indexOf('{') + 1;
  const edits = [{start: query.start + bodyAt, text: prefix}, {start: storageAt, text: rootDeclaration}];
  let output = source;
  for (const edit of edits.sort((a, b) => b.start - a.start))
    output = output.slice(0, edit.start) + edit.text + output.slice(edit.start);
  selector.selectStageModuleSource(output, entryPoint);
  return output;
}
