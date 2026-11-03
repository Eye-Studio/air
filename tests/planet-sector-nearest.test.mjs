import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createPlanetSectorNearestWGSL } from '../shaders/webgpu/planet-sector-nearest.mjs';
import { createPlanetSectorCoverWGSL } from '../shaders/webgpu/planet-sector-cover.mjs';

const source = createPlanetSectorNearestWGSL();
const leaf = (low, high, root = -1, extra = {}) => ({ low, high, root, ...extra });
function tree(children) {
  const nodes = [];
  function visit(node) {
    const at = nodes.length;
    nodes.push({ ...node });
    if (node.children) node.children.forEach(visit);
    nodes[at].escape = nodes.length;
  }
  visit({ low: 0, high: 100, children });
  return nodes;
}

// Independent CPU control-flow oracle. Bounds are x-axis slabs of overlapping
// 3D AABBs (other axes contain the ray); curved is the exact leaf-plane interval.
// Not an f32, source-height, canonical-root or GPU numeric certificate.
function nearestModel(nodes, { minT = 0, maxT = 100, stackLimit = 128, budget = 2048,
  originalRoot = 77, headerValid = true, outgoingOnly = false,
  bodyRo = [1, 0, 0], rd = [1, 0, 0] } = {}) {
  const calls = [], order = [];
  let visited = 0, best = maxT, hit = false;
  const fallback = () => {
    calls.push([minT, maxT]);
    return { t: originalRoot, fallback: 1, calls, order, visited };
  };
  if (outgoingOnly && bodyRo.reduce((sum, v, i) => sum + v * rd[i], 0) < 0) return fallback();
  if (!headerValid) return fallback();
  const valid = (i, n) => n && Number.isInteger(n.escape) && n.escape > i
    && n.escape <= nodes.length && (!n.children ? n.escape === i + 1 : true);
  const bounds = n => {
    if (!Number.isFinite(n.low) || !Number.isFinite(n.high) || n.low > n.high) return null;
    return [Math.max(minT, n.low), Math.min(best, n.high)];
  };
  const stack = [{ node: 0, enter: minT }];
  while (stack.length) {
    const entry = stack.pop();
    if (entry.enter > best) continue;
    if (visited >= budget || !valid(entry.node, nodes[entry.node])) return fallback();
    visited++;
    const node = nodes[entry.node], range = bounds(node);
    if (!range) return fallback();
    if (range[0] > range[1]) continue;
    if (!node.children) {
      order.push(entry.node);
      if (node.unknown) return fallback();
      const interval = node.curved ?? range;
      const end = Math.min(interval[1], best);
      if (interval[0] > end) continue;
      calls.push([interval[0], end]);
      if (!Number.isFinite(node.root) || (node.root >= 0 && (node.root < interval[0] || node.root > end))) return fallback();
      if (node.root >= 0) { hit = true; best = Math.min(best, node.root); }
      continue;
    }
    const children = [], capacity = entry.node === 0 ? 6 : 4;
    let cursor = entry.node + 1, count = 0;
    while (cursor !== node.escape) {
      if (cursor >= node.escape || count >= capacity || !valid(cursor, nodes[cursor])) return fallback();
      const child = nodes[cursor];
      if (child.escape > node.escape) return fallback();
      const interval = bounds(child);
      if (!interval) return fallback();
      if (interval[0] <= interval[1]) {
        let slot = children.length;
        children.push(null);
        while (slot > 0 && children[slot - 1].enter > interval[0]) {
          children[slot] = children[slot - 1]; slot--;
        }
        children[slot] = { node: cursor, enter: interval[0] };
      }
      count++; cursor = child.escape;
    }
    if (count !== capacity || stack.length + children.length > stackLimit) return fallback();
    for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]);
  }
  return { t: hit ? best : -1, fallback: 0, calls, order, visited };
}
const misses = () => Array.from({ length: 4 }, () => leaf(110, 120));

test('default WGSL remains byte-identical to rejected whole-all traversal', () => {
  assert.equal(createPlanetSectorNearestWGSL({ outgoingOnly: false }), source);
  assert.equal(createPlanetSectorNearestWGSL({}), source);
  assert.equal(createHash('sha256').update(source).digest('hex'),
    '6ac2816c63887641df749d075b7ab3f0abe03da5868d51972c904a7a4c7aeffb');
});

