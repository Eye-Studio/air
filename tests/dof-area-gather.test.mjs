import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createHash } from 'node:crypto';

const scope = { window: {} };
for (const file of ['ray-dof-disc-gather.js', 'ray-dof-area-gather.js', 'wgsl-module-selector.js'])
  vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/' + file, import.meta.url), 'utf8'), scope);
const ray = scope.window.EngineShaderChunks.webgpuRay, disc = ray.createRayDofDiscGatherWGSL();
const source = ray.createRayDofAreaGatherWGSL();
const text = scope.window.EngineWgslModuleSelector.functionRange(source, 'areaQuarter').text;
const quarter = new Function('xRaw', 'yRaw', 'radius', 'min', 'abs', 'sqrt', 'max', 'asin', 'clamp',
  text.slice(text.indexOf('{') + 1, text.lastIndexOf('}')).replace(/\blet\b/g, 'const'));
const q = (x, y, r) => quarter(x, y, r, Math.min, Math.abs, Math.sqrt, Math.max, Math.asin, (v, lo, hi) => Math.min(hi, Math.max(lo, v)));
const primitive = (x, y, r) => Math.sign(x) * Math.sign(y) * q(x, y, r);
const cell = (x, y, r) => primitive(x + .5, y + .5, r) - primitive(x - .5, y + .5, r)
  - primitive(x + .5, y - .5, r) + primitive(x - .5, y - .5, r);

test('circle primitive integrates exact quarter area and every pixel-cell partition', () => {
  for (const fullRadius of [.5, 1, 2, 2.828125, 2.830078125, 8, 24, 32]) {
    const r = fullRadius * .5, reach = Math.ceil(r + .5);
    assert.ok(Math.abs(q(r, r, r) - Math.PI * r * r / 4) < 1e-11);
    let sum = 0;
    for (let y = -reach; y <= reach; y++) for (let x = -reach; x <= reach; x++) {
      const value = cell(x, y, r);
      assert.ok(value >= -1e-10 && value <= 1 + 1e-10); sum += value;
      assert.ok(Math.abs(value - cell(-y, x, r)) < 1e-10);
    }
    assert.ok(Math.abs(sum / (Math.PI * r * r) - 1) < 1e-10);
  }
});
test('area candidate keeps old disc bytes intact and replaces only aperture integration', () => {
  assert.equal(createHash('sha256').update(disc).digest('hex'), '9cb0e1aa23ab8970438e47675510cad92b40462f794eeb982c5720252230d10d');
  assert.doesNotMatch(source, /DISC_COUNTS|floor\(radii \* radii/);
  assert.match(source, /textureLoad\(nearIn, p, 0\) \* areaDiscWeight\(offset, radii\.x\)/);
  assert.match(source, /textureLoad\(farIn, p, 0\) \* areaDiscWeight\(offset, radii\.y\)/);
  assert.match(source, /textureGather\(0, radiusIn, layerSampler, uv\)/);
});
test('source generator fails closed when its audited disc seam changes', () => {
  const original = ray.createRayDofDiscGatherWGSL;
  try {
    ray.createRayDofDiscGatherWGSL = () => disc.replace('let squared = vec2u(floor(radii * radii * 0.25));', 'let changed = vec2u(0u);');
    assert.throws(() => ray.createRayDofAreaGatherWGSL(), /seam changed/);
  } finally { ray.createRayDofDiscGatherWGSL = original; }
});
