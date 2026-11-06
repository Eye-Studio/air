import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { hierarchyEmptyWGSL, hierarchyReliefSource, hierarchyReliefCapture, analyzeHierarchyCounts } from '../tools/relief-hierarchy-capture.mjs';
import { snapshotCapturedRelief } from '../tools/captured-height-hierarchies.mjs';
import { createHeightGridHierarchy } from '../tools/height-grid-hierarchy.mjs';
import { emptyDomainSource } from '../tools/relief-empty-domain.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const path = process.env.AIR_HIERARCHY_CAPTURE || 'C:/Users/f-sai/Downloads/ground-specular-frame-217.airspc';
const input = existsSync(path) ? readFileSync(path) : null;
const captureTest = (name, body) => test(name, { skip: !input && `Capture absent: ${path}` }, body);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const ids = ['specularExpand', 'specularLighting', 'specularSolarLighting'];
const edited = ['globalReliefPointLocalTrace', 'pointFusionLocalTrace', 'intersectGlobalReliefDistance'];
const contract = { tableOffset: 1000, levelCount: 3, descriptor: 32, width: 17, height: 13 };
function counterPixel(values) {
  const bytes = Buffer.alloc(8);
  values.forEach((value, i) => {
    const exponent = value ? Math.floor(Math.log2(value)) : 0;
    const word = value ? ((exponent + 15) << 10) | ((value / 2 ** exponent - 1) * 1024) : 0;
    bytes.writeUInt16LE(word, i * 2);
  });
  return bytes;
}

test('counter analyzer accepts exact iteration/admission boundaries and aggregates all channels', () => {
  const bytes = Buffer.concat([[0, 0, 0, 0], [0, 1, 0, 0], [1024, 1025, 1024, 1024], [4, 3, 2, 1]].map(counterPixel));
  const saved = Buffer.from(bytes), result = analyzeHierarchyCounts(bytes, 2, 2);
  assert.equal(result.kind, 'dry-expand-hierarchy-counts-v1');
  assert.equal(result.width, 2);
  assert.equal(result.height, 2);
  assert.deepEqual(result.channels, ['iterations', 'hierarchyAdmissions', 'skipAttempts', 'enlargedAcceptedSkips']);
  assert.deepEqual(result.totals, [1028, 1029, 1026, 1025]);
  assert.deepEqual(result.maxima, [1024, 1025, 1024, 1024]);
  assert.equal(result.activePixels, 3);
  assert.equal(result.sha256, sha(bytes));
  assert.deepEqual(bytes, saved);
  assert.deepEqual(analyzeHierarchyCounts(Buffer.alloc(8), 1, 1).totals, [0, 0, 0, 0]);
});

test('counter analyzer rejects count overflow and impossible attempt/admission/enlargement relations', () => {
  for (const values of [[1025, 1025, 0, 0], [1024, 1026, 0, 0], [4, 6, 0, 0],
    [4, 2, 3, 0], [4, 5, 5, 0], [4, 4, 3, 4], [0, 1, 1, 0], [0, 0, 0, 1]]) {
    assert.throws(() => analyzeHierarchyCounts(counterPixel(values), 1, 1), /Invalid hierarchy counter pixel 0/);
  }
  const bytes = Buffer.concat([counterPixel([4, 4, 3, 2]), counterPixel([4, 4, 3, 4])]);
  assert.throws(() => analyzeHierarchyCounts(bytes, 2, 1), /Invalid hierarchy counter pixel 1/);
});