test('outgoing-only inserts exactly the analytic guard after finite checks, before bank loads', () => {
  const guard = `  if (dot(bodyRo, rd) < 0.0) {
    return planetSectorNearestFallback(ro, rd, minT, maxT, visited, queries);
  }
`;
  const outgoing = createPlanetSectorNearestWGSL({ outgoingOnly: true });
  assert.equal(outgoing.replace(guard, ''), source);
  const main = outgoing.slice(outgoing.indexOf('fn intersectGlobalReliefNearestSector('));
  assert.ok(main.indexOf('!cubeSectorFinite3(bodyRo)') < main.indexOf(guard));
  assert.ok(main.indexOf(guard) < main.indexOf('let header = cubeCoverData[base]'));
  assert.equal((main.match(/dot\(bodyRo, rd\) < 0\.0/g) ?? []).length, 1);
});

test('analytic CPU admission bypasses incoming only; tangent and outgoing retain traversal', () => {
  const nodes = tree([leaf(1, 90, 20), leaf(110, 120), ...misses()]);
  const incoming = nearestModel(nodes, { outgoingOnly: true, rd: [-1, 0, 0], minT: 3, maxT: 97 });
  assert.equal(incoming.t, 77); assert.equal(incoming.fallback, 1);
  assert.equal(incoming.visited, 0); assert.deepEqual(incoming.calls, [[3, 97]]);
  for (const rd of [[0, 1, 0], [1, 0, 0]]) {
    const result = nearestModel(nodes, { outgoingOnly: true, rd });
    assert.equal(result.t, 20); assert.equal(result.fallback, 0);
    assert.ok(result.visited > 0);
  }
  assert.equal(nearestModel(nodes, { rd: [-1, 0, 0] }).fallback, 0);
});

test('nonboolean admission and unsupported options reject instead of changing policy', () => {
  for (const outgoingOnly of [null, 0, 1, 'true', {}, []]) {
    assert.throws(() => createPlanetSectorNearestWGSL({ outgoingOnly }), /boolean outgoingOnly/);
  }
  assert.throws(() => createPlanetSectorNearestWGSL({ threshold: 0 }), /boolean outgoingOnly/);
});

test('overlapping AABBs: first leaf root is not necessarily the closest root', () => {
  const result = nearestModel(tree([leaf(1, 90, 80), leaf(2, 30, 20), ...misses()]));
  assert.equal(result.t, 20);
  assert.equal(result.fallback, 0);
  assert.deepEqual(result.calls, [[1, 90], [2, 30]]);
  assert.deepEqual(result.order, [1, 2]);
});

test('local sibling insertion order is near first; best prunes only later entries', () => {
  const result = nearestModel(tree([leaf(40, 90, 60), leaf(10, 30, 20),
    leaf(30, 50, 40), leaf(2, 5), leaf(1, 4), leaf(80, 95, 90)]));
  assert.equal(result.t, 20);
  assert.deepEqual(result.order, [5, 4, 2]);
  assert.deepEqual(result.calls, [[1, 4], [2, 5], [10, 30]]);
});

test('pre-order escape links skip subtrees, not just the next node', () => {
  const branch = { low: 1, high: 50, children: [leaf(40, 50, 45), leaf(2, 30, 20), leaf(60, 70), leaf(70, 80)] };
  const result = nearestModel(tree([branch, leaf(3, 10, 7), ...misses()]));
  assert.equal(result.t, 7);
  assert.deepEqual(result.order, [3, 6]);
  assert.deepEqual(result.calls, [[2, 30], [3, 10]]);
});

test('curved leaf interval and running best bound the unchanged root query', () => {
  const result = nearestModel(tree([leaf(1, 90, 40), leaf(2, 80, 20, { curved: [10, 70] }), ...misses()]));
  assert.equal(result.t, 20);
  assert.deepEqual(result.calls, [[1, 90], [10, 40]]);
  const miss = nearestModel(tree(Array.from({ length: 6 }, () => leaf(1, 10))));
  assert.equal(miss.t, -1); assert.equal(miss.fallback, 0);
});

test('UNKNOWN or bad root after partial hit uses WHOLE original query, not partial best', () => {
  for (const extra of [{ unknown: true }, { root: NaN }, { root: 101 }]) {
    const result = nearestModel(tree([leaf(1, 90, 80), leaf(2, 90, -1, extra), ...misses()]), { originalRoot: 7 });
    assert.equal(result.t, 7); assert.equal(result.fallback, 1);
    assert.deepEqual(result.calls.at(-1), [0, 100]);
  }
});

test('malformed links, child counts, bounds or header cannot yield partial hit/miss', () => {
  const mutations = [n => { n[1].escape = 1; }, n => { n[1].escape = 999; },
    n => { n[0].escape--; }, n => { n[1].escape = 3; },
    n => { n[2].low = NaN; }, n => { n[2].low = 1000; }];
  for (const mutate of mutations) {
    const nodes = tree([leaf(1, 90, 80), leaf(2, 90), ...misses()]); mutate(nodes);
    const result = nearestModel(nodes);
    assert.equal(result.fallback, 1); assert.deepEqual(result.calls.at(-1), [0, 100]);
  }
  const result = nearestModel([], { headerValid: false, minT: 3, maxT: 97 });
  assert.deepEqual(result.calls, [[3, 97]]);
});

