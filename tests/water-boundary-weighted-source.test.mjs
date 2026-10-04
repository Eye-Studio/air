import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assembleBoundaryEnergyCsr } from '../engine/water/boundary-energy-csr-source.mjs';
import {
  assembleWeightedBoundaryEnergyCsr,
  WEIGHTED_BOUNDARY_ENERGY_BINDINGS,
  WEIGHTED_BOUNDARY_ENERGY_CSR_ANCHORS,
  WEIGHTED_BOUNDARY_ENERGY_CSR_REPLACEMENT_COUNT,
  weightedBoundaryEnergyEntryBindings,
} from '../engine/water/boundary-energy-weighted-source.mjs';

const original = readFileSync(new URL('../shaders/compute/liquid-surface-energy-boundary.wgsl', import.meta.url), 'utf8')
  .replaceAll('\r\n', '\n');
const csr = assembleBoundaryEnergyCsr(original);

function functionBody(source, name) {
  const start = source.indexOf(`fn ${name}(`);
  assert.ok(start >= 0, name);
  const brace = source.indexOf('{', start);
  let depth = 0, end = brace;
  for (; end < source.length; end++) {
    if (source[end] === '{') depth += 1;
    else if (source[end] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(brace, end + 1);
    }
  }
  throw new Error(`unterminated ${name}`);
}

function independentBindings(source, entry) {
  const code = source.split('\n').map((line) => {
    const at = line.indexOf('//');
    return at < 0 ? line : line.slice(0, at);
  }).join('\n');
  const functions = new Map();
  let from = 0;
  while (true) {
    const at = code.indexOf('\nfn ', from);
    const start = at < 0 && code.startsWith('fn ') ? 0 : at < 0 ? -1 : at + 1;
    if (start < 0) break;
    const nameStart = start + 3;
    const paren = code.indexOf('(', nameStart);
    const name = code.slice(nameStart, paren).trim();
    functions.set(name, functionBody(code, name));
    from = start + 3;
  }
  const seen = new Set();
  const stack = [entry];
  while (stack.length) {
    const name = stack.pop();
    if (seen.has(name) || !functions.has(name)) continue;
    seen.add(name);
    const body = functions.get(name);
    for (const other of functions.keys()) {
      if (other !== name && new RegExp(`\\b${other}\\s*\\(`).test(body)) stack.push(other);
    }
  }
  const used = [];
  const re = /@group\(0\) @binding\((\d+)\) var<([^>]+)> (\w+)/g;
  let match;
  while ((match = re.exec(code))) {
    const ident = new RegExp(`\\b${match[3]}\\b`);
    for (const name of seen) {
      if (ident.test(functions.get(name))) {
        used.push(Number(match[1]));
        break;
      }
    }
  }
  return used.sort((a, b) => a - b);
}

test('weighted anchors match indexed CSR exactly once and are absent from replacements', () => {
  assert.equal(WEIGHTED_BOUNDARY_ENERGY_CSR_ANCHORS.length, 9);
  assert.equal(WEIGHTED_BOUNDARY_ENERGY_CSR_REPLACEMENT_COUNT, 9);
  assert.ok(Object.isFrozen(WEIGHTED_BOUNDARY_ENERGY_CSR_ANCHORS));
  assert.ok(Object.isFrozen(WEIGHTED_BOUNDARY_ENERGY_BINDINGS));
  for (const anchor of WEIGHTED_BOUNDARY_ENERGY_CSR_ANCHORS) {
    assert.ok(Object.isFrozen(anchor));
    assert.equal(anchor.count, 1);
    assert.equal(csr.split(anchor.needle).length - 1, 1);
    assert.equal(csr.split(anchor.next).length - 1, 0);
  }
});

