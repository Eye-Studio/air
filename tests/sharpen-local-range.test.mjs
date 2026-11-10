import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const context = { window: {} };
vm.runInNewContext(
  readFileSync(new URL('../shaders/webgpu/post.js', import.meta.url), 'utf8'),
  context,
);
const { createPostWGSL } = context.window.EngineShaderChunks.webgpuPost;
const wgsl = createPostWGSL('rgba16float').replace(/\/\/[^\n]*/g, '');
const guard = 'if (post.coveragePhase != 1.0 && post.mode > 0.5 && post.sharpness > 0.001) {';
const start = wgsl.indexOf(guard);
assert.notEqual(start, -1, 'actual post factory must expose the presentation sharpen guard');
const end = wgsl.indexOf('\n  }', start);
assert.ok(end > start, 'sharpen block must terminate');
const sharpen = wgsl.slice(start, end);
const compact = text => text.replace(/\s+/g, '');

// Independent CPU formula control, not a WGSL interpreter or GPU acceptance test.
function unsharp(center, neighbors, strength = 0.35) {
  const blur = neighbors.reduce((sum, value) => sum + value, 0) * 0.25;
  return center + (center - blur) * strength * 1.35;
}

function bounded(center, neighbors, strength = 0.35) {
  const low = Math.max(0, Math.min(center, ...neighbors));
  const high = Math.max(0, Math.max(center, ...neighbors));
  return Math.min(high, Math.max(low, unsharp(center, neighbors, strength)));
}

function close(actual, expected) {
  assert.ok(Math.abs(actual - expected) <= 1e-12 * Math.max(1, Math.abs(expected)),
    `${actual} should equal ${expected}`);
}

test('actual WGSL retains the four axial unsharp taps and local HDR clamp', () => {
  const code = compact(sharpen);
  for (const [name, x, y] of [
    ['left', -1, 0], ['right', 1, 0], ['up', 0, -1], ['down', 0, 1],
  ]) {
    assert.ok(code.includes(`let${name}=loadClamped(p+vec2i(${x},${y})).rgb;`), name);
  }
  assert.ok(code.includes('letblur=(left+right+up+down)*0.25;'));
  assert.ok(code.includes('letlocalMin=min(color,min(min(left,right),min(up,down)));'));
  assert.ok(code.includes('letlocalMax=max(color,max(max(left,right),max(up,down)));'));
  assert.ok(code.includes('color=clamp(color+(color-blur)*post.sharpness*1.35,'
    + 'max(localMin,vec3f(0.0)),max(localMax,vec3f(0.0)));'));
  assert.doesNotMatch(sharpen, /vec3f\(1(?:\.0)?\)/, 'no display-white ceiling');
  assert.ok(sharpen.indexOf('let localMin') < sharpen.indexOf('color = clamp'));
  assert.ok(sharpen.indexOf('let localMax') < sharpen.indexOf('color = clamp'));
});

