import test from 'node:test';
import assert from 'node:assert/strict';
import { horizontalSpecularGroups } from '../tools/specular-horizontal-groups.mjs';

// Synthetic framing/source/coverage gates, not shader compilation or GPU acceptance.
const ids = ['specularPrepare', 'specularExpand', 'specularLighting', 'specularSolarLighting', 'specularCompose'];
const oldGroup = '@workgroup_size(8, 8)';
const newGroup = '@workgroup_size(32, 1)';
const tileGuard = 'if (gid.x >= glassTile.extent.x || gid.y >= glassTile.extent.y) { return vec2i(-1, -1); }';
const imageGuard = 'if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }';
const clone = value => JSON.parse(JSON.stringify(value));

function source(index) {
  return `// Stage ${index}: retain coordinates, rays, arithmetic and resources verbatim.
struct GlassTileParams { origin: vec2u, extent: vec2u, }
@group(2) @binding(1) var<uniform> glassTile: GlassTileParams;
@group(2) @binding(0) var<storage, read_write> records: array<vec4f>;
@group(1) @binding(0) var gbufHit0: texture_2d<f32>;
fn proPixelCoord(gid: vec3u) -> vec2i { return vec2i(gid.xy); }
fn glassTilePixel(gid: vec3u) -> vec2i {
  ${tileGuard}
  return proPixelCoord(vec3u(gid.xy + glassTile.origin, 0u));
}
fn glassTileRecordIndex(gid: vec3u) -> u32 {
  return gid.y * glassTile.extent.x + gid.x;
}
@compute ${oldGroup}
fn specularMain(@builtin(global_invocation_id) gid: vec3u) {
  let pixel = glassTilePixel(gid);
  let dims = textureDimensions(gbufHit0);
  ${imageGuard}
  let ray = normalize(vec3f(vec2f(pixel), 1.0));
  let recordIndex = glassTileRecordIndex(gid);
  records[recordIndex] = vec4f(ray * 0.125 + vec3f(${index}.0), f32(gid.z));
}
`;
}

function tile(x, y, width, height, dynamicOffset = 0) {
  return { x, y, width, height, dynamicOffset,
    workgroupsX: Math.ceil(width / 8), workgroupsY: Math.ceil(height / 8) };
}

function metadata() {
  return {
    schemaVersion: 1, kind: 'single-frame-specular-capture', validationErrors: [],
    transport: { passGrouping: 'grouped', plan: {
      width: 78, height: 9, offsetX: 3, targetWidth: 81, targetHeight: 9,
      recordStride: 384, capacity: 65 * 9, scratchBytes: 65 * 9 * 384,
      parameterStride: 256, parameterBytes: 512,
      tiles: [tile(0, 0, 65, 9), tile(65, 0, 13, 9, 256)],
    }, unknown: [false, null, 0.125] },
    manifest: { stages: ids.map((id, index) => ({ id, entryPoint: 'specularMain',
      code: source(index), workgroupsZ: 1, readonly: index === 4,
      layout: { bindings: [0, 1], sentinel: `stage-${index}` } })), extra: { retained: true } },
    inputs: [{ id: 'synthetic-input', descriptor: { kind: 'buffer', size: 3 },
      parts: [{ offset: 0, byteLength: 3 }] }],
    output: [{ id: 'synthetic-output', descriptor: { kind: 'buffer', size: 4 },
      parts: [{ offset: 3, byteLength: 4 }] }],
    unknown: { text: 'retain every unrelated field', nested: [{ a: 17 }] },
  };
}

function frame(meta = metadata(), payload = Buffer.from([0, 255, 128, 1, 0, 13, 10])) {
  const json = Buffer.from(JSON.stringify(meta));
  const header = Buffer.alloc(16);
  header.write('AIRSPC01');
  header.writeUInt32LE(json.length, 8);
  header.writeUInt32LE(payload.length, 12);
  return Buffer.concat([header, json, payload]);
}

function decode(bytes) {
  const length = bytes.readUInt32LE(8);
  return { meta: JSON.parse(bytes.subarray(16, 16 + length)), payload: bytes.subarray(16 + length) };
}