test('counter analyzer rejects fractional, nonfinite, negative counts and malformed extents', () => {
  for (let channel = 0; channel < 4; channel++) {
    for (const word of [0x3800, 0x0001, 0x7c00, 0xfc00, 0x7e00, 0xbc00]) {
      const bytes = counterPixel([4, 4, 3, 2]);
      bytes.writeUInt16LE(word, channel * 2);
      assert.throws(() => analyzeHierarchyCounts(bytes, 1, 1), /Invalid hierarchy counter pixel 0/);
    }
  }
  for (const args of [[null, 1, 1], [new Uint8Array(8), 1, 1], [Buffer.alloc(7), 1, 1],
    [Buffer.alloc(9), 1, 1], [Buffer.alloc(8), 0, 1], [Buffer.alloc(8), 1, -1],
    [Buffer.alloc(8), 1.5, 1], [Buffer.alloc(8), 1, NaN], [Buffer.alloc(8), Infinity, 1],
    [Buffer.alloc(8), 4097, 4096], [Buffer.alloc(8), 2, 1]]) {
    assert.throws(() => analyzeHierarchyCounts(...args), /counter extent required/);
  }
});

function decode(bytes) {
  const size = bytes.readUInt32LE(8);
  assert.equal(bytes.subarray(0, 8).toString(), 'AIRSPC01');
  assert.equal(bytes.length, 16 + size + bytes.readUInt32LE(12));
  return { meta: JSON.parse(bytes.subarray(16, 16 + size)), payload: bytes.subarray(16 + size) };
}
let fixture;
async function captured() {
  if (!fixture) {
    const { builder } = await loadRayTransport('specular');
    const range = builder.functionRange, beforeSha = sha(input);
    const result = hierarchyReliefCapture(input, range);
    fixture = { range, beforeSha, result, original: decode(input), candidate: decode(result.bytes),
      snapshot: snapshotCapturedRelief(input).snapshot };
  }
  return fixture;
}

test('synthetic odd/even raw node bounds match every source rectangle, including partial blocks', () => {
  for (const [width, height] of [[16, 8], [17, 13], [3, 19]]) {
    const data = Float32Array.from({ length: width * height }, (_, i) => ((i * 53) % 127 - 63) / 11);
    const tree = createHeightGridHierarchy(data, { width, height, blockSize: 2 });
    const pack = tree.exportPacked();
    let end = 0;
    for (const level of pack.levels) {
      assert.equal(level.offset, end);
      for (let y = 0; y < level.height; y++) for (let x = 0; x < level.width; x++) {
        let lo = Infinity, hi = -Infinity;
        for (let sy = y * level.size; sy < Math.min(height, (y + 1) * level.size); sy++) {
          for (let sx = x * level.size; sx < Math.min(width, (x + 1) * level.size); sx++) {
            lo = Math.min(lo, data[sy * width + sx]);
            hi = Math.max(hi, data[sy * width + sx]);
          }
        }
        const at = level.offset + 2 * (y * level.width + x);
        assert.equal(pack.nodes[at], lo);
        assert.equal(pack.nodes[at + 1], hi);
      }
      end += level.width * level.height * 2;
    }
    assert.equal(end, pack.nodes.length);
    const again = tree.exportPacked();
    assert.notStrictEqual(again.nodes.buffer, pack.nodes.buffer);
    pack.nodes.fill(NaN);
    assert.deepEqual(tree.exportPacked().nodes, again.nodes);
  }
});

test('raw source extrema are not outward-rounded interpolation or world/WGSL proof', () => {
  const value = Math.fround(.1);
  const tree = createHeightGridHierarchy(new Float32Array(9).fill(value), { width: 3, height: 3 });
  const packed = tree.exportPacked(), support = tree.range({ x0: 0, x1: 2, y0: 0, y1: 2 });
  assert.deepEqual([...packed.nodes], [value, value]);
  const roundedSample = tree.sample(.0004, .0548);
  assert.ok(roundedSample > packed.nodes[1]);
  assert.ok(support.sampleF64Bounds[0] < value && support.sampleF64Bounds[1] > value);
  assert.ok(roundedSample <= support.sampleF64Bounds[1]);
  assert.equal(support.mappingCertificate, false);
  assert.equal(support.portableWgslCertificate, false);
});

