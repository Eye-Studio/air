const declaration = '@group(0) @binding(7) var<storage, read> characterTris: array<f32>;';
const packedDeclaration = '@group(0) @binding(7) var<storage, read> characterShadowWords4: array<vec4f>;';
const queryName = 'characterBvhQuery';
const scalarName = 'qaCharacterShadowPackedScalarQuery';
const readName = 'qaCharacterShadowPackedScalarRead';
const knownQuery = `fn characterBvhQuery(ro: vec3f, rd: vec3f, maxDist: f32, nodes: i32, triBase: i32, stopOnHit: bool) -> f32 {
  var node = 0;
  var best = maxDist;
  var found = false;
  loop {
    if (node >= nodes) { break; }
    let b = triBase - nodes * 8 + node * 8;
    let lo = vec3f(characterTris[b], characterTris[b + 1], characterTris[b + 2]);
    let hi = vec3f(characterTris[b + 4], characterTris[b + 5], characterTris[b + 6]);
    let parallel = abs(rd) < vec3f(1e-20);
    // Parallel slabs use the original interval and never divide by zero.
    let denominator = select(rd, vec3f(1.0), parallel);
    let t0 = (lo - ro) / denominator;
    let t1 = (hi - ro) / denominator;
    let lower = select(min(t0, t1), vec3f(0.001), parallel);
    let upper = select(max(t0, t1), vec3f(best), parallel);
    let near = max(0.001, max(lower.x, max(lower.y, lower.z)));
    let far = min(best, min(upper.x, min(upper.y, upper.z)));
    let overlap = !any(parallel & ((ro < lo) | (ro > hi)));
    if (!overlap || near > far) {
      node = i32(characterTris[b + 3]);
      continue;
    }
    let tri = i32(characterTris[b + 7]);
    if (tri >= 0) {
      let t = triBase + tri * 16;
      let a = vec3f(characterTris[t], characterTris[t+1], characterTris[t+2]);
      let c = vec3f(characterTris[t+3], characterTris[t+4], characterTris[t+5]);
      let d = vec3f(characterTris[t+6], characterTris[t+7], characterTris[t+8]);
      let hit = intersectTriangle(ro, rd, a, c, d);
      if (hit.x > 0.0 && hit.x < best) {
        if (stopOnHit) { return hit.x; }
        best = hit.x;
        found = true;
      }
    }
    node = node + 1;
  }
  return select(-1.0, best, found);
}`;
const nodeReads = `    let lo = vec3f(characterTris[b], characterTris[b + 1], characterTris[b + 2]);
    let hi = vec3f(characterTris[b + 4], characterTris[b + 5], characterTris[b + 6]);`;
const triangleReads = `      let a = vec3f(characterTris[t], characterTris[t+1], characterTris[t+2]);
      let c = vec3f(characterTris[t+3], characterTris[t+4], characterTris[t+5]);
      let d = vec3f(characterTris[t+6], characterTris[t+7], characterTris[t+8]);`;
const fallbackCall = `return ${scalarName}(ro, rd, maxDist, nodes, triBase, stopOnHit);`;
const adapter = `
fn ${readName}(index: i32) -> f32 {
  if (index < 0) { return 0.0; }
  let word = u32(index);
  if (word / 4u >= arrayLength(&characterShadowWords4)) { return 0.0; }
  return characterShadowWords4[word / 4u][word % 4u];
}
`;
function require(condition, message) { if (!condition) throw Error(`Character packed read: ${message}`); }
function once(source, from, to) {
  require(source.split(from).length === 2, 'known query anchor drift');
  return source.replace(from, to);
}

// Work from comment-masked offsets, never textual replacements across comments.
function scalarReads(source, selector, allowed) {
  const syntax = selector.maskStageComments(source), edits = [];
  for (const match of syntax.matchAll(/\bcharacterTris\b/g)) {
    const start = match.index, end = start + match[0].length;
    const prefix = syntax.slice(0, start).match(/arrayLength\s*\(\s*&\s*$/);
    if (prefix) {
      const close = syntax.slice(end).match(/^\s*\)/);
      require(close, 'unknown arrayLength expression');
      edits.push({start: start - prefix[0].length, end: end + close[0].length,
        text: '(arrayLength(&characterShadowWords4) * 4u)'});
      continue;
    }
    const access = syntax.slice(end).match(/^\s*\[([^\[\]]*)\]/);
    require(access, 'unknown characterTris use');
    const expression = access[1].replace(/\s+/g, '');
    require(allowed.has(expression), `unknown bracket expression: ${expression}`);
    const after = end + access[0].length;
    require(!/^\s*(?:=(?!=)|[+\-*/%&|^]=|\+\+|--)/.test(syntax.slice(after)), 'storage write is not a scalar read');
    const open = syntax.indexOf('[', end);
    edits.push({start, end: after, text: `${readName}(${source.slice(open + 1, after - 1)})`});
  }
  for (const edit of edits.reverse()) source = source.slice(0, edit.start) + edit.text + source.slice(edit.end);
  return source;
}

/** OFF, QA-only source builder. Caller supplies the ACTUAL binding-7 byte range.
 * No registration/host/resource change. Missing query rejects (never auto-admits).
 * Full 16-byte binding elements only; length remains scalar-count via *4u.
 * Negative/OOB scalar reads explicitly return zero. Malformed packet traversal
 * is not validated here; the scalar path retains its original control flow.
 */
