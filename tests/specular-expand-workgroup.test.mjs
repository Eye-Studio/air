import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { decodeSpecularCapture } from '../rhi/specular-capture-file.mjs';
import { expandWorkgroup32 } from '../rhi/specular-expand-workgroup.mjs';

// Only the small captured entry is retained, never the full WGSL module.
const entry = `@compute @workgroup_size(8, 8)
fn specularMain(@builtin(global_invocation_id) gid: vec3u) {
  let pixel = glassTilePixel(gid);
  let dims = textureDimensions(gbufHit0);
  if (u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y) { return; }  let recordIndex = glassTileRecordIndex(gid);
  if (recordIndex >= arrayLength(&specularStageRecords)) { return; }  if (specularStageRecords[recordIndex].isSpecular < 0.5 || specularStageRecords[recordIndex].base.applyReflection < 0.5) { return; }
  let base = specularStageRecords[recordIndex].base;
  let h2 = traceScene(base.reflOrigin, base.reflDir);
    var leaf: SpecularContinuationLeaf;
    leaf.ro = base.reflOrigin;
    leaf.rd = base.reflDir;
    leaf.hit = h2;
    leaf.useShaded = base.useShaded;
    leaf.useApprox = 0.0;
    leaf.inWater = 0.0;
    leaf.waterPath = 0.0;
    leaf.status = f32(WATER_SEC_OPAQUE);
    leaf.weight = 1.0;
  specularStageRecords[recordIndex].leaf = leaf;
}
`;

function verify(source) {
  const actual = expandWorkgroup32(source);
  assert.equal(typeof actual, 'string');
  const index = source.indexOf('@workgroup_size(8, 8)') + '@workgroup_size(8, '.length;
  assert.equal(actual.length, source.length);
  assert.equal(actual.slice(0, index), source.slice(0, index));
  assert.equal(actual[index], '4');
  assert.equal(source[index], '8');
  assert.equal(actual.slice(index + 1), source.slice(index + 1));
  assert.throws(() => expandWorkgroup32(actual), /entry shape/);
  return actual;
}

test('only one annotation byte changes, preserving helpers, structs, math and order', () => {
  verify('struct Foreign { value: f32, }\nfn helper() { let base = foreign(); }\n' + entry);
  verify(entry);
});

for (const [name, source] of [
  ['foreign entry', entry.replace('specularMain', 'solarMain')],
  ['Solar with same entry name', entry.replace('traceScene(base.reflOrigin, base.reflDir)', 'solarVisibility(base.reflOrigin, base.reflDir)')],
  ['duplicate entry', entry + entry],
  ['second compute', '@compute @workgroup_size(1) fn other() {}\n' + entry],
  ['trailing function', entry + 'fn other() {}\n'],
  ['changed guard', entry.replace('isSpecular < 0.5', 'isSpecular < 0.4')],
  ['changed base load', entry.replace('let base =', 'var base =')],
  ['changed ray', entry.replace('base.reflDir);', '-base.reflDir);')],
  ['different group', entry.replace('(8, 8)', '(8, 8, 1)')],
  ['extra annotation before compute', '@diagnostic(off, derivative_uniformity)\n' + entry],
  ['bare annotation before compute', '@unexpected\n' + entry],
  ['extra annotation inside entry', entry.replace('fn specularMain', '@must_use\nfn specularMain')],
  ['reordered annotations', entry.replace('@compute @workgroup_size(8, 8)', '@workgroup_size(8, 8) @compute')],
]) test(`rejects ${name}`, () => {
  assert.throws(() => expandWorkgroup32(source), /entry shape/);
});

test('rejects non-string inputs', () => {
  for (const source of [null, undefined, {}, [], 32, new String(entry)]) {
    assert.throws(() => expandWorkgroup32(source), TypeError);
  }
});

// Independent CPU enumeration of dispatch lanes and glassTilePixel's sentinel guard.
function coverage(width, height, dispatchY = Math.ceil(height / 4)) {
  const origin = { x: 13, y: 19 };
  const dims = { x: origin.x + width, y: origin.y + height };
  const hits = new Uint32Array(width * height);
  let guarded = 0;
  for (let gy = 0; gy < dispatchY; gy++) {
    for (let gx = 0; gx < Math.ceil(width / 8); gx++) {
      for (let ly = 0; ly < 4; ly++) {
        for (let lx = 0; lx < 8; lx++) {
          const x = gx * 8 + lx, y = gy * 4 + ly;
          const outside = x >= width || y >= height;
          const px = outside ? -1 : origin.x + x;
          const py = outside ? -1 : origin.y + y;
          if ((px >>> 0) >= dims.x || (py >>> 0) >= dims.y) {
            guarded++;
            continue;
          }
          const record = y * width + x;
          assert.ok(record < hits.length);
          hits[record]++;
        }
      }
    }
  }
  return { hits, guarded };
}

for (const [width, height] of [[256, 256], [20, 47], [1, 1]]) {
  test(`8x4 dispatch covers ${width}x${height} exactly once, guarding overhang`, () => {
    const { hits, guarded } = coverage(width, height);
    assert.ok(hits.every(count => count === 1));
    const lanes = Math.ceil(width / 8) * Math.ceil(height / 4) * 32;
    assert.equal(guarded, lanes - width * height);
    assert.ok(coverage(width, height, Math.ceil(height / 8)).hits.some(count => count === 0)
      || height === 1); // The 1-row case needs only one group with either divisor.
  });
}

const sourceHashes = {
  specularPrepare: '8b1678a710abf8872bed17c81887a941a025733fe1a762a36404c89b8d3a119d',
  specularExpand: '3034546d99c6162cc706614db77acdac041b7fbc26f6a3141a7079cd09e00859',
  specularLighting: '5354b9912c6897d5142152bc2bd9b8e7a01faea11fc76c66b3260939230f336f',
  specularSolarLighting: 'c72709de61d354eedd70f015393a5535e57b81eb3db4fb82f7c2f7f071124c1f',
  specularCompose: 'd337a1ca19d61f34a7cc6b1c739e8fb093e97031134a72842b1429f335717d57',
};
const sha256 = source => createHash('sha256').update(source).digest('hex');

test('opt-in real frame217 decode, pinned source bank, and foreign-stage rejection', {
  skip: !process.env.AIR_SPECULAR_CAPTURE_SMOKE,
}, () => {
  const capture = decodeSpecularCapture(readFileSync(process.env.AIR_SPECULAR_CAPTURE_SMOKE));
  assert.equal(capture.frame.serial, 217);
  assert.deepEqual(capture.manifest.stages.map(stage => stage.id), Object.keys(sourceHashes));
  for (const stage of capture.manifest.stages) {
    assert.equal(sha256(stage.code), sourceHashes[stage.id]);
    if (stage.id === 'specularExpand') {
      assert.equal(sha256(verify(stage.code)),
        '2dca8c65cb726e2d9bd1525a6948bfaa052d9a7aeba745064f57d6c752624025');
    } else {
      assert.throws(() => expandWorkgroup32(stage.code), /entry shape/);
    }
  }
});
