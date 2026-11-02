/** Pure WGSL syntax and dependency-closure selection. */
(function () {
function functionRange(source, name) {
  // Comment text is not syntax; masking retains offsets into the original WGSL.
  const masked = maskStageComments(source);
  const matches = [...masked.matchAll(new RegExp(`\\bfn ${name}\\s*\\(`, 'g'))];
  if (matches.length !== 1) throw new Error(`Expected one ${name} function`);
  const start = matches[0].index;
  const open = masked.indexOf('{', start);
  if (open < 0) throw new Error(`Missing body ${name}`);
  let depth = 1;
  let end = open + 1;
  for (; end < source.length && depth; end++) {
    if (masked[end] === '{') depth++;
    if (masked[end] === '}') depth--;
  }
  if (depth) throw new Error(`Unclosed ${name}`);
  return { start, end, text: source.slice(start, end) };
}

// Masking preserves source offsets, including nested WGSL comments.
function maskStageComments(source) {
  let depth = 0;
  let line = false;
  let out = '';
  for (let i = 0; i < source.length; i++) {
    const c = source[i], next = source[i + 1];
    if (line) {
      if (c === '\n' || c === '\r') { line = false; out += c; }
      else out += ' ';
    } else if (depth) {
      if (c === '/' && next === '*') { depth++; out += '  '; i++; }
      else if (c === '*' && next === '/') { depth--; out += '  '; i++; }
      else out += c === '\n' || c === '\r' ? c : ' ';
    } else if (c === '/' && next === '/') { line = true; out += '  '; i++; }
    else if (c === '/' && next === '*') { depth = 1; out += '  '; i++; }
    else out += c;
  }
  if (depth) throw new Error('Unclosed stage helper comment');
  return out;
}

function stageHelperRanges(source) {
  const masked = maskStageComments(source);
  const ranges = [];
  const names = new Set();
  let pos = 0;
  while (pos < masked.length) {
    while (/\s/.test(masked[pos] || '') && pos < masked.length) pos++;
    if (pos === masked.length) break;
    const header = masked.slice(pos).match(/^fn\s+([A-Za-z_]\w*)\s*\(/);
    if (!header) throw new Error('Unexpected nonfunction stage helper content');
    const name = header[1];
    if (names.has(name)) throw new Error(`Duplicate stage helper: ${name}`);
    const open = masked.indexOf('{', pos);
    if (open < 0) throw new Error(`Missing stage helper body: ${name}`);
    let end = open + 1, depth = 1;
    for (; end < masked.length && depth; end++) {
      if (masked[end] === '{') depth++;
      if (masked[end] === '}') depth--;
    }
    if (depth) throw new Error(`Unclosed stage helper: ${name}`);
    names.add(name);
    ranges.push({ name, text: source.slice(pos, end) });
    pos = end;
  }
  return ranges;
}

const stageBuiltins = new Set(('if for while switch f32 i32 u32 bool '
  + 'vec2f vec3f vec4f vec2u vec3u vec4u vec2i vec3i vec4i '
  + 'select mix clamp min max abs length normalize dot cross sqrt inverseSqrt '
  + 'refract reflect pow exp exp2 log log2 sin cos tan atan atan2 acos asin '
  + 'floor ceil fract round trunc sign smoothstep step saturate quantizeToF16 '
  + 'textureLoad textureStore textureDimensions arrayLength bitcast').split(' '));

function removeStageWrappers(source, names) {
  let output = source;
  for (const name of names) {
    const range = functionRange(output, name);
    output = output.slice(0, range.start) + output.slice(range.end);
  }
  const masked = maskStageComments(output);
  for (const name of names) {
    if (new RegExp(`\\b${name}\\s*\\(`).test(masked)) {
      throw new Error(`Retained stage call to removed wrapper: ${name}`);
    }
  }
  return output;
}

function selectStageHelperSource(helperSource, entrySource, externalSource) {
  if ([helperSource, entrySource, externalSource].some(s => typeof s !== 'string')) {
    throw new Error('Stage helper selection requires source strings');
  }
  const ranges = stageHelperRanges(helperSource);
  const byName = new Map(ranges.map(r => [r.name, r]));
  const external = new Set([...maskStageComments(externalSource)
    .matchAll(/\b(?:fn|struct|alias)\s+([A-Za-z_]\w*)/g)].map(m => m[1]));
  for (const name of byName.keys()) {
    if (external.has(name)) throw new Error(`Stage helper collision: ${name}`);
  }
  const calls = text => {
    const found = new Set();
    const masked = maskStageComments(text);
    for (const match of masked.matchAll(/\b([A-Za-z_]\w*)\s*\(/g)) {
      if (masked[match.index - 1] === '@') continue;
      const name = match[1];
      if (byName.has(name)) found.add(name);
      else if (!external.has(name) && !stageBuiltins.has(name)) {
        throw new Error(`Unknown stage helper dependency: ${name}`);
      }
    }
    return found;
  };
  // Validate even unused helpers: a new unresolved call must not be hidden.
  for (const range of ranges) calls(range.text);
  const selected = new Set();
  const queue = [...calls(entrySource)];
  for (const match of maskStageComments(externalSource).matchAll(/\b([A-Za-z_]\w*)\s*\(/g)) {
    if (byName.has(match[1])) queue.push(match[1]);
  }
  while (queue.length) {
    const name = queue.pop();
    if (selected.has(name)) continue;
    selected.add(name);
    queue.push(...calls(byName.get(name).text));
  }
  return ranges.filter(r => selected.has(r.name)).map(r => r.text).join('\n');
}

const moduleBuiltins = new Set([...stageBuiltins, ...('return const_assert '
  + 'vec2 vec3 vec4 mat2x2 mat2x3 mat2x4 mat3x2 mat3x3 mat3x4 mat4x2 mat4x3 mat4x4 '
  + 'mat2x2f mat2x3f mat2x4f mat3x2f mat3x3f mat3x4f mat4x2f mat4x3f mat4x4f '
  + 'array atomic radians degrees distance faceForward all any fma ldexp '
  + 'atomicLoad atomicStore atomicAdd atomicSub atomicMax atomicMin atomicAnd atomicOr atomicXor atomicExchange atomicCompareExchangeWeak '
  + 'textureSample textureSampleLevel textureSampleGrad textureGather textureSampleCompare '
  + 'dpdx dpdy modf workgroupBarrier storageBarrier textureBarrier').split(' ')]);

function selectStageModuleSource(source, entryPoint) {
  if (typeof source !== 'string' || !/^[A-Za-z_]\w*$/.test(entryPoint || '')) {
    throw new Error('Stage module selection requires source and entry point');
  }
  const masked = maskStageComments(source);
  const declarations = new Map();
  const functions = new Map();
  const globals = [];
  let pos = 0;
  const skip = () => { while (pos < masked.length && /\s/.test(masked[pos])) pos++; };
  const word = () => {
    const match = masked.slice(pos).match(/^[A-Za-z_]\w*/);
    if (!match) throw new Error(`Malformed stage module identifier at ${pos}`);
    pos += match[0].length;
    return match[0];
  };
  const balanced = () => {
    const pairs = { '(': ')', '[': ']', '{': '}' };
    const stack = [pairs[masked[pos++]]];
    while (pos < masked.length && stack.length) {
      const c = masked[pos++];
      if (pairs[c]) stack.push(pairs[c]);
      else if (')]}'.includes(c) && stack.pop() !== c) throw new Error('Malformed stage module delimiters');
    }
    if (stack.length) throw new Error('Unclosed stage module declaration');
  };
  const register = (name, kind) => {
    if (declarations.has(name) || moduleBuiltins.has(name)) throw new Error(`Stage module collision: ${name}`);
    declarations.set(name, kind);
  };
  while (pos < masked.length) {
    skip();
    if (pos === masked.length) break;
    const declarationStart = pos;
    const attributes = [];
    while (masked[pos] === '@') {
      pos++; attributes.push(word()); skip();
      if (masked[pos] === '(') balanced();
      skip();
    }
    const start = pos;
    const kind = word();
    skip();
    if (kind === 'fn') {
      if (attributes.some(name => !['compute', 'vertex', 'fragment', 'workgroup_size', 'must_use', 'diagnostic'].includes(name))) {
        throw new Error('Unsupported stage function attribute');
      }
      const name = word(); register(name, kind); skip();
      if (masked[pos] !== '(') throw new Error(`Malformed stage function signature: ${name}`);
      balanced(); skip();
      if (masked.slice(pos, pos + 2) === '->') {
        pos += 2;
        const resultStart = pos;
        while (pos < masked.length && masked[pos] !== '{') {
          if (/[;}]/.test(masked[pos])) throw new Error(`Malformed stage function result: ${name}`);
          if (masked[pos] === '(' || masked[pos] === '[') balanced();
          else pos++;
        }
        if (!masked.slice(resultStart, pos).trim()) throw new Error(`Missing stage function result: ${name}`);
      }
      skip();
      if (masked[pos] !== '{') throw new Error(`Missing stage function body: ${name}`);
      balanced();
      // Include parsed attributes in removal spans: no orphan @vertex/@compute, etc.
      const text = masked.slice(start, pos);
      if (/\bfn\b/.test(text.slice(2))) throw new Error(`Nested stage function declaration: ${name}`);
      functions.set(name, { start: declarationStart, end: pos, text });
    } else if (kind === 'struct') {
      register(word(), kind); skip();
      if (masked[pos] !== '{') throw new Error('Malformed stage struct');
      balanced(); skip();
      if (masked[pos] === ';') pos++;
      globals.push(masked.slice(declarationStart, pos));
    } else if (['alias', 'const', 'override', 'var', 'enable', 'requires', 'diagnostic', 'const_assert'].includes(kind)) {
      if (kind === 'var' && masked[pos] === '<') {
        const end = masked.indexOf('>', pos);
        if (end < 0 || /[;{}]/.test(masked.slice(pos, end))) throw new Error('Malformed stage variable qualifier');
        pos = end + 1; skip();
      }
      if (['alias', 'const', 'override', 'var'].includes(kind)) {
        register(word(), kind); skip();
        const allowed = kind === 'alias' ? '=' : kind === 'var' ? ':' : ':=';
        if (!allowed.includes(masked[pos]) || !masked[pos]) throw new Error('Malformed stage global definition');
      }
      while (pos < masked.length && masked[pos] !== ';') {
        if ('{}'.includes(masked[pos])) throw new Error('Malformed stage global declaration');
        if (masked[pos] === '(' || masked[pos] === '[') balanced();
        else if (')]'.includes(masked[pos])) throw new Error('Malformed stage global delimiter');
        else pos++;
      }
      if (masked[pos] !== ';') throw new Error('Unclosed stage global declaration');
      pos++;
      // Directives have no callable initializers (diagnostic(...) is not a call).
      if (!['enable', 'requires', 'diagnostic'].includes(kind)) globals.push(masked.slice(declarationStart, pos));
    } else {
      throw new Error(`Unexpected stage module declaration: ${kind}`);
    }
  }
  if (!functions.has(entryPoint)) throw new Error(`Missing stage module entry: ${entryPoint}`);
  const calls = text => {
    const found = new Set();
    for (const match of text.matchAll(/\b([A-Za-z_]\w*)/g)) {
      let before = match.index - 1;
      while (before >= 0 && /\s/.test(text[before])) before--;
      if (text[before] === '@') continue;
      let end = match.index + match[0].length;
      while (/\s/.test(text[end] || '') && end < text.length) end++;
      if (text[end] === '<') {
        // Template arguments can contain nested types and parenthesized expressions.
        let angle = 1, parens = 0, brackets = 0;
        for (end++; end < text.length && angle; end++) {
          const c = text[end];
          if (';{}'.includes(c)) break;
          if (c === '(') parens++;
          else if (c === ')') parens--;
          else if (c === '[') brackets++;
          else if (c === ']') brackets--;
          else if (!parens && !brackets && c === '<') angle++;
          else if (!parens && !brackets && c === '>') angle--;
        }
        if (angle) continue;
        while (/\s/.test(text[end] || '') && end < text.length) end++;
      }
      if (text[end] !== '(') continue;
      const name = match[1];
      if (functions.has(name)) found.add(name);
      else if (!moduleBuiltins.has(name) && !['struct', 'alias'].includes(declarations.get(name))) {
        throw new Error(`Unknown stage module dependency: ${name}`);
      }
    }
    return found;
  };
  const dependencies = new Map([...functions].map(([name, range]) => [name, calls(range.text)]));
  const queue = [entryPoint, ...calls(globals.join('\n'))];
  const selected = new Set();
  while (queue.length) {
    const name = queue.pop();
    if (selected.has(name)) continue;
    selected.add(name);
    queue.push(...dependencies.get(name));
  }
  let output = '', cursor = 0;
  for (const [name, range] of functions) {
    if (selected.has(name)) continue;
    output += source.slice(cursor, range.start);
    cursor = range.end;
  }
  return output + source.slice(cursor);
}

  window.EngineWgslModuleSelector = Object.freeze({
    functionRange, maskStageComments, stageHelperRanges, removeStageWrappers,
    selectStageHelperSource, selectStageModuleSource,
  });
})();
