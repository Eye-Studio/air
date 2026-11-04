// Diagnostic only. No source factory, graph, resource, or default installation.
const SIGNATURE = 'fn traceOpaqueSceneResult(ro: vec3f, rd: vec3f, skipRing: f32) -> SceneTraceResult {\n';
const QUERY = '  let bodyHit = intersectGravityBodyHit(ro, rd);\n';
const LOCAL = '  var hit = makeHit();\n';

function withoutComments(source) {
  let code = '', block = 0, line = false;
  for (let i = 0; i < source.length; i++) {
    const pair = source.slice(i, i + 2);
    if (!line && pair === '/*') { block++; code += '  '; i++; }
    else if (block && pair === '*/') { block--; code += '  '; i++; }
    else if (!block && !line && pair === '//') { line = true; code += '  '; i++; }
    else {
      code += block || line ? (source[i] === '\n' ? '\n' : ' ') : source[i];
      if (source[i] === '\n') line = false;
    }
  }
  if (block) throw Error('Unexpected body query comment shape');
  return code;
}

/** Schedule only the canonical unconditional body query before local Hit state. */
export function bodyQueryBeforeLocals(source) {
  if (typeof source !== 'string') throw TypeError('Body query source must be a string');
  const code = withoutComments(source);
  const declarations = [...code.matchAll(/\bfn\s+traceOpaqueSceneResult\s*\(/g)];
  const start = declarations[0]?.index;
  if (declarations.length !== 1 || !source.startsWith(SIGNATURE, start)) {
    throw Error('Unexpected body query function shape');
  }
  if (code.slice(0, start).split('{').length !== code.slice(0, start).split('}').length) {
    throw Error('Unexpected nested body query function shape');
  }
  let end = start + SIGNATURE.length;
  let depth = 1;
  while (depth && end < source.length) {
    if (code[end] === '{') depth++;
    if (code[end] === '}') depth--;
    end++;
  }
  const body = source.slice(start, end);
  let hash = 2166136261;
  for (const character of body) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619) >>> 0;
  // Pin the complete reviewed function, not merely permissive move anchors.
  if (depth || body.length !== 4648 || hash !== 0x0c32a4b6
      || !body.startsWith(SIGNATURE + LOCAL)
      || body.split(QUERY).length !== 2
      || !body.includes(QUERY + '  let tBody = bodyHit.t;\n')
      || !body.endsWith('  return SceneTraceResult(hit, tBody);\n}')) {
    throw Error('Unexpected canonical body query shape (drift or already transformed)');
  }
  const changed = body.replace(QUERY, '').replace(SIGNATURE + LOCAL, SIGNATURE + QUERY + LOCAL);
  return source.slice(0, start) + changed + source.slice(end);
}
