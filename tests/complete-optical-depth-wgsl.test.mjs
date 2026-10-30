import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createOpticalDepthProducerWGSL, createOpticalDepthConsumerWGSL,
  OPTICAL_DEPTH_MODEL_VERSION } from '../shaders/webgpu/atmosphere-optical-depth.mjs';
import { COMPLETE_OPTICAL_DEPTH_QUERY_ENTRY } from '../tools/candidates/complete-optical-depth-query.mjs';

test('complete smooth consumer contains no integration/fallback loop, density exp or world geometry query', () => {
  const source = createOpticalDepthConsumerWGSL().replace(/\/\/[^\n]*/g, '');
  assert.equal(OPTICAL_DEPTH_MODEL_VERSION, 3);
  assert.doesNotMatch(source, /\b(for|loop|while)\s*\(|\bexp\s*\(|intersectGravity|globalRelief|referenceDepth/);
  assert.equal((source.match(/textureLoad\(/g) || []).length, 4);
  assert.match(source, /if \(h < 0\.0\)/);
  assert.match(source, /if \(h > H\)/);
  assert.match(source, /2\.0 \* odExteriorLookup\(model, 0\.0, surfaceMu\) \+ 2\.0 \* root/);
  assert.doesNotMatch(source, /textureSample|sampler/);
});

test('producer retains the density floor and stable rationalized altitudes; independent entrypoint', () => {
  const source = createOpticalDepthProducerWGSL();
  assert.match(source, /exp\(-max\(altitude, 0\.0\) \/ model.params.z\)/);
  assert.match(source, /let c = \(H - h\) \* \(2\.0 \* R \+ H \+ h\)/);
  assert.match(source, /@workgroup_size\(8, 8\)/);
  assert.doesNotMatch(source, /odCompleteDepth|textureLoad|@binding\(2\)/);
});

test('explicit scene bindings are bounded and separate, with no assumed fused operation', () => {
  const source = createOpticalDepthConsumerWGSL({ group: 0, modelBinding: 23, textureBinding: 22 });
  assert.match(source, /@group\(0\) @binding\(23\) var<uniform> odModel/);
  assert.match(source, /@group\(0\) @binding\(22\) var odTexture/);
  assert.match(source, /bitcast<u32>\(a\) & 0xfffff000u/);
  assert.match(source, /let discriminant = odTopDiscriminant\(model, h, mu\)/);
  assert.doesNotMatch(source.replace(/\/\/[^\n]*/g, ''), /\bfma\s*\(/);
  for (const options of [{ group: -1 }, { group: 4 }, { modelBinding: 32 },
    { textureBinding: 1.5 }, { modelBinding: '23' }, { modelBinding: 1, textureBinding: 1 }])
    assert.throws(() => createOpticalDepthConsumerWGSL(options), /bindings/);
});

test('new model is not silently enabled by ordinary browser or native assembly', () => {
  for (const path of ['../index.html', '../native/tools/assemble-shaders.mjs', '../shaders/webgpu/ray-pass-manifest.js']) {
    assert.doesNotMatch(readFileSync(new URL(path, import.meta.url), 'utf8'), /atmosphere-optical-depth\.mjs|odCompleteDepth/);
  }
});

test('actual Naga validates separate producer and loop-free consumer with physical transmission outputs', {
  skip: !process.env.AIR_WGSL_VALIDATOR && 'AIR_WGSL_VALIDATOR required',
}, () => {
  for (const source of [createOpticalDepthProducerWGSL(), createOpticalDepthConsumerWGSL() + COMPLETE_OPTICAL_DEPTH_QUERY_ENTRY]) {
    const result = spawnSync(process.env.AIR_WGSL_VALIDATOR, [], {
      input: source, encoding: 'utf8', windowsHide: true, timeout: 30000,
    });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stdout + result.stderr);
  }
});