test('weighted assembly keeps shared kernels, 64B ABI, CSR guards and opaque w', () => {
  const wgsl = assembleWeightedBoundaryEnergyCsr(original);
  for (const name of ['shape', 'shapeDerivative', 'pairWeight', 'combinedCount',
    'finite', 'finite3', 'finite4', 'validParticle', 'fail', 'publishSurfaceTension']) {
    assert.equal(functionBody(wgsl, name), functionBody(csr, name));
  }
  assert.equal(wgsl.split('fn shape(').length, 2);
  assert.equal(wgsl.split('fn shapeDerivative(').length, 2);
  assert.equal(wgsl.split('fn pairWeight(').length, 2);
  assert.match(wgsl, /let forcePrefactor = 2\.0 \* params\.physical\.x \/ 81\.0;/);
  assert.match(wgsl, /control\(countF,countB,maxEdges,0\)/);
  assert.match(wgsl, /physical\(spacing,epsilon,0,0\)/);
  assert.match(wgsl, /struct Params \{ control: vec4u, physical: vec4f, gamma: vec4f, reserved: vec4u \}/);
  assert.doesNotMatch(wgsl, /512u|maxVisits|count \* count|for \(var j = 0u; j < n; j\+\+\)/);
  assert.match(wgsl, /@group\(0\) @binding\(9\) var<storage, read> volumes: array<f32>;/);
  assert.equal(wgsl.split('@group(0) @binding(9)').length - 1, 1);
  assert.doesNotMatch(wgsl, /arrayLength\(&densities\)|arrayLength\(&candidate\)/);
  assert.match(wgsl, /arrayLength\(&volumes\) < n \|\| arrayLength\(&volumes\) > 65536u/);
  assert.match(wgsl, /volumePrefactor \* ratioJ \* shape\(q\)/);
  assert.match(wgsl, /forcePrefactor \* pairRatio/);
  assert.match(wgsl, /weightedPrefactor \* wPair \* derivative/);
  assert.match(wgsl, /let scale = max\(c, epsilon\)/);
  assert.doesNotMatch(wgsl, /let term = v0 \* w0 \* shape\(q\);/);
  assert.match(wgsl, /if \(!sawSelf\) \{ fail\(\); return; \}/);
  assert.match(wgsl, /atomicLoad\(&status\[2\]\) == offsets\[count\]/);
  assert.match(wgsl, /published\[i\] = frozen\[i\]/);
  assert.match(wgsl, /Success writes only the active prefix/);
  assert.doesNotMatch(functionBody(wgsl, 'densitySurfaceTension'), /positions\[i\]\.w|pi\.w/);
  assert.doesNotMatch(functionBody(wgsl, 'forceSurfaceTension'), /positions\[i\]\.w|pi\.w/);
  assert.equal(wgsl.split(csr).length - 1, 0);
});

test('per-entry binding reachability matches frozen layouts with storage counts <= 8', () => {
  const wgsl = assembleWeightedBoundaryEnergyCsr(original);
  const expected = {
    clearSurfaceTension: [0, 1, 4, 5, 6, 7, 8, 9],
    densitySurfaceTension: [0, 1, 2, 4, 7, 8, 9],
    forceSurfaceTension: [0, 1, 2, 3, 4, 7, 8, 9],
    publishSurfaceTension: [0, 3, 4, 5, 6, 7, 8],
  };
  for (const [entry, list] of Object.entries(expected)) {
    assert.deepEqual([...WEIGHTED_BOUNDARY_ENERGY_BINDINGS[entry]], list);
    assert.ok(Object.isFrozen(WEIGHTED_BOUNDARY_ENERGY_BINDINGS[entry]));
    const reached = independentBindings(wgsl, entry);
    assert.deepEqual(reached, list);
    assert.deepEqual([...weightedBoundaryEnergyEntryBindings(wgsl, entry)], list);
    const storage = reached.filter((binding) => binding !== 0);
    assert.ok(storage.length <= 8, entry);
    assert.equal(new Set(storage).size, storage.length);
  }
  assert.doesNotMatch(functionBody(wgsl, 'clearSurfaceTension'), /\bdensities\b|\bcandidate\b/);
  assert.doesNotMatch(functionBody(wgsl, 'publishSurfaceTension'), /\bvolumes\b/);
  assert.match(functionBody(wgsl, 'densitySurfaceTension'), /\bvolumes\b/);
  assert.match(functionBody(wgsl, 'forceSurfaceTension'), /\bvolumes\b/);
});

test('changed or duplicated weighted anchors fail closed after CSR assembly', () => {
  for (const value of [undefined, '', 42, {}, null]) {
    assert.throws(() => assembleWeightedBoundaryEnergyCsr(value), /missing source/);
  }
  assert.throws(() => assembleWeightedBoundaryEnergyCsr(csr), /already indexed/);
  assert.throws(() => assembleWeightedBoundaryEnergyCsr(assembleWeightedBoundaryEnergyCsr(original)),
    /already indexed/);
  assert.throws(() => assembleWeightedBoundaryEnergyCsr(original.replace(
    '      let scale = forcePrefactor * wPair * derivative;',
    '      let scale = forcePrefactor * wPair * derivative * 1.0;')),
    /changed source anchor count 1/);
  assert.throws(() => assembleWeightedBoundaryEnergyCsr(original.replace(
    '      let scale = forcePrefactor * wPair * derivative;',
    '      let scale = forcePrefactor * wPair * derivative;\n      let scale = forcePrefactor * wPair * derivative;')),
    /changed source anchor count 1/);
  assert.throws(() => assembleWeightedBoundaryEnergyCsr(original.replace(
    '      let term = v0 * w0 * shape(q);', '')),
    /changed source anchor count 1/);
  assert.throws(() => assembleWeightedBoundaryEnergyCsr(original.replace(
    '  let forcePrefactor = 2.0 * params.physical.x / 81.0;\n  var force = vec3f(0.0);',
    '  let forcePrefactor = 2.0 * params.physical.x / 81.0;\n  var force = vec3f(1.0);')),
    /changed source anchor count 1/);
  const wgsl = assembleWeightedBoundaryEnergyCsr(original);
  assert.equal(csr.split('fn shape(').length, wgsl.split('fn shape(').length);
  assert.equal(csr.split('fn pairWeight(').length, wgsl.split('fn pairWeight(').length);
});
