import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const root = fileURLToPath(new URL('../../', import.meta.url));
const wasmMode = process.argv[2] === '--wasm';
const executable = resolve(process.argv[wasmMode ? 3 : 2]);
const referenceRoot = resolve(process.argv[wasmMode ? 4 : 3] || root);
const wasm = wasmMode ? createRequire(import.meta.url)(executable) : null;
const context = vm.createContext({ window: {} });
vm.runInContext(readFileSync(resolve(referenceRoot, 'engine/physics/ring-shell.js'), 'utf8'), context);
const api = context.window.EngineRingShell;
assert.equal(typeof api.tessellateRingShellMesh, 'function', 'reference must have the accepted JS welded mesh');
const R = 6571000, angle = 0.3;
const first = Math.floor(angle * R / api.arcCellLength(R));
const inputs = [
  [1000, 3, -997, 0, -2, 0, 0],
  [R, 25, -R + 24, 0, -50, 0, 1],
  [R, 125, -R + 124, 0, -50, 0, 1],
  [R, 125, -R * Math.cos(angle) + 120, 0, -R * Math.sin(angle), first, first + 1],
  [R, 125, -R + 124, 0, 0, -2, 1],
];
let positions = 0, indices = 0, maxError = 0;
for (const input of inputs) {
  const [majorRadius,tubeRadius,x,y,z,i0,i1] = input;
  const reference = api.tessellateRingShellMesh({majorRadius,tubeRadius,center:{x,y,z}}, {i0,i1}, {x:0,y:0,z:0});
  let np, ni, readPosition, readIndex;
  if (wasm) {
    const mesh = new wasm.OrbitalShellMesh(...input);
    let p, indices;
    try { p = mesh.positions(); indices = mesh.indices(); } finally { mesh.free(); }
    np = p.length; ni = indices.length;
    readPosition = i => p[i]; readIndex = i => indices[i];
  } else {
    const bytes = execFileSync(executable, input.map(String), { maxBuffer: 32 * 1024 * 1024 });
    np = Number(bytes.readBigUInt64LE(0)); ni = Number(bytes.readBigUInt64LE(8));
    assert.equal(bytes.length, 16 + np * 8 + ni * 4);
    readPosition = i => bytes.readDoubleLE(16 + i * 8);
    readIndex = i => bytes.readUInt32LE(16 + np * 8 + i * 4);
  }
  assert.equal(np, reference.positions.length);
  assert.equal(ni, reference.indices.length);
  for (let i = 0; i < np; i++) {
    const actual = readPosition(i);
    const error = Math.abs(actual - reference.positions[i]);
    assert.ok(Number.isFinite(actual) && error < 0.000001, `coordinate ${i}: ${actual} vs ${reference.positions[i]}`);
    maxError = Math.max(maxError, error);
  }
  for (let i = 0; i < ni; i++) assert.equal(readIndex(i), reference.indices[i]);
  positions += np; indices += ni;
}
console.log(JSON.stringify({ backend: wasmMode ? 'wasm' : 'native', cases: inputs.length, positions, indices, maxError, scope: 'shared Rust core versus accepted JS mesh; not Jolt/scene acceptance' }));