test('shader contract rejects malformed dimensions and uses global fallback rate, not local slope', () => {
  for (const overrides of [{ tableOffset: 15 }, { tableOffset: 16_000_001 }, { levelCount: 0 },
    { levelCount: 17 }, { descriptor: 15 }, { width: 2 }, { width: 1026 },
    { height: 2 }, { height: 1026 }, { width: NaN }, { levelCount: 1.5 }]) {
    assert.throws(() => hierarchyEmptyWGSL({ ...contract, ...overrides }), /Hierarchy shader contract/);
  }
  const code = hierarchyEmptyWGSL(contract);
  assert.ok(code.includes('return vec3f(globalRelief[6], reach, -clearance);'));
  assert.ok(code.includes('let clearance = altitude - globalRelief[at + 1u] - 0.25;'));
  assert.ok(code.includes('any(lower < vec2f(frame.up.w))'));
  assert.ok(code.includes('any(upper > last - vec2f(frame.up.w))'));
  assert.ok(code.includes('if (any(edge <= vec2f(0.125)))'));
  assert.ok(code.includes('if (!(clearance > 0.0))'));
});

test('unpinned capture and shader source fail before parsing/function lookup', () => {
  const fail = () => assert.fail('Unpinned source must reject before function lookup');
  for (const bytes of [null, new Uint8Array(16), Buffer.alloc(16), Buffer.from('AIRSPC01')]) {
    assert.throws(() => hierarchyReliefCapture(bytes, fail), /Original217 hierarchy capture required/);
  }
  for (const source of [null, '', 'fn fake() {}']) {
    assert.throws(() => hierarchyReliefSource(source, fail, contract), /Audited empty-domain source required/);
  }
});

test('arithmetic metadata matches block-eight dyadic levels and changes only metadata plus necessary rejection', () => {
  for (const [width, height] of [[3, 3], [7, 9], [8, 8], [9, 7], [15, 16], [16, 8],
    [17, 13], [31, 32], [32, 33], [33, 65], [1025, 3], [3, 1025], [1024, 1025], [1025, 1025]]) {
    const packed = createHeightGridHierarchy(new Float32Array(width * height), { width, height }).exportPacked();
    assert.equal(packed.blockSize, 8);
    for (const [depth, level] of packed.levels.entries()) {
      const size = 8 << depth;
      assert.equal(level.size, size);
      assert.equal(level.width, Math.floor((width + size - 1) / size));
      assert.equal(level.height, Math.floor((height + size - 1) / size));
    }
    const c = { ...contract, width, height, levelCount: packed.levels.length };
    const ordinary = hierarchyEmptyWGSL(c);
    const arithmetic = hierarchyEmptyWGSL(c, { arithmeticMetadata: true });
    const expected = ordinary.replace(
      '  let altitude = globalReliefRadialAltitude(pos);\n  let radialSpeed = dot(rd, globalReliefDirection(pos));',
      '  let radialSpeed = dot(rd, globalReliefDirection(pos));\n'
        + '  if (!(radialSpeed > 1.0e-4 * rdLen)) { return invalid; }\n'
        + '  let altitude = globalReliefRadialAltitude(pos);').replace(
      '    let grid = vec2u(u32(globalRelief[info]), u32(globalRelief[info + 1u]));\n'
        + '    let size = globalRelief[info + 2u];',
      '    let sizeU = 8u << u32(depth);\n'
        + `    let grid = (vec2u(${width}u, ${height}u) + vec2u(sizeU - 1u)) / vec2u(sizeU);\n`
        + '    let size = f32(sizeU);');
    assert.equal(arithmetic, expected, 'no predicate, threshold, node offset, or fallback changes');
    assert.equal(hierarchyEmptyWGSL(c, { arithmeticMetadata: false }), ordinary);
    assert.ok(arithmetic.indexOf('if (!(radialSpeed >') < arithmetic.indexOf('for (var depth'));
  }
  for (const arithmeticMetadata of [null, 0, 1, NaN, 'true', [], {}]) {
    assert.throws(() => hierarchyEmptyWGSL(contract, { arithmeticMetadata }), /Boolean arithmetic metadata/);
  }
});

