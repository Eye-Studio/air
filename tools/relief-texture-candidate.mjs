export const RELIEF_TEXTURE_WIDTH = 1024;

const readFunction = 'qaReliefTextureRead';
const textureName = 'qaReliefTexture';
const countName = 'qaReliefTextureCount';
const countType = 'QaReliefTextureCount';
const reserved = new RegExp(`\\b(?:${[readFunction, textureName, countName, countType].join('|')})\\b`);
const fail = message => { throw Error(`Relief texture candidate: ${message}`); };

/** QA memory transport only; upload and actual backend robustness are caller gates. */
export function buildReliefTextureCandidate(stage, selector) {
  if (!stage || typeof stage.code !== 'string' || stage.code.length > 16 * 1024 * 1024
    || !Array.isArray(stage.bindGroups) || !Array.isArray(stage.bindGroups[0]?.entries)
    || typeof stage.entryPoint !== 'string' || typeof selector?.maskStageComments !== 'function'
    || typeof selector?.functionRange !== 'function') fail('complete generated stage and selector required');
  selector.functionRange(stage.code, stage.entryPoint);
  const source = stage.code, masked = selector.maskStageComments(source);
  if (masked.length !== source.length) fail('comment mask must preserve offsets');
  if (reserved.test(masked)) fail('helper namespace collision');
  const declaration = /@group\s*\(\s*0\s*\)\s*@binding\s*\(\s*18\s*\)\s*var\s*<\s*storage\s*,\s*read\s*>\s*globalRelief\s*:\s*array\s*<\s*f32\s*>\s*;/g;
  const declarations = [...masked.matchAll(declaration)];
  if (declarations.length !== 1) fail('one readonly group0 binding18 globalRelief array required');
  const original = declarations[0], declarationEnd = original.index + original[0].length;
  let binding18 = 0;
  for (const [attributes] of masked.matchAll(/(?:@\w+\s*\([^)]*\)\s*)+var\b/g)) {
    if (!/@group\s*\(\s*0\s*\)/.test(attributes)) continue;
    if (/@binding\s*\(\s*19\s*\)/.test(attributes)) fail('group0 binding19 collision');
    if (/@binding\s*\(\s*18\s*\)/.test(attributes)) binding18++;
  }
  if (binding18 !== 1) fail('duplicate group0 binding18 declaration');
  const entries = stage.bindGroups[0].entries;
  if (entries.some(e => e?.binding === 19)) fail('group0 binding19 layout collision');
  const buffers = entries.filter(e => e?.binding === 18);
  if (buffers.length !== 1) fail('one group0 binding18 layout required');
  const layout = buffers[0], buffer = layout.buffer;
  if (!buffer || buffer.type !== 'read-only-storage' || buffer.hasDynamicOffset === true
    || (buffer.hasDynamicOffset !== undefined && buffer.hasDynamicOffset !== false)
    || Object.keys(layout).some(k => !['binding', 'visibility', 'buffer'].includes(k))
    || Object.keys(buffer).some(k => !['type', 'hasDynamicOffset', 'minBindingSize'].includes(k))
    || !Number.isInteger(layout.visibility) || layout.visibility <= 0 || layout.visibility > 7
    || (buffer.minBindingSize !== undefined && (!Number.isSafeInteger(buffer.minBindingSize)
      || buffer.minBindingSize < 0 || buffer.minBindingSize % 4 !== 0))) fail('unsupported binding18 buffer layout');

  const skip = (at, end) => { while (at < end && /\s/.test(masked[at])) at++; return at; };
  function closeIndex(open, end) {
    const stack = [']'];
    for (let at = open + 1; at < end; at++) {
      const c = masked[at];
      if (c === '[' || c === '(') stack.push(c === '[' ? ']' : ')');
      else if (c === ']' || c === ')') {
        if (stack.pop() !== c) fail('unbalanced index expression');
        if (!stack.length) return at;
      } else if ('{};'.includes(c)) fail('unsupported index expression');
    }
    fail('unclosed index expression');
  }
  let reads = 0, lengths = 0;
  function rewrite(start, end, depth = 0) {
    if (depth > 64) fail('nested index depth exceeds 64');
    const tokens = /\barrayLength\s*\(\s*&\s*globalRelief\s*\)|\bglobalRelief\b/g;
    tokens.lastIndex = start;
    let result = '', cursor = start, match;
    while ((match = tokens.exec(masked)) && match.index < end) {
      const at = match.index;
      if (at >= original.index && at < declarationEnd) continue;
      result += source.slice(cursor, at);
      if (match[0].startsWith('arrayLength')) {
        lengths++;
        result += `${countName}.count`;
        cursor = tokens.lastIndex;
      } else {
        const open = skip(tokens.lastIndex, end);
        if (masked[open] !== '[') fail('unexpected globalRelief use (array read required)');
        const before = masked.slice(start, at);
        if (/(?:^|[^&])&(?:\s*\()*\s*$/.test(before) || /(?:\+\+|--|\.)\s*$/.test(before)) {
          fail('globalRelief pointers/writes are unsupported');
        }
        const close = closeIndex(open, end);
        const indexStart = skip(open + 1, close);
        if (indexStart === close) fail('empty index expression');
        const after = masked.slice(skip(close + 1, end), end).replace(/^(?:\)\s*)+/, '');
        if (/^(?:=(?!=)|[+\-*/%&|^]=|<<=|>>=|\+\+|--)/.test(after)) fail('globalRelief writes are unsupported');
        reads++;
        result += `${readFunction}(u32(${rewrite(open + 1, close, depth + 1)}))`;
        cursor = close + 1;
      }
      tokens.lastIndex = cursor;
    }
    return result + source.slice(cursor, end);
  }
  // Keep original offsets until both sides of the declaration have been rewritten.
  const prefix = rewrite(0, original.index), suffix = rewrite(declarationEnd, source.length);
  if (!reads) fail('no globalRelief reads to transport');
  const replacement = `@group(0) @binding(18) var ${textureName}: texture_2d<u32>;
struct ${countType} { count: u32, pad0: u32, pad1: u32, pad2: u32, }
@group(0) @binding(19) var<uniform> ${countName}: ${countType};`;
  const helper = `
fn ${readFunction}(index: u32) -> f32 {
  if (index >= ${countName}.count) { return 0.0; }
  let coordinate = vec2i(i32(index & 1023u), i32(index >> 10u));
  return bitcast<f32>(textureLoad(${textureName}, coordinate, 0).x);
}
`;
  const candidate = structuredClone(stage);
  candidate.code = prefix + replacement + suffix + helper;
  candidate.bindGroups[0].entries = entries.map(e => e.binding === 18
    ? { binding: 18, visibility: layout.visibility, texture: { sampleType: 'uint', viewDimension: '2d', multisampled: false } }
    : structuredClone(e));
  candidate.bindGroups[0].entries.push({ binding: 19, visibility: layout.visibility,
    buffer: { type: 'uniform', minBindingSize: 16 } });
  candidate.bindGroups[0].entries.sort((a, b) => a.binding - b.binding);
  candidate.manifest = { ...candidate.manifest, activation: 'QA candidate only; no ordinary factory or activation',
    width: RELIEF_TEXTURE_WIDTH, format: 'r32uint', metadataBytes: 16, textureBinding: 18, countBinding: 19,
    readFunction, textureName, countName, readCount: reads, arrayLengthCount: lengths,
    outOfBounds: 'zero for index >= logical count, including count zero',
    requiresExactLogicalCount: true, requiresFreshSnapshot: true, filtering: false,
    performanceAccepted: false, fullSceneAccepted: false };
  return candidate;
}
