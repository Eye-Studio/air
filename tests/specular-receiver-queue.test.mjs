import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { decodeSpecularCapture } from '../rhi/specular-capture-file.mjs';
import { createSpecularReceiverQueue } from '../rhi/specular-receiver-queue.mjs';

const capturePath = process.env.AIR_SPECULAR_CAPTURE_SMOKE
  || 'C:/Users/f-sai/Downloads/ground-specular-frame-217.airspc';
const capture = existsSync(capturePath) ? decodeSpecularCapture(readFileSync(capturePath)) : null;
const source = capture?.manifest.stages.find(stage => stage.id === 'specularExpand').code;
const captured = { skip: capture ? false : `Original frame217 capture unavailable: ${capturePath}` };
const ENTRY = '@compute @workgroup_size(8, 8)\nfn specularMain(@builtin(global_invocation_id) gid: vec3u) {';
const HELPER = 'fn airReceiverOriginalMain(gid: vec3u) {';
const capacity = 65536;

function entryBody(code, name) {
  const start = code.indexOf(`fn ${name}(`);
  assert.ok(start >= 0);
  const open = code.indexOf('{', start);
  let depth = 1, end = open + 1;
  while (depth && end < code.length) {
    if (code[end] === '{') depth++;
    if (code[end] === '}') depth--;
    end++;
  }
  assert.equal(depth, 0);
  return code.slice(open + 1, end - 1);
}

test('capacity is validated and noncaptured/default source is rejected', () => {
  for (const value of [undefined, 0, -1, 1.5, NaN, Infinity, 2 ** 32, '64']) {
    assert.throws(() => createSpecularReceiverQueue('', { capacity: value }), RangeError);
  }
  assert.throws(() => createSpecularReceiverQueue(null, { capacity }), TypeError);
  assert.throws(() => createSpecularReceiverQueue('', { capacity }), /source drift/);
});

test('actual capture SHA, ABI and exact original byte recovery', captured, () => {
  assert.equal(capture.frame.serial, 217);
  assert.equal(capture.transport.plan.capacity, capacity);
  assert.equal(source.length, 109764);
  assert.equal(createHash('sha256').update(source).digest('hex'),
    '3034546d99c6162cc706614db77acdac041b7fbc26f6a3141a7079cd09e00859');
  const { code, ...abi } = createSpecularReceiverQueue(source, { capacity });
  assert.deepEqual(abi, { capacity, queueBytes: 524288, metadataBytes: 16, indirectBytes: 12,
    resetEntryPoint: 'airReceiverReset', scanEntryPoint: 'airReceiverScan',
    finalizeEntryPoint: 'airReceiverFinalize' });
  const start = code.indexOf(source.slice(0, 100));
  const end = code.indexOf('\n@compute @workgroup_size(1)\nfn airReceiverReset');
  assert.ok(start > 0 && end > start);
  assert.equal(code.slice(start, end).replace(HELPER, ENTRY), source);
  assert.equal(code.match(/@compute\b/g).length, 4);
  assert.equal(code.match(/\bfn specularMain\b/g).length, 1);
  assert.match(code, /@binding\(0\).*airReceiverMeta: array<atomic<u32>, 4>/);
  assert.match(code, /@binding\(1\).*airReceiverQueue: array<vec2u>/);
  assert.match(code, /@binding\(2\).*airReceiverArgs: array<u32, 3>/);
});

test('drift, duplicate transforms, group3 and foreign stages fail closed', captured, () => {
  for (const changed of [source + '\n', source.replace('isSpecular < 0.5', 'isSpecular < 0.4'),
    source.replace('@workgroup_size(8, 8)', '@workgroup_size(64, 1)'),
    source.replace('gid.xy + glassTile.origin', 'gid.xy')]) {
    assert.throws(() => createSpecularReceiverQueue(changed, { capacity }), /drift/);
  }
  for (const stage of capture.manifest.stages.filter(stage => stage.id !== 'specularExpand')) {
    assert.throws(() => createSpecularReceiverQueue(stage.code, { capacity }), /drift/);
  }
  assert.throws(() => createSpecularReceiverQueue('@group ( 3 ) ' + source, { capacity }), /group3/);
  assert.throws(() => createSpecularReceiverQueue(
    createSpecularReceiverQueue(source, { capacity }).code, { capacity }), /transform/);
});

