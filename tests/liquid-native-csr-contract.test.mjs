import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const probe = readFileSync(new URL('../native/src/bin/liquid-surface-tension-probe.rs', import.meta.url), 'utf8');

test('native surface-tension probe admits optional CSR JSON without a second kernel', () => {
  assert.match(probe, /csr_offsets:\s*Option<Vec<u32>>/);
  assert.match(probe, /csr_neighbors:\s*Option<Vec<u32>>/);
  assert.match(probe, /alias = "csr_offsets"/);
  assert.match(probe, /alias = "csr_neighbors"/);
  assert.match(probe, /csr offsets and neighbors are both-or-neither/);
  assert.match(probe, /CSR mode only for params16 ABI boundary shader/);
  assert.match(probe, /binding_count = if csr_mode \{ 9u32 \} else \{ 7 \}/);
  assert.match(probe, /max_particles = if csr_mode \{ 65536u32 \} else \{ 512 \}/);
  assert.match(probe, /read_only: binding == 1 \|\| binding == 6 \|\| binding >= 7/);
  assert.match(probe, /else if binding >= 7 \{ 4 \} else \{ 16 \}/);
  assert.match(probe, /if neighbors\.is_empty\(\) \{ neighbors\.push\(0\); \}/);
  assert.match(probe, /neighbors\.len\(\) <= 16_000_000/);
  assert.match(probe, /offsets\.len\(\) <= max_particles as usize \+ 1/);
  assert.match(probe, /"mode"\] = serde_json::json!\("csr"\)/);
  assert.match(probe, /json!\(\{ "name": case\.name, "actual": actual, "status": flags \}\)/);
  assert.match(probe, /std::fs::read_to_string\(&args\[1]\)/);
  assert.doesNotMatch(probe, /fn shape\(|forcePrefactor|assembleBoundaryEnergyCsr|sawSelf/);
  assert.doesNotMatch(probe, /j <= previous|offsets\[0\] != 0|missing-self|duplicate-neighbor/);
  assert.doesNotMatch(probe, /offsets\.len\(\)\s*==\s*|neighbors\.sort|unique ids/);
  assert.match(probe, /matches!\(uniform_words, 8 \| 12 \| 16\)/);
  assert.match(probe, /clearSurfaceTension.*densitySurfaceTension.*forceSurfaceTension.*publishSurfaceTension/s);
});
