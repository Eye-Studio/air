import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { createLabSparseGather } from '../tools/dof-lab-reconstruction-gpu.mjs';

test('Lab baseline retains literal ordinary sparse gather and shared CoC bodies', async () => {
  const h = await loadRayTransport('glass'), source = createLabSparseGather(h);
  for (const name of ['proDepthAt', 'proClampPixel', 'proGatherSample', 'proScreenDofColor'])
    assert.equal(h.builder.functionRange(source, name).text,
      h.builder.functionRange(h.ray.createRayFinishDofWGSL(), name).text);
  for (const name of ['thinLensCocRadius', 'proCocPixels'])
    assert.equal(h.builder.functionRange(source, name).text,
      h.builder.functionRange(h.ray.createRayFocusMetadataWGSL(), name).text);
  assert.match(source, /textureStore\(gatherOutput,p,vec4f\(value,textureLoad\(sourceColor,p,0\)\.a\)\)/);
});