captureTest('arithmetic option preserves capture resources, root and every function except hierarchy helper', async t => {
  const { result, candidate, range, beforeSha, snapshot } = await captured();
  assert.equal(snapshot.sources.actor.hierarchy.exportPacked().blockSize, 8);
  const explicitDefault = hierarchyReliefCapture(input, range, { arithmeticMetadata: false });
  assert.deepEqual(explicitDefault.bytes, result.bytes, 'omitted option is byte-identical to explicit false');
  const arithmetic = hierarchyReliefCapture(input, range, { arithmeticMetadata: true });
  const next = decode(arithmetic.bytes);
  assert.deepEqual(next.payload, candidate.payload, 'including full allocation, packed table, nodes and all other parts');
  assert.deepEqual(arithmetic.contract, result.contract);
  assert.equal(arithmetic.indexBytes, result.indexBytes);
  assert.equal(arithmetic.sourceSha256, result.sourceSha256);
  for (let i = 0; i < candidate.meta.manifest.stages.length; i++) {
    const stage = candidate.meta.manifest.stages[i], changed = next.meta.manifest.stages[i];
    if (!ids.includes(stage.id)) {
      assert.deepEqual(changed, stage);
      continue;
    }
    for (const match of stage.code.matchAll(/\bfn\s+(\w+)\s*\(/g)) {
      if (match[1] !== 'hierarchyEmptyTrace') {
        assert.equal(range(changed.code, match[1]).text, range(stage.code, match[1]).text,
          `${stage.id}:${match[1]}`);
      }
    }
    const oldHelper = range(stage.code, 'hierarchyEmptyTrace');
    const newHelper = range(changed.code, 'hierarchyEmptyTrace');
    assert.equal(newHelper.text, range(hierarchyEmptyWGSL(result.contract, { arithmeticMetadata: true }),
      'hierarchyEmptyTrace').text);
    assert.equal(changed.code.slice(0, newHelper.start) + oldHelper.text + changed.code.slice(newHelper.end), stage.code);
    changed.code = stage.code;
  }
  assert.deepEqual(next.meta, candidate.meta, 'all non-helper source and metadata remain unchanged');
  assert.equal(sha(input), beforeSha);
  assert.equal(sha(result.bytes), '067d951752686ca9f3bb5e2cb191b63a06ada51e2d0cc7b648cc4049734202be');
  assert.equal(sha(arithmetic.bytes), 'b475db7c96c6ada2f839aade3eb6ab479764578b85747348e6888bca8e71714e');
  t.diagnostic(`default SHA256 ${sha(result.bytes)}; arithmetic SHA256 ${sha(arithmetic.bytes)}`);
});

captureTest('capture option rejects nonboolean arithmeticMetadata without mutating original bytes', async () => {
  const { range, beforeSha } = await captured();
  for (const arithmeticMetadata of [null, 0, 1, NaN, 'true', [], {}]) {
    assert.throws(() => hierarchyReliefCapture(input, range, { arithmeticMetadata }), /Boolean arithmetic metadata/);
    assert.equal(sha(input), beforeSha);
  }
});

captureTest('capture appends after the FULL allocation and preserves every original resource part byte', async () => {
  const { original, candidate, result, snapshot, beforeSha } = await captured();
  const oldResource = original.meta.inputs.find(r => r.id === 'group0:18');
  const newResource = candidate.meta.inputs.find(r => r.id === 'group0:18');
  const part = oldResource.parts[0], insertion = part.offset + part.byteLength;
  assert.ok(snapshot.allocationFloats > snapshot.logicalFloats, 'fixture has unused allocation padding');
  assert.equal(result.contract.tableOffset, snapshot.allocationFloats);
  assert.equal(result.contract.tableOffset * 4, oldResource.descriptor.size);
  assert.equal(newResource.descriptor.size, oldResource.descriptor.size + result.indexBytes);
  assert.equal(newResource.parts[0].byteLength, part.byteLength + result.indexBytes);
  assert.deepEqual(candidate.payload.subarray(0, insertion), original.payload.subarray(0, insertion));
  assert.deepEqual(candidate.payload.subarray(insertion + result.indexBytes), original.payload.subarray(insertion));
  assert.equal(candidate.payload.length, original.payload.length + result.indexBytes);
  for (const key of ['inputs', 'output']) {
    assert.equal(candidate.meta[key].length, original.meta[key].length);
    for (let i = 0; i < original.meta[key].length; i++) {
      const old = original.meta[key][i], next = candidate.meta[key][i];
      assert.equal(next.id, old.id);
      assert.equal(next.parts.length, old.parts.length);
      for (let j = 0; j < old.parts.length; j++) {
        const p = old.parts[j], q = next.parts[j];
        const isRelief = key === 'inputs' && old.id === 'group0:18';
        assert.equal(q.offset, p.offset + (!isRelief && p.offset >= insertion ? result.indexBytes : 0));
        assert.equal(q.byteLength, p.byteLength + (isRelief ? result.indexBytes : 0));
        assert.deepEqual(candidate.payload.subarray(q.offset, q.offset + p.byteLength),
          original.payload.subarray(p.offset, p.offset + p.byteLength), `${key}:${old.id}:${j}`);
      }
    }
  }
  const expected = structuredClone(original.meta);
  for (const key of ['inputs', 'output']) for (const r of expected[key]) {
    for (const p of r.parts) {
      if (key === 'inputs' && r.id === 'group0:18') p.byteLength += result.indexBytes;
      else if (p.offset >= insertion) p.offset += result.indexBytes;
    }
    if (key === 'inputs' && r.id === 'group0:18') r.descriptor.size += result.indexBytes;
  }
  for (const stage of expected.manifest.stages) {
    if (ids.includes(stage.id)) stage.code = hierarchyReliefSource(stage.code, (await captured()).range, result.contract);
  }
  assert.deepEqual(candidate.meta, expected, 'no other metadata or descriptor changes');
  assert.equal(sha(input), beforeSha);
});

captureTest('captured table offsets and all packed raw extrema match source and do not alias exports', async () => {
  const { original, candidate, result, snapshot } = await captured();
  const actor = snapshot.sources.actor, packed = actor.hierarchy.exportPacked();
  const resource = candidate.meta.inputs.find(r => r.id === 'group0:18');
  const raw = candidate.payload.subarray(resource.parts[0].offset,
    resource.parts[0].offset + resource.parts[0].byteLength);
  const table = result.contract.tableOffset, nodeStart = table + packed.levels.length * 4;
  assert.equal(result.indexBytes, packed.levels.length * 16 + packed.nodes.byteLength);
  assert.deepEqual(result.contract, { tableOffset: table, levelCount: packed.levels.length,
    descriptor: actor.descriptorOffset, width: actor.width, height: actor.height });
  assert.equal(result.sourceSha256, snapshot.logicalSha256);
  assert.ok(Object.isFrozen(result.contract));
  const old = original.meta.inputs.find(r => r.id === 'group0:18');
  const source = original.payload.subarray(old.parts[0].offset);
  for (const [i, level] of packed.levels.entries()) {
    assert.deepEqual(Array.from({ length: 4 }, (_, j) => raw.readFloatLE((table + i * 4 + j) * 4)),
      [level.width, level.height, level.size, nodeStart + level.offset]);
    for (let y = 0; y < level.height; y++) for (let x = 0; x < level.width; x++) {
      let lo = Infinity, hi = -Infinity;
      for (let sy = y * level.size; sy < Math.min(actor.height, (y + 1) * level.size); sy++) {
        for (let sx = x * level.size; sx < Math.min(actor.width, (x + 1) * level.size); sx++) {
          const v = source.readFloatLE((actor.start + sy * actor.width + sx) * 4);
          lo = Math.min(lo, v); hi = Math.max(hi, v);
        }
      }
      const at = nodeStart + level.offset + 2 * (y * level.width + x);
      assert.equal(raw.readFloatLE(at * 4), lo);
      assert.equal(raw.readFloatLE((at + 1) * 4), hi);
    }
  }
  for (let i = 0; i < packed.nodes.length; i++) assert.equal(raw.readFloatLE((nodeStart + i) * 4), packed.nodes[i]);
  const saved = sha(result.bytes);
  packed.nodes.fill(NaN);
  assert.equal(sha(result.bytes), saved);
  assert.ok(actor.hierarchy.exportPacked().nodes.every(Number.isFinite));
  assert.equal(snapshot.mappingCertificate, false);
  assert.equal(snapshot.portableWgslCertificate, false);
  assert.equal(snapshot.published, false);
});

captureTest('only two local helpers and root change; original helper bodies survive exactly', async () => {
  const { original, candidate, result, range } = await captured();
  const strip = source => {
    for (const name of edited) {
      const part = range(source, name);
      source = source.slice(0, part.start) + `fn ${name}() {}` + source.slice(part.end);
    }
    return source;
  };
  const changed = original.meta.manifest.stages.filter(stage => ids.includes(stage.id));
  assert.deepEqual(changed.map(stage => stage.id), ids);
  for (const stage of changed) {
    const next = candidate.meta.manifest.stages.find(s => s.id === stage.id).code;
    const extra = hierarchyEmptyWGSL(result.contract);
    assert.ok(next.endsWith(extra));
    assert.equal(strip(next.slice(0, -extra.length)), strip(stage.code));
    for (const match of stage.code.matchAll(/\bfn\s+(\w+)\s*\(/g)) {
      if (!edited.includes(match[1])) assert.equal(range(next, match[1]).text, range(stage.code, match[1]).text);
    }
    for (const name of edited.slice(0, 2)) {
      const fn = range(next, name).text;
      const injection = '\n  let hierarchical = hierarchyEmptyTrace(d, pos, rd, safeDistance, frame, coordinate);'
        + '\n  if (hierarchical.x > 0.0) { return hierarchical; }';
      assert.equal(fn.split(injection).length, 2);
      assert.equal(fn.replace(injection, ''), range(stage.code, name).text);
    }
    assert.equal(range(next, edited[2]).text, range(emptyDomainSource(stage.code, range), edited[2]).text);
    for (const bad of [stage.code + '\n', next]) {
      assert.throws(() => hierarchyReliefSource(bad, () => assert.fail('pin must reject first'), result.contract),
        /Audited empty-domain source required/);
    }
  }
});

captureTest('capture source pin rejects mutation/reinjection; repeated capture packs are independently owned', async () => {
  const { result, range, beforeSha } = await captured();
  const mutated = Buffer.from(input);
  mutated[mutated.length - 1] ^= 1;
  for (const bad of [mutated, input.subarray(0, -1), result.bytes]) {
    assert.throws(() => hierarchyReliefCapture(bad, () => assert.fail('pin must reject first')),
      /Original217 hierarchy capture required/);
  }
  const fresh = hierarchyReliefCapture(input, range);
  assert.deepEqual(fresh.bytes, result.bytes);
  assert.notStrictEqual(fresh.bytes.buffer, result.bytes.buffer);
  const saved = sha(result.bytes);
  fresh.bytes.fill(0);
  assert.equal(sha(result.bytes), saved);
  assert.equal(sha(input), beforeSha);
});
