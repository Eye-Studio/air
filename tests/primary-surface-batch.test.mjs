import test from 'node:test';
import assert from 'node:assert/strict';
import { encodePrimarySurfaceBatch } from '../rhi/primary-surface-batch.mjs';

const inputs = () => ({ encoder: {}, sceneHitView: {}, depthView: {}, hitView: {},
  albedoView: {}, materialView: {}, viewport: { x: 257, y: 0, width: 257, height: 129 } });
const draw = () => ({ mesh: {}, frame: new Float32Array(104), material: { roughness: .4, emission: 0, reflectivity: .1 } });

test('batch shares one depth snapshot, preserves material inputs and clears once per eye', () => {
  const calls = [], owner = { encode(...args) { calls.push(args); } }, draws = [draw(), draw()];
  for (const x of [0, 257]) {
    const input = inputs(); input.viewport.x = x;
    encodePrimarySurfaceBatch(owner, draws, input);
    for (let i = 0; i < 2; i++) {
      const [encoder, mesh, options] = calls.at(-2 + i);
      assert.equal(encoder, input.encoder); assert.equal(mesh, draws[i].mesh);
      assert.equal(options.frame, draws[i].frame); assert.equal(options.primaryMaterial, draws[i].material);
      assert.equal(options.sceneHitView, input.sceneHitView); assert.equal(options.depthView, input.depthView);
      assert.equal(options.albedoView, input.albedoView); assert.equal(options.clearDepth, i === 0);
      assert.equal(options.viewport.x, x); assert.equal('colorView' in options, false);
    }
  }
});

test('malformed later draw rejects before first write, empty list performs no work', () => {
  const owner = { encode() { assert.fail('No partial malformed batch'); } };
  encodePrimarySurfaceBatch(owner, [], null);
  assert.throws(() => encodePrimarySurfaceBatch(owner, [draw(), {}], inputs()), /draw requires/);
  const input = inputs(); input.sceneHitView = input.hitView;
  assert.throws(() => encodePrimarySurfaceBatch(owner, [draw()], input), /Distinct/);
});