test('sharpen remains after optical filtering and before linear history accumulation', () => {
  const main = wgsl.slice(wgsl.indexOf('fn postMain('));
  const stages = [
    'var color = center.rgb;',
    'let denoised = pathDenoiseColor(',
    'color = mix(color, filtered / max(weight, 0.001), 0.22);',
    'let shutter = velocityMotionBlur(',
    guard,
    'let current = vec4f(color, historyEligibility);',
    'outColor = vec4f(mix(history.rgb, current.rgb, alpha), current.a);',
    'textureStore(outputTex, p, outColor);',
  ];
  let previous = -1;
  for (const stage of stages) {
    const position = main.indexOf(stage, previous + 1);
    assert.ok(position > previous, `missing or reordered stage: ${stage}`);
    previous = position;
  }
  assert.doesNotMatch(main, /\bdisplayTransfer\s*\(/);
});

test('local bounds reuse existing taps without new bindings or texture loads', () => {
  const declarations = [...wgsl.matchAll(/@group\((\d+)\)\s*@binding\((\d+)\)\s*([^;]+);/g)]
    .map(([, group, binding, declaration]) => [Number(group), Number(binding), compact(declaration)]);
  assert.deepEqual(declarations, [
    [0, 0, 'varsourceTex:texture_2d<f32>'],
    [0, 1, 'varoutputTex:texture_storage_2d<rgba16float,write>'],
    [0, 2, 'var<uniform>post:PostUniforms'],
    [0, 3, 'varpreviousTex:texture_2d<f32>'],
    [0, 4, 'varaccumTex:texture_2d<f32>'],
    [0, 5, 'varfocusTex:texture_2d<f32>'],
    [0, 6, 'varvelTileTex:texture_2d<f32>'],
    [0, 7, 'varvelTileAltTex:texture_2d<f32>'],
  ]);
  assert.equal([...wgsl.matchAll(/\btextureLoad\s*\(/g)].length, 6);
  assert.equal([...sharpen.matchAll(/\bloadClamped\s*\(/g)].length, 4);
  assert.deepEqual([...sharpen.matchAll(/\b([A-Za-z_]\w*)\s*\(/g)]
    .map(([, name]) => name).filter(name => !['if', 'loadClamped', 'vec2i', 'vec3f', 'min', 'max', 'clamp'].includes(name)), []);
  assert.match(wgsl, /fn loadClamped\(p: vec2i\) -> vec4f\s*\{\s*return textureLoad\(sourceTex, clampToView\(p\), 0\);/);
});

test('default-strength bright-source outskirts reject the old black undershoot', () => {
  for (const bright of [4, 16, 64]) {
    const center = 0.1;
    const neighbors = [bright, 0.1, 0.1, 0.1];
    const oldRaw = unsharp(center, neighbors);
    assert.ok(oldRaw < 0, `bright source ${bright} must trigger the negative control`);
    assert.equal(Math.max(0, oldRaw), 0, 'old nonnegative output becomes a black ring');
    assert.equal(bounded(center, neighbors), center, 'local background floor is retained');
  }
});

test('finite HDR values retain highlights, including center-only extrema', () => {
  for (const center of [1, 2, 16, 65504]) {
    const result = bounded(center, Array(4).fill(center * 0.5));
    assert.ok(Number.isFinite(result));
    assert.equal(result, center, 'center must participate in the local maximum');
  }
  const neighbors = [2, 6, 3, 3];
  close(bounded(4, neighbors), unsharp(4, neighbors));
  assert.ok(bounded(4, neighbors) > 4, 'HDR detail still sharpens above display white');
  assert.equal(bounded(2, [8, 8, 8, 8]), 2, 'center participates in the local minimum');
  // RGB channels have independent bounds, not a luminance or shared-channel range.
  assert.deepEqual([16, 0.2, 2].map((c, channel) =>
    bounded(c, [[8, 0.4, 1], [8, 0.4, 1], [8, 0.4, 1], [8, 0.4, 1]]
      .map(rgb => rgb[channel]))), [16, 0.2, 2]);
});

test('flat fields and two-dimensional linear ramps are unchanged', () => {
  for (const center of [0, 0.125, 0.5, 1, 16, 65504]) {
    close(bounded(center, Array(4).fill(center)), center);
  }
  for (const [center, dx, dy] of [[0.5, 0.125, 0.25], [4, 1, 2], [16, 4, 8]]) {
    close(bounded(center, [center - dx, center + dx, center - dy, center + dy]), center);
  }
});

test('midtone detail still sharpens when the unsharp result is inside local bounds', () => {
  for (const [center, neighbors, direction] of [
    [0.5, [0.3, 0.7, 0.4, 0.4], 1],
    [0.5, [0.3, 0.7, 0.6, 0.6], -1],
  ]) {
    const raw = unsharp(center, neighbors);
    assert.ok(raw > Math.min(center, ...neighbors) && raw < Math.max(center, ...neighbors));
    close(bounded(center, neighbors), raw);
    assert.ok((bounded(center, neighbors) - center) * direction > 0);
  }
});
