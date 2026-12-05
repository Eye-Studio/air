import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encodeGlobalRelief, decodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { GLOBAL_RELIEF_CONTRACT as c } from '../engine/terrain/global-relief-contract.mjs';
import {
  createGlobalReliefTransfer,
  createRegionalFineReliefTransfer,
  REGIONAL_FINE_RELIEF_KIND,
} from '../tools/global-relief-transfer.mjs';
import { createFineRelief, fineReliefPlan, FINE_SIZE } from '../engine/terrain/fine-relief.mjs';
import { encodeReliefTile, TILE_SIZE } from '../engine/terrain/relief-tile.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
test('base header names agree with the actual shared WGSL consumer', () => {
  const shader = readFileSync(new URL('../shaders/webgpu/global-relief.js', import.meta.url), 'utf8');
  assert.ok(shader.includes(`const GLOBAL_RELIEF_HDR: i32 = ${c.HEADER_FLOATS};`));
  assert.ok(shader.includes(`L <= ${c.MAX_LIPSCHITZ}.0`));
  for (const [name, word] of [['version', c.VERSION_WORD], ['enabled', c.ENABLED_WORD],
    ['w', c.WIDTH_WORD], ['h', c.HEIGHT_WORD], ['minH', c.MINIMUM_WORD],
    ['maxH', c.MAXIMUM_WORD], ['L', c.LIPSCHITZ_WORD],
    ['northPole', c.NORTH_POLE_WORD], ['southPole', c.SOUTH_POLE_WORD]]) {
    assert.ok(shader.includes(`let ${name} = globalRelief[${word}];`), name);
  }
});

test('transfer preserves every actual shared GPU word, including signed zero and polar headers', () => {
  for (const values of [
    [-12000, -0, 15, 10000, 20, -50, 300, 10],
    Array(8).fill(-0), Array(8).fill(123.5),
  ]) {
    const source = encodeGlobalRelief(4, 2, values);
    for (const bodyRadius of [100000, 6371000, 696340000]) {
      const { manifest, payload } = createGlobalReliefTransfer(source, bodyRadius);
      const expected = decodeGlobalRelief(source).gpuPacket(bodyRadius);
      const actual = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
      for (let i = 0; i < expected.length; i++) {
        const word = new DataView(new ArrayBuffer(4)); word.setFloat32(0, expected[i], true);
        assert.equal(actual.getUint32(i * 4, true), word.getUint32(0, true), `word ${i}`);
      }
      assert.deepEqual(manifest, {
        schemaVersion: c.TRANSFER_SCHEMA, kind: c.KIND, encoding: c.ENCODING,
        verticalCrs: c.VERTICAL_CRS, bodyRadius, width: 4, height: 2, gpuVersion: c.VERSION,
        sourceBytes: source.length, sourceSha256: hash(source),
        payloadBytes: payload.length, payloadSha256: hash(payload),
      });
      assert.equal(Object.isFrozen(manifest), true);
    }
  }
});

test('transfer owns independent output and does not rewrite source or silently accept corrupt fields', () => {
  const source = encodeGlobalRelief(4, 2, Array(8).fill(10));
  const original = source.slice();
  const first = createGlobalReliefTransfer(source, 6371000);
  const second = createGlobalReliefTransfer(source, 6371000);
  first.payload.fill(255);
  assert.deepEqual(source, original);
  assert.equal(hash(second.payload), second.manifest.payloadSha256);
  for (const radius of [0, 99999, NaN, Infinity]) {
    assert.throws(() => createGlobalReliefTransfer(source, radius), /radius/);
  }
  for (const bytes of [source.slice(0, -1), new Uint8Array(source.length)]) {
    assert.throws(() => createGlobalReliefTransfer(bytes, 6371000));
  }
  const invalid = source.slice(); new DataView(invalid.buffer).setFloat32(32, NaN, true);
  assert.throws(() => createGlobalReliefTransfer(invalid, 6371000), /elevation/);
});