export function buildCharacterShadowPackedRead(source, {entryPoint, storageBytes, selector, canonicalCharacterSource} = {}) {
  require(Number.isSafeInteger(storageBytes) && storageBytes >= 16 && storageBytes % 16 === 0
    && storageBytes / 4 <= 0xffffffff, 'actual storageBytes must be >=16, multiple of 16, with u32 scalar length');
  require(typeof source === 'string' && typeof entryPoint === 'string' && /^[A-Za-z_]\w*$/.test(entryPoint), 'source and entry point required');
  require(typeof selector?.functionRange === 'function' && typeof selector?.maskStageComments === 'function'
    && typeof selector?.selectStageModuleSource === 'function', 'complete selector required');
  selector.selectStageModuleSource(source, entryPoint);
  const canonical = typeof canonicalCharacterSource === 'function' ? canonicalCharacterSource() : canonicalCharacterSource;
  require(typeof canonical === 'string', 'canonical character factory/source required');
  require(selector.functionRange(canonical, queryName).text === knownQuery, 'canonical query drift');
  const range = selector.functionRange(source, queryName);
  require(range.text === knownQuery, 'query body drift');
  const syntax = selector.maskStageComments(source);
  require(!/\b(?:characterShadowWords4|qaCharacterShadowPacked\w*)\b/.test(syntax), 'namespace collision');
  const at = syntax.indexOf(declaration);
  require(at >= 0 && syntax.indexOf(declaration, at + 1) < 0
    && source.slice(at, at + declaration.length) === declaration, 'binding-7 declaration drift');
  const binding = /(?:@group\s*\(\s*0\s*\)\s*@binding\s*\(\s*7\s*\)|@binding\s*\(\s*7\s*\)\s*@group\s*\(\s*0\s*\))/g;
  require([...syntax.matchAll(binding)].length === 1, 'binding-7 collision');
  const allowed = new Set([...selector.maskStageComments(canonical).matchAll(/\bcharacterTris\s*\[([^\[\]]*)\]/g)]
    .map(match => match[1].replace(/\s+/g, '')));
  require([...allowed].every(expression => /^(?:b|t|index)(?:\+[0-8])?$/.test(expression)), 'canonical scalar reader drift');

  let fast = once(knownQuery, '  var node = 0;', `  let qaCharacterShadowPackedLength = arrayLength(&characterShadowWords4) * 4u;
  if (triBase < 0 || (triBase & 3) != 0 || nodes <= 0 || nodes > triBase / 8 || u32(triBase) > qaCharacterShadowPackedLength) {
    ${fallbackCall}
  }
  var node = 0;`);
  fast = once(fast, nodeReads, `    if (b < 0 || qaCharacterShadowPackedLength < 8u || u32(b) > qaCharacterShadowPackedLength - 8u) { ${fallbackCall} }
    let qaCharacterShadowPackedNode0 = characterShadowWords4[u32(b) / 4u];
    let qaCharacterShadowPackedNode1 = characterShadowWords4[u32(b) / 4u + 1u];
    let lo = qaCharacterShadowPackedNode0.xyz;
    let hi = qaCharacterShadowPackedNode1.xyz;`);
  fast = once(fast, 'i32(characterTris[b + 3])', 'i32(qaCharacterShadowPackedNode0.w)');
  fast = once(fast, 'i32(characterTris[b + 7])', 'i32(qaCharacterShadowPackedNode1.w)');
  fast = once(fast, triangleReads, `      if (t < 0 || qaCharacterShadowPackedLength < 16u || u32(t) > qaCharacterShadowPackedLength - 16u) { ${fallbackCall} }
      let qaCharacterShadowPackedTriangle0 = characterShadowWords4[u32(t) / 4u];
      let qaCharacterShadowPackedTriangle1 = characterShadowWords4[u32(t) / 4u + 1u];
      let qaCharacterShadowPackedTriangle2 = characterShadowWords4[u32(t) / 4u + 2u];
      let a = qaCharacterShadowPackedTriangle0.xyz;
      let c = vec3f(qaCharacterShadowPackedTriangle0.w, qaCharacterShadowPackedTriangle1.x, qaCharacterShadowPackedTriangle1.y);
      let d = vec3f(qaCharacterShadowPackedTriangle1.z, qaCharacterShadowPackedTriangle1.w, qaCharacterShadowPackedTriangle2.x);`);
  const scalar = scalarReads(knownQuery.replace(`fn ${queryName}(`, `fn ${scalarName}(`), selector, allowed);
  const edits = [{start: at, end: at + declaration.length, text: packedDeclaration + adapter},
    {start: range.start, end: range.end, text: fast + '\n\n' + scalar}];
  // Convert other scalar readers separately, keeping offsets valid until both
  // original ranges have been replaced. Sentinels never enter the WGSL result.
  const token = 'qaCharacterShadowPackedInsertion';
  let output = source;
  for (const [index, edit] of edits.map((edit, index) => ({...edit, index})).sort((a, b) => b.start - a.start).map(edit => [edit.index, edit]))
    output = output.slice(0, edit.start) + `${token}${index}` + output.slice(edit.end);
  output = scalarReads(output, selector, allowed);
  for (const [index, edit] of edits.entries()) {
    const marker = `${token}${index}`, masked = selector.maskStageComments(output), start = masked.indexOf(marker);
    require(start >= 0 && masked.indexOf(marker, start + marker.length) < 0, 'insertion collision');
    output = output.slice(0, start) + edit.text + output.slice(start + marker.length);
  }
  require(!/\bcharacterTris\b/.test(selector.maskStageComments(output)), 'unconverted scalar storage use');
  return selector.selectStageModuleSource(output, entryPoint);
}
