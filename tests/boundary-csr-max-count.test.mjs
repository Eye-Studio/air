import test from 'node:test';
import assert from 'node:assert/strict';
import { validateBoundaryEnergyCsrResult } from './boundary-energy-csr-fixtures.mjs';

test('CSR counter translation preserves the logical pair count at65536 records', () => {
  const n = 65536, output = new Float32Array(n * 4);
  const fixture = { name: 'maximum-count-counter', total: n, expected: output,
    positions: output, expectFailure: false, offsets: new Uint32Array(n + 1) };
  fixture.offsets[n] = n;
  assert.doesNotThrow(() => validateBoundaryEnergyCsrResult(fixture, output, Uint32Array.of(0, n, n, n)));
  assert.throws(() => validateBoundaryEnergyCsrResult(fixture, output, Uint32Array.of(0, n, n - 1, n)), /incomplete CSR/);
});
