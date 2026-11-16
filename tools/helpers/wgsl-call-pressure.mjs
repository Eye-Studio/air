// Static call-site expansion, not a compiler IR or a GPU cost prediction.
export function inspectWgslCallPressure(source, selector, entryPoint) {
  if (typeof source !== 'string' || typeof selector?.maskStageComments !== 'function'
      || typeof selector?.functionRange !== 'function') throw TypeError('WGSL source and selector required');
  const masked = selector.maskStageComments(source);
  const functions = new Map();
  for (const match of masked.matchAll(/\bfn\s+([A-Za-z_]\w*)\s*\(/g)) {
    const name = match[1];
    if (functions.has(name)) throw Error(`Duplicate function: ${name}`);
    const range = selector.functionRange(source, name);
    const body = masked.slice(range.start, range.end);
    const open = body.indexOf('{');
    functions.set(name, { name, sourceChars: range.end - range.start,
      body: body.slice(open + 1, -1), calls: new Map() });
  }
  if (!functions.has(entryPoint)) throw Error(`Missing entry point: ${entryPoint}`);
  for (const fn of functions.values()) {
    for (const call of fn.body.matchAll(/\b([A-Za-z_]\w*)\s*\(/g)) {
      if (functions.has(call[1])) fn.calls.set(call[1], (fn.calls.get(call[1]) ?? 0) + 1);
    }
  }
  const ordered = [], visiting = new Set(), visited = new Set();
  function visit(name) {
    if (visiting.has(name)) throw Error(`Recursive call graph: ${name}`);
    if (visited.has(name)) return;
    visiting.add(name);
    for (const child of functions.get(name).calls.keys()) visit(child);
    visiting.delete(name); visited.add(name); ordered.push(name);
  }
  visit(entryPoint);
  const counts = new Map([[entryPoint, 1n]]);
  for (const name of ordered.toReversed()) {
    for (const [child, sites] of functions.get(name).calls) {
      counts.set(child, (counts.get(child) ?? 0n) + counts.get(name) * BigInt(sites));
    }
  }
  const rows = ordered.map(name => {
    const fn = functions.get(name), copies = counts.get(name);
    return { name, sourceChars: fn.sourceChars, staticCopies: copies.toString(),
      expandedSourceChars: (copies * BigInt(fn.sourceChars)).toString(),
      calls: Object.fromEntries(fn.calls) };
  }).sort((a, b) => {
    const x = BigInt(a.expandedSourceChars), y = BigInt(b.expandedSourceChars);
    return x === y ? a.name.localeCompare(b.name) : x > y ? -1 : 1;
  });
  return { entryPoint, sourceChars: source.length, reachableFunctions: rows.length,
    unreachableFunctions: functions.size - rows.length,
    expandedSourceChars: rows.reduce((n, row) => n + BigInt(row.expandedSourceChars), 0n).toString(),
    limitations: 'Counts syntactic user-function call sites only; ignores loops, branch exclusivity, constants, compiler optimization and builtins. Not compile time or GPU work.',
    rows };
}
