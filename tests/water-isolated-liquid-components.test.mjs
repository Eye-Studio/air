import test from 'node:test';
import assert from 'node:assert/strict';
import { createLiquidGeometricSpec,reconstructLiquidGeometricReference } from '../engine/water/geometric-field.mjs';
import { classifyIsolatedLiquidComponents } from '../engine/water/isolated-liquid-components.mjs';

const f32 = Math.fround;
const spec = createLiquidGeometricSpec();
const isolationM = Math.max(2*spec.influenceM,spec.influenceM + 2 * spec.radiusM);
const pack = points => new Float32Array(points.flatMap(p => [...p, 1]));
const classify = (positions, geometry = spec, maxPairs = 16777216) =>
  classifyIsolatedLiquidComponents(positions, geometry, { maxPairs });

test('empty and singleton particle buffers classify without pairwork', () => {
  const empty = classify(new Float32Array());
  assert.deepEqual([...empty], []);
  assert.ok(Object.isFrozen(empty));
  assert.throws(() => { empty.push(0); }, TypeError);
  assert.deepEqual([...classify(pack([[0, 0, 0]]))], [0]);
  assert.deepEqual([...classify(pack([[4096, -4096, 0]]))], [0]);
});

function nextF32(value, direction) {
  const bits = new Uint32Array(new Float32Array([value]).buffer);
  if (direction > 0) bits[0] += value >= 0 ? 1 : -1;
  else bits[0] += value > 0 ? -1 : 1;
  return new Float32Array(bits.buffer)[0];
}

test('duplicates and exact isolation threshold stay ineligible; just-beyond is isolated', () => {
  assert.deepEqual([...classify(pack([[0, 0, 0], [0, 0, 0]]))], []);
  const isolation2 = isolationM * isolationM;
  let at = f32(isolationM);
  while (at * at > isolation2) at = nextF32(at, -1);
  while (at > 0 && nextF32(at, 1) * nextF32(at, 1) <= isolation2) at = nextF32(at, 1);
  assert.ok(at * at <= isolation2);
  assert.deepEqual([...classify(pack([[0, 0, 0], [at, 0, 0]]))], []);
  const over = nextF32(at, 1);
  assert.ok(over * over > isolation2);
  assert.deepEqual([...classify(pack([[0, 0, 0], [over, 0, 0]]))], [0, 1]);
  assert.deepEqual([...classify(pack([[0, 0, 0], [f32(isolationM * .5), 0, 0]]))], []);
});

test('tiny geometric influence still uses squared local bounds, not solver h', () => {
  const tiny = createLiquidGeometricSpec({ influenceM: 1e-15, particleVolumeM3: 1e-45 });
  const t = tiny.influenceM + 2 * tiny.radiusM;
  assert.deepEqual([...classify(pack([[0, 0, 0], [0, f32(t * .25), 0]]), tiny)], []);
  assert.deepEqual([...classify(pack([[4095, 0, 0], [4095, f32(1e-12), 0]]), tiny)], [0, 1]);
  const authored = createLiquidGeometricSpec({ influenceM: .016, particleVolumeM3: .008 ** 3 });
  const mid = pack([[0, 0, 0], [f32(.02), 0, 0]]);
  assert.ok(.02 > spec.influenceM + 2 * spec.radiusM);
  assert.ok(.02 < authored.influenceM + 2 * authored.radiusM);
  assert.deepEqual([...classify(mid)], [0, 1]);
  assert.deepEqual([...classify(mid, authored)], []);
});

test('kernel-overlap phantom bridges cannot be classified as independent mass drops',()=>{
  const geometry=createLiquidGeometricSpec({influenceM:.016,particleVolumeM3:.008**3});
  const separation=f32(.028),particles=pack([[0,0,0],[separation,0,0]]);
  assert.ok(separation>geometry.influenceM+2*geometry.radiusM);
  assert.ok(separation<2*geometry.influenceM);
  const phi=reconstructLiquidGeometricReference(pack([[f32(separation/2),0,0]]),particles,geometry);
  assert.ok(phi[0]>0,'overlapping kernels create a bridge outside either mass ball');
  assert.deepEqual(classify(particles,geometry),[]);
});

test('translated local frames match; mixed clusters keep only the isolated index', () => {
  const origin = pack([[0, 0, 0], [f32(.001), 0, 0], [1, 0, 0]]);
  assert.deepEqual([...classify(origin)], [2]);
  const shift = f32(1234.5);
  const moved = pack([[shift, 2, -3], [f32(shift + .001), 2, -3], [f32(shift + 1), 2, -3]]);
  assert.deepEqual([...classify(moved)], [2]);
});

test('bad w, spec, local4096, capacity and pair budget reject without a partial index list', () => {
  assert.throws(() => classify(new Float32Array([0, 0, 0, 0])), /canonical vec4 w/);
  assert.throws(() => classify(new Float32Array([0, 0, 0, 2])), /canonical vec4 w/);
  assert.throws(() => classify(new Float32Array([0, 0, 0, NaN])), TypeError);
  assert.throws(() => classify(pack([[0, 0, 0]]), {
    influenceM: .0080000005, radiusM: .004, maxVisits: 8192,
  }), /specification/);
  assert.throws(() => classify(pack([[0, 0, 0]]), null), /specification/);
  assert.throws(() => classify(pack([[0,0,0]]),{...spec,radiusM:f32(spec.radiusM/2)}),/mass\/radius/);
  assert.throws(() => classify(pack([[f32(4096.0005), 0, 0]])), /rebased local/);
  assert.throws(() => classify(new Float32Array((8193) * 4)), TypeError);
  assert.throws(() => classify(pack([[0, 0, 0], [1, 0, 0], [2, 0, 0]]), spec, 2), /pair budget/);
  assert.deepEqual([...classify(pack([[0, 0, 0], [1, 0, 0], [2, 0, 0]]), spec, 3)], [0, 1, 2]);
  assert.throws(() => classify(pack([[0, 0, 0]]), spec, -1), /pair budget/);
  assert.throws(() => classifyIsolatedLiquidComponents([0, 0, 0, 1], spec), TypeError);
});
