// Diagnostic-only source reduction. Keep all non-function declarations intact.
export function maskWgslComments(source) {
  const chars = source.split('');
  // WGSL supports nested block comments. Mask comments before locating braces.
  for (let i = 0; i < chars.length;) {
    if (source.startsWith('//', i)) {
      while (i < chars.length && source[i] !== '\n') chars[i++] = ' ';
    } else if (source.startsWith('/*', i)) {
      let depth = 1;
      chars[i++] = ' '; chars[i++] = ' ';
      while (i < chars.length && depth) {
        if (source.startsWith('/*', i)) { depth++; chars[i++] = ' '; chars[i++] = ' '; }
        else if (source.startsWith('*/', i)) { depth--; chars[i++] = ' '; chars[i++] = ' '; }
        else { if (source[i] !== '\n') chars[i] = ' '; i++; }
      }
      if (depth) throw new Error('unterminated WGSL comment');
    } else i++;
  }
  return chars.join('');
}

export function retainReachableWgslFunctions(source, roots) {
  const masked = maskWgslComments(source);
  const functions = new Map();
  const pattern = /\bfn\s+([A-Za-z_][A-Za-z_0-9]*)\s*\(/g;
  for (let match; (match = pattern.exec(masked));) {
    const start = match.index;
    const body = masked.indexOf('{', pattern.lastIndex);
    if (body < 0) throw new Error(`missing body: ${match[1]}`);
    let end = body + 1, depth = 1;
    while (end < masked.length && depth) {
      if (masked[end] === '{') depth++;
      if (masked[end] === '}') depth--;
      end++;
    }
    if (depth) throw new Error(`unterminated body: ${match[1]}`);
    if (functions.has(match[1])) throw new Error(`duplicate function: ${match[1]}`);
    functions.set(match[1], {start,end,body:masked.slice(body,end)});
    pattern.lastIndex = end;
  }
  const keep = new Set(), pending = [...roots];
  for (const root of roots) if (!functions.has(root)) throw new Error(`missing root: ${root}`);
  while (pending.length) {
    const name = pending.pop();
    if (keep.has(name)) continue;
    keep.add(name);
    for (const call of functions.get(name).body.matchAll(/\b([A-Za-z_][A-Za-z_0-9]*)\s*\(/g)) {
      if (functions.has(call[1]) && !keep.has(call[1])) pending.push(call[1]);
    }
  }
  let result = source;
  for (const [name,fn] of [...functions].reverse()) {
    if (keep.has(name)) continue;
    // Helpers must be unattributed; otherwise removing fn leaves orphan attrs.
    const before = masked.slice(0,fn.start).trimEnd();
    if (/@[A-Za-z_][A-Za-z_0-9]*\s*(?:\([^{};]*\))?$/.test(before)) {
      throw new Error(`cannot remove attributed entrypoint: ${name}`);
    }
    result = result.slice(0,fn.start) + source.slice(fn.start,fn.end).replace(/[^\r\n]/g,' ') + result.slice(fn.end);
  }
  return {source:result, kept:[...keep], removed:[...functions.keys()].filter(name=>!keep.has(name))};
}
