import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assembleBoundaryEnergyCsr } from '../engine/water/boundary-energy-csr-source.mjs';
import { assembleWeightedBoundaryEnergyCsr } from '../engine/water/boundary-energy-weighted-source.mjs';
import { specializeDynamicBoundaryEnergy, specializeDynamicBoundaryKick } from '../engine/water/boundary-dynamic-count-source.mjs';
const energy=readFileSync(new URL('../shaders/compute/liquid-surface-energy-boundary.wgsl',import.meta.url),'utf8'),
  kick=readFileSync(new URL('../shaders/compute/liquid-boundary-kick.wgsl',import.meta.url),'utf8');
test('dynamic counts specialize only offsets active-prefix lengths, preserving physical formulas',()=>{
  for(const assemble of [assembleBoundaryEnergyCsr,assembleWeightedBoundaryEnergyCsr]){
    const base=assemble(energy), dynamic=specializeDynamicBoundaryEnergy(base);
    assert.ok(base.includes('arrayLength(&offsets) != n + 1u'));
    assert.ok(dynamic.includes('arrayLength(&offsets) < n + 1u'));
    for(const name of ['shape','shapeDerivative','pairWeight']){
      const pattern=new RegExp(`fn ${name}\\([\\s\\S]*?\n}`);
      assert.equal(dynamic.match(pattern)[0],base.match(pattern)[0]);
    }
    assert.throws(()=>specializeDynamicBoundaryEnergy(dynamic),/already/);
    assert.throws(()=>specializeDynamicBoundaryEnergy(base.replace('arrayLength(&offsets) != n + 1u','changed')),/anchor/);
  }
  assert.ok(specializeDynamicBoundaryKick(kick).includes('arrayLength(&offsets) > 65537u'));
  assert.throws(()=>specializeDynamicBoundaryKick(specializeDynamicBoundaryKick(kick)),/already/);
});
