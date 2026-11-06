// QA shared spatial partition, not a renderer resource or a skipping certificate.
const owned = new WeakSet();
const vector = a => Array.isArray(a) && a.length === 3 && Array.from(a).every(v => Number.isFinite(v) && Math.fround(v) === v);
const validBox = b => b && vector(b.minimum) && vector(b.maximum) && b.minimum.every((v, i) => v <= b.maximum[i]);
const freeze = x => { if (x && typeof x === 'object') { Object.values(x).forEach(freeze); Object.freeze(x); } return x; };
const intersects = (a, b) => a.minimum.every((v, i) => v <= b.maximum[i] && a.maximum[i] >= b.minimum[i]);

export function buildReliefSpatialCover(box, evaluate, { maxNodes = 1023, maxDepth = 18, tolerance = .3 } = {}) {
  if (!validBox(box) || typeof evaluate !== 'function' || !Number.isInteger(maxNodes) || maxNodes < 1 || maxNodes > 65535
      || !Number.isInteger(maxDepth) || maxDepth < 0 || maxDepth > 30 || !Number.isFinite(tolerance) || tolerance < .05) {
    throw TypeError('Bounded spatial cover, evaluator and root tolerance required');
  }
  const nodes = [{ box: { minimum: [...box.minimum], maximum: [...box.maximum] }, depth: 0 }];
  // Breadth-first construction prevents one difficult corner consuming the budget.
  for (let id = 0; id < nodes.length; id++) {
    const node = nodes[id];
    freeze(node.box);
    const sample = evaluate(node.box);
    if (!sample || !(sample.field === null || Array.isArray(sample.field) && sample.field.length === 2
        && sample.field.every(Number.isFinite) && sample.field[0] <= sample.field[1])) throw TypeError('Explicit finite field interval or unresolved result required');
    node.field = sample.field ? [...sample.field] : null;
    node.reason = sample.reason ?? null;
    node.positiveInModel = node.field !== null && node.field[0] > tolerance;
    node.children = null;
    if (node.positiveInModel || node.depth === maxDepth || nodes.length + 2 > maxNodes) continue;
    const widths = node.box.maximum.map((v, i) => v - node.box.minimum[i]);
    const axis = widths.indexOf(Math.max(...widths));
    const split = Math.fround(node.box.minimum[axis] + widths[axis] / 2);
    if (!(split > node.box.minimum[axis] && split < node.box.maximum[axis])) continue;
    const left = { minimum: [...node.box.minimum], maximum: [...node.box.maximum] };
    const right = { minimum: [...node.box.minimum], maximum: [...node.box.maximum] };
    left.maximum[axis] = split; right.minimum[axis] = split;
    node.children = [nodes.length, nodes.length + 1];
    nodes.push({ box: left, depth: node.depth + 1 }, { box: right, depth: node.depth + 1 });
  }
  const cover = freeze({ nodes, tolerance, maxNodes, maxDepth, canRejectRay: false,
    fieldCertificate: false, portableWgslCertificate: false, performanceAccepted: false });
  owned.add(cover); return cover;
}

export function lookupReliefSpatialCover(cover, box) {
  if (!owned.has(cover) || !validBox(box)) throw TypeError('Owned cover and ordered F32 query box required');
  const root = cover.nodes[0].box;
  if (box.minimum.some((v, i) => v < root.minimum[i] || box.maximum[i] > root.maximum[i])) {
    return freeze({ field: null, positiveInModel: false, visited: 0, leaves: [], reason: 'Outside prepared spatial domain' });
  }
  const stack = [0], leaves = [];
  let visited = 0, lower = Infinity, upper = -Infinity, unresolved = false;
  while (stack.length) {
    const id = stack.pop(), node = cover.nodes[id]; visited++;
    if (!intersects(node.box, box)) continue;
    if (node.children) { stack.push(...node.children); continue; }
    leaves.push(id);
    if (!node.field) unresolved = true;
    else { lower = Math.min(lower, node.field[0]); upper = Math.max(upper, node.field[1]); }
  }
  if (!leaves.length) throw Error('Spatial partition failed to cover interior query');
  const field = unresolved ? null : [lower, upper];
  return freeze({ field, positiveInModel: field !== null && field[0] > cover.tolerance,
    visited, leaves, reason: unresolved ? 'Intersecting unresolved spatial leaf' : null });
}
