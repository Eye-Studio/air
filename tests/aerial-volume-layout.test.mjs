import test from 'node:test';
import assert from 'node:assert/strict';
import { createAerialVolumeLayout, aerialVolumeDepth, aerialVolumeSlice,
  aerialVolumeViewNode } from '../engine/render/aerial-volume-layout.mjs';

const config = { width: 512, height: 320, tilePixels: 16, depthSegments: 32,
  farDistance: 1e6, depthScale: 1, maxTextureDimension3D: 2048, maxBytes: 64 * 1024 ** 2 };
const make = (extra = {}) => createAerialVolumeLayout({ ...config, ...extra });

test('paired spectral texels include actual view/depth endpoints within explicit limits', () => {
  const layout = make();
  assert.deepEqual([layout.columns, layout.rows, layout.slices, layout.textureWidth], [33, 21, 33, 66]);
  assert.equal(layout.bytes, 33 * 21 * 33 * 32);
  assert.ok(Object.isFrozen(layout));
  assert.deepEqual(aerialVolumeViewNode(layout, 0, 0), [0, 0]);
  assert.deepEqual(aerialVolumeViewNode(layout, 511, 319), [32, 20]);
  assert.equal(aerialVolumeDepth(layout, 0), 0);
  assert.equal(aerialVolumeDepth(layout, 32), 1e6);
});

test('continuous metric depth mapping is monotone and invertible, including sub-metre ranges', () => {
  for (const farDistance of [.01, 1, 1e3, 1e6, 1e9]) {
    const layout = make({ farDistance });
    let previous = -1;
    for (let i = 0; i <= 1024; i++) {
      const slice = layout.depthSegments * i / 1024;
      const depth = aerialVolumeDepth(layout, slice);
      assert.ok(depth > previous); previous = depth;
      assert.ok(Math.abs(aerialVolumeSlice(layout, depth) - slice) < 1e-12);
    }
  }
});

test('unsupported endpoints fall back instead of extrapolating atmosphere through surfaces', () => {
  const layout = make();
  for (const distance of [-1, 1e6 + 1, NaN, Infinity]) assert.equal(aerialVolumeSlice(layout, distance), null);
  for (const [x, y] of [[-1, 0], [512, 0], [0, 320], [NaN, 0]])
    assert.equal(aerialVolumeViewNode(layout, x, y), null);
  for (const slice of [-1, 33, NaN]) assert.throws(() => aerialVolumeDepth(layout, slice));
});

test('single-pixel and odd-size views use local coordinates without eye offsets', () => {
  assert.deepEqual(aerialVolumeViewNode(make({ width: 1, height: 1 }), 0, 0), [0, 0]);
  const layout = make({ width: 513, height: 321 });
  assert.deepEqual(aerialVolumeViewNode(layout, 512, 320), [32, 20]);
  assert.deepEqual(aerialVolumeViewNode(layout, 256, 160), [16, 10]);
});

test('rejects invalid dimensions, f32 depth overflow and allocations beyond either budget', () => {
  for (const key of ['width', 'height', 'tilePixels', 'depthSegments', 'maxBytes', 'maxTextureDimension3D'])
    for (const value of [0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])
      assert.throws(() => make({ [key]: value }));
  for (const extra of [{ farDistance: Infinity }, { farDistance: 1e40 }, { depthScale: 1e-50 },
    { depthScale: 0 }, { depthScale: 1e40 }, { farDistance: 1e-50 },
    { farDistance: 1e38, depthScale: 1e-20 }, { maxTextureDimension3D: 65 }, { maxBytes: 1 },
    { depthScale: 1e-40 }, { farDistance: 1e-40 }, { width: 2 ** 24 + 1 },
    { height: 2 ** 24 + 1 }, { tilePixels: 2 ** 32 },
    { depthSegments: Number.MAX_SAFE_INTEGER }]) assert.throws(() => make(extra));
});

test('depth parameters are normalized once to the eventual upload precision', () => {
  const layout = make({ farDistance: 12345.6789, depthScale: 1.23456789 });
  assert.equal(layout.farDistance, Math.fround(12345.6789));
  assert.equal(layout.depthScale, Math.fround(1.23456789));
  assert.equal(layout.logRange, Math.fround(layout.logRange));
});