test('entry resource closure, reset, uniform barriers, exact predicate and mapping', captured, () => {
  const { code } = createSpecularReceiverQueue(source, { capacity });
  const wrapper = entryBody(code, 'specularMain');
  assert.match(code, /@compute @workgroup_size\(64, 1\)\nfn specularMain/);
  assert.doesNotMatch(wrapper, /airReceiverArgs|\bu\.|uCam|gbufHit0/);
  assert.match(wrapper, /airReceiverQueue\[index\]/);
  assert.match(wrapper, /index % glassTile.extent.x, index \/ glassTile.extent.x/);
  assert.match(wrapper, /airReceiverOriginalMain\(vec3u\(original, 0u\)\)/);
  const scan = entryBody(code, 'airReceiverScan');
  assert.doesNotMatch(scan, /\breturn\b|uCam|\bu\.|airReceiverOriginalMain/);
  assert.match(scan, /eligible = !\(specularStageRecords\[recordIndex\].isSpecular < 0.5\s*\|\| specularStageRecords\[recordIndex\].base.applyReflection < 0.5\)/);
  for (const guard of ['gid.x < glassTile.extent.x', 'gid.y < glassTile.extent.y',
    'u32(pixel.x) < dims.x', 'u32(pixel.y) < dims.y',
    'recordIndex < arrayLength(&specularStageRecords)']) assert.ok(scan.includes(guard));
  assert.equal(scan.match(/atomicAdd\(/g).length, 1);
  assert.match(scan, /if \(lane == 0u\)/);
  assert.match(scan, /offset < 64u; offset \*= 2u/);
  assert.equal(scan.match(/workgroupBarrier\(\)/g).length, 4);
  assert.match(scan, /if \(index < 65536u\) \{ airReceiverQueue\[index\] = gid.xy; \}/);
  const reset = entryBody(code, 'airReceiverReset');
  for (const index of [0, 1]) assert.ok(reset.includes(`atomicStore(&airReceiverMeta[${index}], 0u)`));
  for (const index of [0, 1, 2]) assert.ok(reset.includes(`airReceiverArgs[${index}] = 0u`));
  const finalize = entryBody(code, 'airReceiverFinalize');
  assert.match(finalize, /count = glassTile.extent.x \* glassTile.extent.y/);
  assert.match(finalize, /count \/ 64u \+ select\(0u, 1u, count % 64u != 0u\)/);
  assert.match(finalize, /airReceiverArgs\[1\] = 1u;\s*airReceiverArgs\[2\] = 1u;/);
  for (const name of ['airReceiverReset', 'airReceiverScan', 'airReceiverFinalize']) {
    const body = entryBody(code, name);
    assert.doesNotMatch(body, /\bu\.|uCam|traceScene|airReceiverOriginalMain|scene[A-Z]/);
  }
});

test('transitive helper closure requires only scene uniform at group0 binding0', captured, () => {
  const { code } = createSpecularReceiverQueue(source, { capacity });
  const functions = new Set([...code.matchAll(/\bfn\s+(\w+)\s*\(/g)].map(match => match[1]));
  const globals = [...code.matchAll(/@group\((\d+)\)\s*@binding\((\d+)\)\s*var(?:<([^>]+)>)?\s+(\w+)\s*:/g)]
    .map(([, group, binding, access, name]) => ({ group: Number(group), binding: Number(binding), access, name }));
  function closure(entry) {
    const visited = new Set(), bodies = [];
    function visit(name) {
      if (visited.has(name)) return;
      visited.add(name);
      const body = entryBody(code, name).replace(/\/\/[^\n]*/g, '');
      bodies.push(body);
      for (const [, callee] of body.matchAll(/\b(\w+)\s*\(/g)) {
        if (functions.has(callee)) visit(callee);
      }
    }
    visit(entry);
    const text = bodies.join('\n');
    return { visited, resources: globals.filter(global => new RegExp(`\\b${global.name}\\b`).test(text)) };
  }
  const scan = closure('airReceiverScan');
  for (const name of ['glassTilePixel', 'proPixelCoord', 'uResolution', 'uEyeOffsetX']) {
    assert.ok(scan.visited.has(name), `Missing transitive dependency: ${name}`);
  }
  assert.deepEqual(scan.resources.filter(resource => resource.group === 0),
    [{ group: 0, binding: 0, access: 'uniform', name: 'u' }]);
  const allowed = new Set(['0:0', '1:0', '2:0', '2:1', '3:0', '3:1', '3:2']);
  for (const entry of ['airReceiverReset', 'airReceiverScan', 'airReceiverFinalize']) {
    for (const resource of closure(entry).resources) {
      assert.ok(allowed.has(`${resource.group}:${resource.binding}`),
        `${entry} unexpectedly uses ${resource.name} at ${resource.group}:${resource.binding}`);
      if (resource.group === 0) assert.equal(resource.access, 'uniform');
    }
  }
  assert.deepEqual(scan.resources.map(resource => `${resource.group}:${resource.binding}`).sort(),
    ['0:0', '1:0', '2:0', '2:1', '3:0', '3:1']);
});

// CPU model of the emitted workgroup prefix/reservation, independent of the
// dense reference enumeration. Workgroup reservations deliberately run reversed.
function queueModel({ width, height, x = 0, y = 0, dims = [width, height],
  recordCount = width * height, limit = width * height, active }) {
  let count = 0, overflow = false;
  const queue = [], groups = [];
  for (let gy = 0; gy < Math.ceil(height / 8); gy++) {
    for (let gx = 0; gx < Math.ceil(width / 8); gx++) groups.push([gx, gy]);
  }
  for (const [gx, gy] of groups.reverse()) {
    const coords = Array.from({ length: 64 }, (_, lane) => [gx * 8 + lane % 8, gy * 8 + Math.floor(lane / 8)]);
    const flags = coords.map(([tx, ty]) => tx < width && ty < height && x + tx < dims[0]
      && y + ty < dims[1] && ty * width + tx < recordCount && active(tx, ty));
    let prefix = flags.map(Number);
    for (let offset = 1; offset < 64; offset *= 2) {
      const before = prefix;
      prefix = before.map((value, lane) => value + (lane >= offset ? before[lane - offset] : 0));
    }
    const base = count;
    count += prefix[63];
    overflow ||= count > limit;
    flags.forEach((eligible, lane) => {
      const index = base + prefix[lane] - 1;
      if (eligible && index < limit) queue[index] = coords[lane];
    });
  }
  const invocationCount = overflow ? width * height : count;
  const mapped = [];
  for (let index = 0; index < Math.ceil(invocationCount / 64) * 64; index++) {
    if (index >= invocationCount) continue;
    mapped.push(overflow ? [index % width, Math.floor(index / width)] : queue[index]);
  }
  return { count, overflow, queue, mapped, args: [Math.ceil(invocationCount / 64), 1, 1] };
}

function denseReference(options) {
  const { width, height, x = 0, y = 0, dims = [width, height], recordCount = width * height, active } = options;
  const expected = [];
  for (let ty = 0; ty < height; ty++) for (let tx = 0; tx < width; tx++) {
    if (x + tx < dims[0] && y + ty < dims[1] && ty * width + tx < recordCount && active(tx, ty)) expected.push([tx, ty]);
  }
  return expected;
}
const sorted = coords => coords.map(([x, y]) => `${x},${y}`).sort();

test('CPU compact-list bijection: partial tiles, clipped target, short scratch, inactive and active', () => {
  for (const [width, height] of [[1, 1], [7, 9], [20, 47], [256, 256]]) {
    for (const active of [() => false, () => true, (x, y) => (x * 3 + y) % 7 === 0]) {
      for (const clipped of [false, true]) {
        const options = { width, height, x: 11, y: 13, dims: [11 + width - Number(clipped), 13 + height],
          recordCount: width * height - Number(clipped), active };
        const result = queueModel(options), expected = denseReference(options);
        assert.equal(result.overflow, false);
        assert.equal(result.count, expected.length);
        assert.equal(new Set(sorted(result.mapped)).size, expected.length);
        assert.deepEqual(sorted(result.mapped), sorted(expected));
        assert.deepEqual(result.args, [Math.ceil(expected.length / 64), 1, 1]);
      }
    }
  }
});

test('CPU overflow is dense fail-open, ignores truncated list, and next reset removes stale state', () => {
  for (const limit of [1, 63, 64, 65]) {
    const options = { width: 20, height: 47, limit, active: (x, y) => (x + y) % 3 !== 0 };
    const result = queueModel(options);
    assert.equal(result.overflow, true);
    assert.equal(result.queue.length, limit);
    assert.deepEqual(result.args, [Math.ceil(940 / 64), 1, 1]);
    assert.deepEqual(sorted(result.mapped), sorted(denseReference({ ...options, active: () => true })));
    const inactive = queueModel({ ...options, active: () => false });
    assert.deepEqual(inactive, { count: 0, overflow: false, queue: [], mapped: [], args: [0, 1, 1] });
  }
  const exact = queueModel({ width: 8, height: 8, limit: 64, active: () => true });
  assert.equal(exact.overflow, false);
  assert.equal(exact.mapped.length, 64);
});

test('actual twelve capture tiles cover every original global pixel exactly once', captured, () => {
  const plan = capture.transport.plan;
  const counts = new Uint8Array(plan.width * plan.height);
  for (const tile of plan.tiles) {
    assert.ok(tile.width * tile.height <= plan.capacity);
    const result = queueModel({ width: tile.width, height: tile.height, x: tile.x, y: tile.y,
      dims: [plan.width, plan.height], limit: plan.capacity, active: () => true });
    for (const [x, y] of result.mapped) counts[(tile.y + y) * plan.width + tile.x + x]++;
  }
  assert.ok(counts.every(value => value === 1));
});