function reject(input, label) {
  const saved = Buffer.isBuffer(input) ? Buffer.from(input) : input;
  assert.throws(() => horizontalSpecularGroups(input), undefined, label);
  assert.deepEqual(input, saved, `immutable rejected input: ${label}`);
}

for (const payload of [Buffer.alloc(0), Buffer.from([0, 255, 128, 1, 0, 13, 10]),
  Buffer.from(Array.from({ length: 257 }, (_, i) => i & 255))]) {
  test(`only five attributes and tile dispatch XY change; payload ${payload.length} bytes`, () => {
    const meta = metadata(), before = clone(meta), input = frame(meta, payload), saved = Buffer.from(input);
    const output = horizontalSpecularGroups(input);
    assert.notStrictEqual(output, input);
    assert.deepEqual(input, saved);
    assert.deepEqual(meta, before);
    assert.equal(output.subarray(0, 8).toString(), 'AIRSPC01');
    assert.equal(output.readUInt32LE(12), payload.length);
    assert.equal(output.length, 16 + output.readUInt32LE(8) + payload.length);
    const expected = clone(meta);
    for (const stage of expected.manifest.stages) stage.code = stage.code.replace(oldGroup, newGroup);
    for (const t of expected.transport.plan.tiles) {
      t.workgroupsX = Math.ceil(t.width / 32);
      t.workgroupsY = t.height;
    }
    const actual = decode(output);
    assert.deepEqual(actual.meta, expected, 'no rays/math/resources/entry/Z/layout/other metadata changes');
    assert.deepEqual(actual.payload, payload, 'no binary changes, alignment or padding');
    reject(output, 'already transformed');
    output.fill(0);
    assert.deepEqual(input, saved, 'returned buffer does not alias caller input');
  });
}

function coverage(t, sizeX, sizeY) {
  const hits = new Map();
  for (let gy = 0; gy < t.workgroupsY; gy++) for (let gx = 0; gx < t.workgroupsX; gx++) {
    for (let ly = 0; ly < sizeY; ly++) for (let lx = 0; lx < sizeX; lx++) {
      const x = gx * sizeX + lx, y = gy * sizeY + ly;
      if (x >= t.width || y >= t.height) continue;
      const key = `${t.x + x},${t.y + y}`;
      hits.set(key, (hits.get(key) ?? 0) + 1);
    }
  }
  return hits;
}

test('old and horizontal dispatch cover every valid tile coordinate exactly once', () => {
  const meta = metadata();
  const transformed = decode(horizontalSpecularGroups(frame(meta))).meta;
  const global = new Set();
  for (let i = 0; i < meta.transport.plan.tiles.length; i++) {
    const before = meta.transport.plan.tiles[i], after = transformed.transport.plan.tiles[i];
    const expected = new Map();
    for (let y = 0; y < before.height; y++) for (let x = 0; x < before.width; x++) {
      expected.set(`${before.x + x},${before.y + y}`, 1);
    }
    const horizontal = coverage(after, 32, 1);
    assert.deepEqual(coverage(before, 8, 8), expected);
    assert.deepEqual(horizontal, expected);
    for (const key of horizontal.keys()) {
      assert.equal(global.has(key), false, 'no overlap between valid tile areas');
      global.add(key);
    }
  }
  assert.equal(global.size, 78 * 9);
});

for (const [width, height] of [[1, 1], [7, 3], [31, 17], [32, 8], [33, 9], [255, 255], [256, 256]]) {
  test(`valid tile ${width}x${height} retains exact coverage including padded edges`, () => {
    const meta = metadata();
    meta.transport.plan.tiles = [tile(5, 7, width, height)];
    Object.assign(meta.transport.plan, { width: width + 5, height: height + 7,
      targetWidth: width + 8, targetHeight: height + 7, capacity: width * height,
      scratchBytes: width * height * 384, parameterBytes: 256 });
    const after = decode(horizontalSpecularGroups(frame(meta))).meta.transport.plan.tiles[0];
    assert.equal(after.workgroupsX, Math.ceil(width / 32));
    assert.equal(after.workgroupsY, height);
    const hits = coverage(after, 32, 1);
    assert.deepEqual(hits, coverage(meta.transport.plan.tiles[0], 8, 8));
    assert.equal(hits.size, width * height);
    assert.ok([...hits.values()].every(count => count === 1));
  });
}