test('native admission constants are generated from the same engine contract', () => {
  const root = mkdtempSync(join(tmpdir(), 'air-relief-contract-'));
  try {
    const output = join(root, 'contract.rs');
    execFileSync(process.execPath, ['native/tools/export-global-relief-contract.mjs', output]);
    const rust = readFileSync(output, 'utf8');
    for (const [key, value] of Object.entries(c)) {
      assert.ok(rust.includes(`pub const ${key}:`), key);
      assert.ok(rust.includes(`= ${typeof value === 'string' ? JSON.stringify(value) : value}`), key);
    }
    const build = readFileSync(new URL('../native/build.rs', import.meta.url), 'utf8');
    assert.match(build, /export-global-relief-contract\.mjs/);
    assert.match(build, /global-relief-contract\.rs/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

function regionalFixture() {
  const parentSource = encodeGlobalRelief(16, 8, new Float32Array(128).fill(100));
  const plan = fineReliefPlan(46.5, 9.5);
  const tiles = plan.tiles.map(({ x, y }) => encodeReliefTile({
    x, y, northPole: 0, southPole: 0,
    values: Float32Array.from({ length: TILE_SIZE ** 2 }, (_, n) => {
      const gx = ((x * 300 + n % TILE_SIZE - 1) % 21600 + 21600) % 21600;
      const gy = y * 300 + Math.floor(n / TILE_SIZE) - 1;
      return 1500 + Math.sin(gx / 23) * 400 + Math.cos(gy / 17) * 300;
    }),
  }));
  return { parentSource, plan, tiles };
}

test('regional fine transfer preserves createFineRelief gpuPacket bits and isolates manifest kind', () => {
  const { parentSource, plan, tiles } = regionalFixture();
  const radius = 6_371_000;
  const { manifest, payload } = createRegionalFineReliefTransfer(parentSource, tiles, plan, radius);
  const expected = createFineRelief(decodeGlobalRelief(parentSource), tiles, { ...plan, radius })
    .gpuPacket(radius);
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  assert.equal(expected[9] !== 0 && expected[10] === FINE_SIZE && expected[15] === 0 && expected[0] === 1, true);
  assert.equal(manifest.kind, REGIONAL_FINE_RELIEF_KIND);
  assert.notEqual(manifest.kind, c.KIND);
  assert.equal(manifest.regionTileX, plan.x);
  assert.equal(manifest.regionTileY, plan.y);
  assert.equal(manifest.regionSouth, 90 - (plan.y + 2) * 5);
  assert.equal(manifest.regionEast, plan.x * 5 - 170);
  for (let i = 0; i < expected.length; i++) {
    const word = new DataView(new ArrayBuffer(4));
    word.setFloat32(0, expected[i], true);
    assert.equal(view.getUint32(i * 4, true), word.getUint32(0, true), `word ${i}`);
  }
  assert.equal(hash(payload), manifest.payloadSha256);
  assert.equal(Object.isFrozen(manifest), true);
});

test('regional producer rejects invalid geography, halos, radii and truncated tiles', () => {
  const { parentSource, plan, tiles } = regionalFixture();
  const radius = 6_371_000;
  for (const region of [{ x: -1, y: plan.y }, { x: plan.x, y: 0 }, { x: 72, y: plan.y }]) {
    assert.throws(() => createRegionalFineReliefTransfer(parentSource, tiles, region, radius), /tile address/);
  }
  for (const radius of [0, 99_999, NaN, Infinity]) {
    assert.throws(() => createRegionalFineReliefTransfer(parentSource, tiles, plan, radius), /radius/);
  }
  const cracked = tiles.slice();
  new DataView(cracked[1].buffer).setFloat32(32, 3456, true);
  assert.throws(() => createRegionalFineReliefTransfer(parentSource, cracked, plan, radius), /halo/);
  assert.throws(() => createRegionalFineReliefTransfer(parentSource, tiles.slice(0, 3), plan, radius), /four tile/);
});

test('transfer rejects a field outside the actual shader slope domain without clamping it', () => {
  const values = new Float32Array(1024 * 512);
  values[0] = c.MIN_HEIGHT_M; values[1] = c.MAX_HEIGHT_M;
  const source = encodeGlobalRelief(1024, 512, values);
  const original = decodeGlobalRelief(source).gpuPacket(c.MIN_BODY_RADIUS_M);
  assert.ok(original[c.LIPSCHITZ_WORD] > c.MAX_LIPSCHITZ);
  assert.throws(() => createGlobalReliefTransfer(source, c.MIN_BODY_RADIUS_M), /shader Lipschitz domain/);
});