test('stack overflow and exhausted node budget discard partial results', () => {
  const nodes = tree(Array.from({ length: 6 }, (_, i) => leaf(i + 1, 90, i === 0 ? 80 : -1)));
  for (const limits of [{ stackLimit: 5 }, { budget: 2 }]) {
    const result = nearestModel(nodes, { ...limits, originalRoot: 7 });
    assert.equal(result.t, 7); assert.equal(result.fallback, 1);
    assert.deepEqual(result.calls.at(-1), [0, 100]);
  }
});

test('actual 128-entry stack limit falls back on a deep valid pre-order tree', () => {
  let branch = leaf(1, 90, 20);
  for (let depth = 0; depth < 43; depth++) {
    branch = { low: 1, high: 90, children: [branch, leaf(1, 90), leaf(1, 90), leaf(1, 90)] };
  }
  const nodes = tree([branch, ...Array.from({ length: 5 }, () => leaf(1, 90))]);
  assert.ok(nodes.length < 2048);
  const result = nearestModel(nodes, { originalRoot: 7 });
  assert.equal(result.t, 7); assert.equal(result.fallback, 1);
  assert.deepEqual(result.calls, [[0, 100]]);
});

test('actual generated source preserves helpers, wire, safe indices and bounded DFS contracts', () => {
  assert.ok(source.startsWith(createPlanetSectorCoverWGSL()));
  assert.match(source, /struct PlanetSectorNearestResult\s*\{\s*t: f32, status: u32, visitedNodes: u32, rootQueries: u32, fallback: u32/);
  assert.match(source, /array<PlanetSectorNearestEntry, 128>/);
  assert.match(source, /array<PlanetSectorNearestEntry, 6>/);
  assert.match(source, /select\(4u, 6u, entry.node == 0u\)/);
  assert.match(source, /children\[slot - 1u\].enter <= interval.enter/);
  assert.match(source, /stack\[size\] = children\[i - 1u\]/);
  assert.match(source, /entry.enter > best/);
  assert.match(source, /visited >= 2048u/);
  assert.match(source, /count > 128u - size/);
  assert.match(source, /childLink.y > link.y/);
  assert.match(source, /childCount != capacity/);
  assert.match(source, /offsets.z > available - base/);
  assert.match(source, /base \+ offsets.y \+ link.x \* 12u/);
  assert.match(source, /intersectCubeSphereSectorGpu\(sector, bodyRo, rd, minT, best\)/);
  assert.match(source, /intersectGlobalReliefDistance\(ro, rd, interval.enter, end\)/);
  assert.match(source, /let end = min\(interval.exit, best\)/);
  const implementation = source.slice(createPlanetSectorCoverWGSL().length);
  assert.equal([...implementation.matchAll(/intersectGlobalReliefDistance\(ro, rd, minT, maxT\)/g)].length, 1);
  assert.doesNotMatch(implementation, /cubeCoverNextCandidate\(|ranges\[|fn intersectGlobalReliefDistance|@group|@binding/);
});

const validatorPath = 'C:/Users/f-sai/.codex/worktrees/rocket-world-release/gl/native/target/debug/wgsl-validate.exe';
const validator = process.env.AIR_WGSL_VALIDATOR || (existsSync(validatorPath) ? validatorPath : null);
for (const outgoingOnly of [false, true]) test(`Naga validates combined WGSL outgoingOnly=${outgoingOnly} with stub root`, { skip: !validator }, () => {
  const code = `
@group(0) @binding(0) var<storage, read> cubeCoverData: array<vec4u>;
@group(0) @binding(1) var<storage, read_write> output: array<vec4u>;
fn intersectGlobalReliefDistance(ro: vec3f, rd: vec3f, minT: f32, maxT: f32) -> f32 {
  return select(-1.0, minT, dot(ro, rd) > maxT);
}
${createPlanetSectorNearestWGSL({ outgoingOnly })}
@compute @workgroup_size(1) fn main() {
  let r = intersectGlobalReliefNearestSector(0u, vec3f(1.0), vec3f(1.0, 0.0, 0.0), vec3f(2.0), 0.0, 100.0);
  output[0] = vec4u(bitcast<u32>(r.t), r.status, r.visitedNodes, r.rootQueries);
  output[1] = vec4u(r.fallback);
}`;
  const result = spawnSync(validator, [], { input: code, encoding: 'utf8', windowsHide: true, timeout: 30000 });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stdout + result.stderr);
});