test('reject malformed capture framing and lengths without mutation', () => {
  const valid = frame();
  const magic = Buffer.from(valid); magic[0] ^= 1;
  for (const input of [undefined, null, new Uint8Array(valid), Buffer.alloc(0), valid.subarray(0, 15), magic,
    valid.subarray(0, valid.length - 1), Buffer.concat([valid, Buffer.of(0)])]) reject(input, 'framing/extent');
  for (const [offset, value] of [[8, 16 * 1024 * 1024 + 1], [8, valid.readUInt32LE(8) - 1],
    [12, valid.readUInt32LE(12) + 1]]) {
    const input = Buffer.from(valid); input.writeUInt32LE(value, offset); reject(input, 'header length');
  }
  const invalidJson = Buffer.from(valid); invalidJson[16] = 0;
  reject(invalidJson, 'invalid JSON');
});

test('reject wrong capture ABI, grouping and stage identity', () => {
  const mutations = [
    m => { m.schemaVersion = 2; }, m => { m.kind = 'other'; }, m => { delete m.transport; },
    m => { delete m.transport.plan; }, m => { m.transport.passGrouping = 'split'; },
    m => { delete m.transport.passGrouping; }, m => { delete m.manifest; },
    m => { delete m.manifest.stages; }, m => { m.manifest.stages = {}; },
    m => { m.manifest.stages.reverse(); },
  ];
  for (const stride of [0, 1024, 1104, '384', null, undefined]) {
    mutations.push(m => { m.transport.plan.recordStride = stride; });
  }
  for (let i = 0; i < ids.length; i++) {
    mutations.push(m => { m.manifest.stages.splice(i, 1); },
      m => { m.manifest.stages.push(clone(m.manifest.stages[i])); },
      m => { m.manifest.stages[i].id = 'unexpected'; },
      m => { m.manifest.stages[i].id = ids[(i + 1) % ids.length]; },
      m => { m.manifest.stages[i].entryPoint = 'otherMain'; });
  }
  for (const mutate of mutations) {
    const meta = metadata(); mutate(meta); reject(frame(meta), mutate.toString());
  }
});

const unsafeSources = [
  code => '', code => null,
  code => code.replace(oldGroup, '@workgroup_size(16, 4)'),
  code => code.replace(oldGroup, newGroup),
  code => code.replace(oldGroup, ''),
  code => `${code}\n@compute ${oldGroup}\nfn extra() {}`,
  code => code.replace('@compute', '@compute @compute'),
  code => code.replace(oldGroup, `${oldGroup} ${oldGroup}`),
  code => code.replace('@builtin(global_invocation_id)', '@builtin(local_invocation_id)'),
  code => code.replace('@builtin(global_invocation_id)', '@builtin(workgroup_id)'),
  code => code.replace('@builtin(global_invocation_id)', '@builtin(num_workgroups)'),
  code => code.replace('@builtin(global_invocation_id)', '@builtin(local_invocation_index)'),
  code => code.replace('@builtin(global_invocation_id)', '@builtin(subgroup_invocation_id)'),
  code => code.replace('@builtin(global_invocation_id)', ''),
  code => code.replace('gid: vec3u)', 'gid: vec3u, @builtin(global_invocation_id) extra: vec3u)'),
  code => `var<workgroup> sharedValue: u32;\n${code}`,
  code => `var < workgroup > sharedValue: u32;\n${code}`,
  ...['workgroupBarrier()', 'storageBarrier()', 'textureBarrier()', 'workgroupUniformLoad(&value)',
    'subgroupAdd(1u)', 'subgroupBroadcastFirst(1u)', 'atomicAdd(&value, 1u)', 'atomicLoad(&value)']
    .map(call => code => code.replace('  let ray =', `  ${call};\n  let ray =`)),
  code => `var<storage, read_write> value: atomic<u32>;\n${code}`,
  code => code.replace(tileGuard, ''),
  code => code.replace(imageGuard, ''),
  code => code.replace('let pixel = glassTilePixel(gid);', 'let pixel = vec2i(gid.xy);'),
];

