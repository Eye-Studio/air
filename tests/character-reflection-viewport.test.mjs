import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

test('shared character reflection maps eye UVs into its framebuffer region', () => {
  const context = { window: {} };
  for (const path of ['shaders/webgpu/ray-header.js', 'shaders/webgpu/character.js']) {
    vm.runInNewContext(readFileSync(new URL('../' + path, import.meta.url), 'utf8'), context);
  }
  const shader = context.window.EngineCharacterShaders.surface;
  assert.match(shader, /fn characterReflectionFramebufferUv/);
  assert.match(shader, /let lo = origin \+ vec2f\(0\.5\)/);
  assert.match(shader, /extent - vec2f\(0\.5\)/);
  assert.match(shader, /clamp\(origin \+ eyeUv \* extent, lo, hi\) \/ textureSize/);
  assert.match(shader, /u\.coverageParams\.yz, u\.motionParams\.xy, vec2f\(textureDimensions\(sceneColor\)\)/);
  assert.doesNotMatch(shader, /let clampedReflUV = clamp\(sceneUV/);
  // The existing 512-byte ABI is unchanged; native mono reserves a zero origin.
  assert.match(shader, /motionParams: vec4f,\s*\/\/[^\n]*\n\s*coverageParams: vec4f,\s*};/);
});
