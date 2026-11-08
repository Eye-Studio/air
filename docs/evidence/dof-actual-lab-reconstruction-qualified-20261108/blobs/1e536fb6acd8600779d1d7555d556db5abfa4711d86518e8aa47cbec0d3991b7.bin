const once = (source, from, to) => {
  if (source.split(from).length !== 2) throw Error('Character BVH visibility anchor drift');
  return source.replace(from, to);
};
// Source-drift checksum, not authentication of untrusted resource contents.
function checksum(source) {
  let value = 0xcbf29ce484222325n;
  for (let i = 0; i < source.length; i++)
    value = BigInt.asUintN(64, (value ^ BigInt(source.charCodeAt(i))) * 0x100000001b3n);
  return value.toString(16);
}

function visibilitySource(h, originalFactory) {
  const source = originalFactory();
  if (source.length !== 17228 || checksum(source) !== 'fc735c407f5bcaaf')
    throw Error('Canonical character shader drift; requalify full BVH visibility');
  if (/qaCharacter/.test(source)) throw Error('Character visibility namespace collision');
  const range = h.window.EngineDirectTransportBuilder.functionRange;
  const originalQuery = range(source, 'characterBvhQuery').text;
  let query = once(originalQuery,
    'fn characterBvhQuery(ro: vec3f, rd: vec3f, maxDist: f32, nodes: i32, triBase: i32, stopOnHit: bool) -> f32 {',
    `fn qaCharacterNearest(ro: vec3f, rd: vec3f, maxDist: f32, nodes: i32, triBase: i32) -> vec4f {
  let size = arrayLength(&characterTris);
  if (size > 2147483647u || nodes <= 0 || nodes > 16777216 || triBase < nodes * 8 ||
      u32(triBase) > size || size - u32(triBase) < 16u) { return vec4f(-1.0, 0.0, 0.0, -1.0); }`);
  query = once(query, '  var found = false;', '  var nearest = vec4f(-1.0, 0.0, 0.0, -1.0);');
  query = once(query, '    let parallel = abs(rd) < vec3f(1e-20);', `    let escapeValue = characterTris[b + 3];
    if (!(escapeValue > f32(node)) || !(escapeValue <= f32(nodes)) || floor(escapeValue) != escapeValue ||
        !all(abs(lo) <= vec3f(1e30)) || !all(abs(hi) <= vec3f(1e30)) || any(lo > hi)) {
      return vec4f(-1.0, 0.0, 0.0, -1.0);
    }
    let parallel = abs(rd) < vec3f(1e-20);`);
  query = once(query, '    let tri = i32(characterTris[b + 7]);', `    let triValue = characterTris[b + 7];
    if (!(triValue >= -1.0) || !(triValue <= 16777215.0) || floor(triValue) != triValue) {
      return vec4f(-1.0, 0.0, 0.0, -1.0);
    }
    let tri = i32(triValue);`);
  query = once(query, '      let t = triBase + tri * 16;', `      if (u32(tri) > (size - u32(triBase) - 16u) / 16u) {
        return vec4f(-1.0, 0.0, 0.0, -1.0);
      }
      let t = triBase + tri * 16;`);
  query = once(query, '        if (stopOnHit) { return hit.x; }\n', '');
  // Preserve original indexed-mesh ownership on exact coplanar/seam ties,
  // independently of the BVH leaf visitation order.
  query = once(query, 'if (hit.x > 0.0 && hit.x < best)',
    'if (hit.x > 0.0 && (hit.x < best || (hit.x == best && (nearest.w < 0.0 || f32(tri) < nearest.w))))');
  query = once(query, '        found = true;', '        nearest = vec4f(hit.xyz, f32(tri));');
  query = once(query, '  return select(-1.0, best, found);', '  return nearest;');

  const position = range(source, 'charTriPos').text.replace('fn charTriPos(', 'fn qaCharacterTriPos(')
    .replace('tri: i32, slot: i32', 'tri: i32, slot: i32, fullBase: i32')
    .replace('let b = tri * 16 + slot * 3;', 'let b = fullBase + tri * 16 + slot * 3;');
  const uv = range(source, 'charTriUv').text.replace('fn charTriUv(', 'fn qaCharacterTriUv(')
    .replace('tri: i32, slot: i32', 'tri: i32, slot: i32, fullBase: i32')
    .replace('let b = tri * 16 + 9 + slot * 2;', 'let b = fullBase + tri * 16 + 9 + slot * 2;');
  const trace = range(source, 'traceCharacter').text;
  const end = '    }\n  }\n  return hit;\n}';
  if (!trace.endsWith(end)) throw Error('Canonical character material boundary drift');
  let material = trace.slice(trace.indexOf('      let w = 1.0 - triHit.y - triHit.z;'), -end.length);
  if (!material.startsWith('      let w =')) throw Error('Canonical character material missing');
  for (const slot of [0, 1, 2]) material = once(material, `charTriUv(i, ${slot})`, `qaCharacterTriUv(i, ${slot}, fullBase)`);
  const replacement = `fn traceCharacter(ro: vec3f, rd: vec3f) -> Hit {
  var hit = makeHit();
  let nodeValue = -u.labMaterialParams.z;
  let baseValue = u.labMaterialParams.w;
  if (!(nodeValue >= 1.0) || !(nodeValue <= 16777216.0) || floor(nodeValue) != nodeValue ||
      !(baseValue >= 0.0) || !(baseValue <= 2147483520.0) || floor(baseValue) != baseValue ||
      !all(abs(ro) <= vec3f(1e30)) || !all(abs(rd) <= vec3f(1e30)) || all(rd == vec3f(0.0))) { return hit; }
  let fullBase = i32(baseValue);
  let triHit = qaCharacterNearest(ro, rd, 1e30, i32(nodeValue), fullBase);
  if (!(triHit.x > 0.0)) { return hit; }
  let i = i32(triHit.w);
  let v0 = qaCharacterTriPos(i, 0, fullBase);
  let v1 = qaCharacterTriPos(i, 1, fullBase);
  let v2 = qaCharacterTriPos(i, 2, fullBase);
${material}
  return hit;
}`;
  return source.replace(trace, replacement) + '\n' + query + '\n' + position + '\n' + uv;
}

/** Optional full-mesh primary visibility. Does not activate producer demand,
 * mutate the ordinary shader bank, or change any shadow/line-visibility API. */
export function withCharacterBvhVisibility(h) {
  const original = h?.ray?.createRayCharacterWGSL;
  if (typeof original !== 'function') throw Error('Canonical character factory required');
  const code = visibilitySource(h, original);
  const ray = Object.freeze({ ...h.ray, createRayCharacterWGSL: () => code });
  return { ...h, ray, window: { ...h.window,
    EngineShaderChunks: { ...h.window.EngineShaderChunks, webgpuRay: ray } },
    characterVisibility: Object.freeze({ fullBvh: true, triangleStrideFloats: 16,
      subsetRequired: false, primaryFallback: false, ordinaryAccepted: false, performanceAccepted: false }) };
}