for (let i = 0; i < ids.length; i++) {
  test(`${ids[i]} rejects unsafe or noncanonical source independently`, () => {
    for (const mutate of unsafeSources) {
      const meta = metadata();
      meta.manifest.stages[i].code = mutate(meta.manifest.stages[i].code);
      reject(frame(meta), mutate.toString());
    }
  });
}

test('reject source entry renamed away from the declared specularMain', () => {
  for (let i = 0; i < ids.length; i++) {
    const meta = metadata();
    meta.manifest.stages[i].code = meta.manifest.stages[i].code.replace('fn specularMain(', 'fn otherMain(');
    reject(frame(meta), ids[i]);
  }
});

test('reject tile padding guards disabled by line or block comments', () => {
  for (const comment of [guard => `// ${guard}`, guard => `/* ${guard} */`]) {
    for (let i = 0; i < ids.length; i++) {
      const meta = metadata();
      const stage = meta.manifest.stages[i];
      stage.code = stage.code.replace(tileGuard, comment(tileGuard));
      assert.ok(stage.code.includes(tileGuard), 'raw guard remains as a comment decoy');
      reject(frame(meta), `${ids[i]}: ${comment.toString()}`);
    }
  }
});

test('reject tile padding guards hidden inside nested WGSL block comments', () => {
  for (let i = 0; i < ids.length; i++) {
    for (const decoy of [
      `/* outer /* ${tileGuard} */ still commented */`,
      `/* outer /* nested */ ${tileGuard} */`,
    ]) {
      const meta = metadata();
      const stage = meta.manifest.stages[i];
      stage.code = stage.code.replace(tileGuard, decoy);
      assert.ok(stage.code.includes(tileGuard), 'raw guard remains inside nested comment');
      reject(frame(meta), `${ids[i]}: ${decoy}`);
    }
  }
});

test('reject canonical helper body in a suffix-named decoy with an unguarded actual helper', () => {
  const canonical = `fn glassTilePixel(gid: vec3u) -> vec2i {
  ${tileGuard}
  return proPixelCoord(vec3u(gid.xy + glassTile.origin, 0u));
}`;
  const decoy = canonical.replace('fn glassTilePixel(', 'fn decoy_fnglassTilePixel(');
  const unguarded = canonical.replace(`  ${tileGuard}\n`, '');
  assert.ok(decoy.replace(/\s+/g, '').includes(canonical.replace(/\s+/g, '')),
    'decoy reproduces the former normalized-substring admission gap');
  for (let i = 0; i < ids.length; i++) {
    const meta = metadata();
    const stage = meta.manifest.stages[i];
    assert.equal(stage.code.split(canonical).length, 2, 'exactly one canonical helper in fixture');
    stage.code = stage.code.replace(canonical, `${decoy}\n${unguarded}`);
    reject(frame(meta), ids[i]);
  }
});

test('reject invalid tile dimensions, tile counts and noncanonical dispatches', () => {
  const mutations = [
    m => { delete m.transport.plan.tiles; }, m => { m.transport.plan.tiles = {}; },
    m => { m.transport.plan.tiles = []; },
    m => { m.transport.plan.tiles = Array.from({ length: 4097 }, () => tile(0, 0, 1, 1)); },
  ];
  for (let i = 0; i < 2; i++) {
    for (const field of ['width', 'height']) for (const value of [0, -1, 257, 1.5, '9', null, undefined]) {
      mutations.push(m => { m.transport.plan.tiles[i][field] = value; });
    }
    for (const field of ['workgroupsX', 'workgroupsY']) for (const value of [0, -1, 65536, 1.5, '2', null, undefined]) {
      mutations.push(m => { m.transport.plan.tiles[i][field] = value; });
    }
    mutations.push(m => { m.transport.plan.tiles[i].workgroupsX++; },
      m => { m.transport.plan.tiles[i].workgroupsY++; },
      m => { const t = m.transport.plan.tiles[i]; t.workgroupsX = Math.ceil(t.width / 32); t.workgroupsY = t.height; });
  }
  for (const mutate of mutations) {
    const meta = metadata(); mutate(meta); reject(frame(meta), mutate.toString());
  }
});
