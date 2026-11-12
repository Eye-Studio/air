import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const window = {};
vm.runInNewContext(await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js', import.meta.url), 'utf8'), {window});
const {maskStageComments, functionRange} = window.EngineWgslModuleSelector;

/** Syntactic callsite expansion only: no loop counts, branch probabilities,
 * compiler inlining, instruction cost or runtime performance are inferred. */
export function wgslCallCost(source, entry) {
  assert.equal(typeof source, 'string');
  const masked = maskStageComments(source);
  const names = [...masked.matchAll(/\bfn\s+([A-Za-z_]\w*)\s*\(/g)].map(m => m[1]);
  assert.equal(new Set(names).size, names.length, 'Duplicate function');
  assert.ok(names.includes(entry), 'Missing entry');
  const functions = new Map(names.map(name => {
    const range = functionRange(masked, name), body = range.text.slice(range.text.indexOf('{') + 1, -1);
    const calls = new Map();
    for (const m of body.matchAll(/\b([A-Za-z_]\w*)\s*\(/g)) if (names.includes(m[1])) calls.set(m[1], (calls.get(m[1]) ?? 0) + 1);
    return [name, {calls, bytes: Buffer.byteLength(range.text)}];
  }));
  const visiting = new Set(), visited = new Set(), order = [];
  function visit(name) {
    assert.ok(!visiting.has(name), 'Recursive call graph');
    if (visited.has(name)) return;
    visiting.add(name); for (const next of functions.get(name).calls.keys()) visit(next);
    visiting.delete(name); visited.add(name); order.push(name);
  }
  visit(entry);
  const count = new Map([[entry, 1n]]);
  for (const name of order.reverse()) for (const [callee, sites] of functions.get(name).calls) count.set(callee, (count.get(callee) ?? 0n) + count.get(name) * BigInt(sites));
  const ranked = [...count].sort((a, b) => a[1] === b[1] ? a[0].localeCompare(b[0]) : a[1] > b[1] ? -1 : 1);
  return {entry, sourceBytes: Buffer.byteLength(source), declaredFunctions: names.length, reachableFunctions: count.size,
    expandedFunctionInstances: [...count.values()].reduce((a, b) => a + b, 0n).toString(),
    expandedFunctionBytes: [...count].reduce((sum, [name, n]) => sum + BigInt(functions.get(name).bytes) * n, 0n).toString(),
    calls: ranked.map(([name, n]) => ({name, instances: n.toString(), directCallsites: [...functions.get(name).calls.values()].reduce((a, b) => a + b, 0)})),
    scope: 'Syntactic callsite expansion; mutually exclusive branches counted, loops counted once. Not compiler IR, instructions, compile time or GPU cost.'};
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [file, entry] = process.argv.slice(2);
  console.log(JSON.stringify(wgslCallCost(await readFile(file, 'utf8'), entry), null, 2));
}
