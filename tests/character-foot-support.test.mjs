import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../engine/character/index.js', import.meta.url), 'utf8');
const functionSource = source.match(/function snapModelMatrixFeetUpOnly\([\s\S]*?\r?\n\}/)?.[0];
assert.ok(functionSource);
const snap = vm.runInNewContext(`${functionSource}; snapModelMatrixFeetUpOnly`);

function reference(m, p, target, up) {
  let min = Infinity;
  for (let o = 0; o < p.length; o += 3) {
    const x = m[0]*p[o] + m[4]*p[o+1] + m[8]*p[o+2] + m[12];
    const y = m[1]*p[o] + m[5]*p[o+1] + m[9]*p[o+2] + m[13];
    const z = m[2]*p[o] + m[6]*p[o+1] + m[10]*p[o+2] + m[14];
    min = Math.min(min, x*up.x + y*up.y + z*up.z);
  }
  const delta = target - min;
  if (!Number.isFinite(min) || delta <= 0) return;
  m[12] += up.x*delta;
  m[13] += up.y*delta;
  m[14] += up.z*delta;
}

test('allocation-free foot support matches world-point projection on tilted surfaces', () => {
  const positions = Float32Array.from({ length: 3000 }, (_, i) => Math.sin(i * 1.37) * 2);
  for (const up of [{x:0,y:1,z:0}, {x:0.6,y:0.8,z:0}, {x:0,y:0,z:-1}]) {
    for (const target of [-100, 0, 10]) {
      const m = [0.7,0.1,-0.2,0, -0.4,1.1,0.3,0, 0.2,-0.1,0.8,0, 3,2,-5,1];
      const expected = [...m];
      reference(expected, positions, target, up);
      snap(m, positions, positions.length / 3, target, up);
      for (let j = 0; j < 16; j++) assert.ok(Math.abs(m[j]-expected[j]) < 1e-12);
    }
  }
});

test('foot support retains no-downward-snap and invalid-mesh guards', () => {
  for (const p of [new Float32Array(), new Float32Array([NaN,0,0]), new Float32Array([0,2,0])]) {
    const m = [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1];
    const expected = [...m];
    snap(m, p, p.length / 3, 1, {x:0,y:1,z:0});
    assert.deepEqual(m, expected);
  }
});
