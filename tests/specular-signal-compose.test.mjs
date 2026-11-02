import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createSpecularSignalCompose, packSpecularSignalCompose } from '../shaders/webgpu/specular-signal-compose.mjs';

const normal = createSpecularSignalCompose({ primaryWater: false });
const reference = createSpecularSignalCompose({ primaryWater: false, validationReference: true });

test('explicit dry capability and strict reference flag; deterministic immutable ABI', () => {
  for (const options of [undefined, {}, { primaryWater: true }, { primaryWater: 0 },
    { primaryWater: null }, { primaryWater: 'false' }])
    assert.throws(() => createSpecularSignalCompose(options), TypeError);
  for (const validationReference of [null, 0, 1, '', 'false', [], {}, new Boolean(false)])
    assert.throws(() => createSpecularSignalCompose({ primaryWater: false, validationReference }), TypeError);
  assert.deepEqual(normal, createSpecularSignalCompose({ primaryWater: false }));
  assert.deepEqual(normal.abi, { uniformBytes: 16, entryPoint: 'composeSpecularSignal',
    workgroupSize: [8, 8, 1], outputFormats: { composed: 'rgba16float', status: 'r32uint' },
    validationReference: false });
  assert.equal(reference.abi.validationReference, true);
  assert.equal(reference.abi.outputFormats.reference, 'rgba16float');
  for (const object of [normal, normal.abi, normal.abi.workgroupSize, normal.abi.outputFormats])
    assert.ok(Object.isFrozen(object));
});

test('16-byte little-endian origin/size snapshot allows full bounded range', () => {
  const options = { origin: [0x1234, 65534], size: [60875, 1] };
  const packed = packSpecularSignalCompose(options);
  assert.ok(packed instanceof Uint8Array);
  assert.equal(packed.byteLength, 16);
  assert.deepEqual([...packed], [0x34, 0x12, 0, 0, 254, 255, 0, 0, 203, 237, 0, 0, 1, 0, 0, 0]);
  const next = packSpecularSignalCompose(options);
  assert.notEqual(next.buffer, packed.buffer);
  options.origin[0] = 9;
  assert.equal(new DataView(packed.buffer).getUint32(0, true), 0x1234);
  assert.deepEqual([...new Uint32Array(packSpecularSignalCompose({ origin: [0, 0], size: [1, 1] }).buffer)], [0, 0, 1, 1]);
});

test('packing rejects sparse, fractional, coerced, negative, zero-size and overflowing inputs', () => {
  assert.throws(() => packSpecularSignalCompose(), RangeError);
  for (const field of ['origin', 'size']) {
    const minimum = field === 'size' ? 1 : 0;
    for (const value of [undefined, null, {}, '12', new Uint32Array([1, 2]), [], [1], [1, 2, 3],
      Array(2), [1, ,], [NaN, 1], [Infinity, 1], [-1, 1], [1.1, 1], ['1', 1],
      [true, 1], [65536, 1], [Number.MAX_SAFE_INTEGER + 1, 1], [minimum, -1]])
      assert.throws(() => packSpecularSignalCompose({ origin: [0, 0], size: [1, 1], [field]: value }), RangeError);
  }
  for (const size of [[0, 1], [1, 0]])
    assert.throws(() => packSpecularSignalCompose({ origin: [0, 0], size }), RangeError);
  for (const options of [{ origin: [65535, 0], size: [1, 1] },
    { origin: [0, 65534], size: [1, 2] }, { origin: [1, 0], size: [65535, 1] }])
    assert.throws(() => packSpecularSignalCompose(options), RangeError);
  assert.doesNotThrow(() => packSpecularSignalCompose({ origin: [0, 0], size: [65535, 65535] }));
});

test('bindings and optional reference are exact, with no graph or runtime dependencies', () => {
  for (const { code, abi } of [normal, reference]) {
    assert.deepEqual([...code.matchAll(/@group\((\d+)\) @binding\((\d+)\)/g)].map(m => [Number(m[1]), Number(m[2])]),
      Array.from({ length: abi.validationReference ? 9 : 8 }, (_, i) => [0, i]));
    assert.match(code, /struct ComposeParams \{ view:vec4u, \}/);
    assert.match(code, /var<uniform> params:ComposeParams/);
    for (const name of ['reconstructed', 'nativeSignal', 'baseSignal', 'canonical'])
      assert.ok(code.includes(`var ${name}:texture_2d<f32>;`));
    assert.match(code, /var repair:texture_2d<u32>/);
    assert.match(code, /var composed:texture_storage_2d<rgba16float,write>/);
    assert.match(code, /var status:texture_storage_2d<r32uint,write>/);
    assert.match(code, /@compute @workgroup_size\(8,8\)\s+fn composeSpecularSignal/);
    assert.doesNotMatch(code, /textureSample|sampler|tonemap|fresnel|attenuation|traceScene|import\s/i);
  }
  assert.doesNotMatch(normal.code, /\breference\b|canWriteReference/);
  assert.match(reference.code, /@binding\(8\) var reference:texture_storage_2d<rgba16float,write>/);
  assert.match(reference.code, /if\(canWriteReference\) \{ textureStore\(reference,pixel,original\); \}/);
  assert.ok(reference.code.indexOf('textureStore(reference') < reference.code.indexOf('let base='));
});

test('adversarial ownership/bounds guards precede loads and independently guard output writes', () => {
  for (const { code } of [normal, reference]) {
    const fence = code.indexOf('any(gid.xy >= params.view.zw)');
    assert.ok(fence >= 0 && fence < code.indexOf('textureLoad('));
    assert.match(code, /gid.z != 0u/);
    assert.match(code, /any\(params.view > vec4u\(65535u\)\)/);
    assert.match(code, /any\(params.view.zw == vec2u\(0u\)\)/);
    assert.match(code, /any\(params.view.xy\+params.view.zw > vec2u\(65535u\)\)/);
    assert.match(code, /let local=gid.xy;\s+let pixel=vec2i\(local\);\s+let scene=params.view.xy\+local;/);
    assert.match(code, /let hasCanonical=all\(scene < textureDimensions\(canonical,0\)\)/);
    assert.match(code, /var original=vec4f\(0\);\s+if\(hasCanonical\) \{ original=textureLoad\(canonical,vec2i\(scene\),0\); \}/);
    assert.match(code, /var result=original;\s+var state=3u;/);
    assert.match(code, /canWriteColor && canWriteStatus && hasCanonical && finite4\(original\)/);
    assert.match(code, /all\(local < textureDimensions\(baseSignal,0\)\)\) \{\s+let base=textureLoad\(baseSignal,pixel,0\)/);
    for (const name of ['composed', 'status']) {
      const flag = name === 'composed' ? 'canWriteColor' : 'canWriteStatus';
      assert.ok(code.includes(`let ${flag}=all(local < textureDimensions(${name}));`));
      assert.ok(code.includes(`if(${flag}) { textureStore(${name},pixel,`));
    }
    assert.equal([...code.matchAll(/textureLoad\(/g)].length, 5);
  }
  assert.match(reference.code, /&& canWriteReference/);
});

test('adversarial masks, alpha and nonfinite values cannot silently select another signal', () => {
  const { code } = normal;
  assert.match(code, /bitcast<vec4u>\(value\) & vec4u\(0x7f800000u\)/);
  assert.match(code, /!= vec4u\(0x7f800000u\)/);
  assert.match(code, /if\(finite4\(base\)\) \{\s+if\(base.a < 0.0\) \{\s+state=0u;/);
  assert.match(code, /else if\(base.a <= 1.0 && all\(local < textureDimensions\(repair,0\)\)\)/);
  assert.match(code, /if\(mask == 0u && all\(local < textureDimensions\(reconstructed,0\)\)\) \{\s+radiance=textureLoad\(reconstructed,pixel,0\);\s+selected=1u;\s+\} else if\(mask == 1u && all\(local < textureDimensions\(nativeSignal,0\)\)\) \{\s+radiance=textureLoad\(nativeSignal,pixel,0\);\s+selected=2u;/);
  assert.match(code, /if\(selected != 0u && radiance.a == 1.0 && finite4\(radiance\)\)/);
  assert.match(code, /let mixed=vec4f\(mix\(base.rgb,radiance.rgb,base.a\),original.a\);\s+if\(finite4\(mixed\) && all\(abs\(mixed.rgb\) <= vec3f\(65504.0\)\)\) \{\s+result=mixed;\s+state=selected;/);
  assert.equal([...code.matchAll(/result=/g)].length, 2);
  assert.doesNotMatch(code, /clamp\(|select\(|radiance.a\s*[<>]|original.a\s*=/);
});

test('finite canonical and half-float range gates preserve failure passthrough', () => {
  for (const { code } of [normal, reference]) {
    const canonicalGate = code.indexOf('hasCanonical && finite4(original)');
    assert.ok(canonicalGate >= 0 && canonicalGate < code.indexOf('state=0u;'));
    const mix = code.indexOf('let mixed=vec4f(mix(base.rgb,radiance.rgb,base.a),original.a);');
    const fit = code.indexOf('if(finite4(mixed) && all(abs(mixed.rgb) <= vec3f(65504.0)))');
    assert.ok(mix >= 0 && fit > mix && code.indexOf('state=selected;') > fit);
    assert.equal([...code.matchAll(/state=selected;/g)].length, 1);
    assert.match(code, /var result=original;\s+var state=3u;/);
    assert.doesNotMatch(code, /min\(|max\(|clamp\(/);
  }
});

for (const variant of [normal, reference]) {
  test(`actual Naga validates compose (validationReference=${variant.abi.validationReference})`, () => {
    const exe = fileURLToPath(new URL('../native/target/debug/wgsl-validate.exe', import.meta.url));
    const result = spawnSync(exe, [], { input: variant.code, encoding: 'utf8', timeout: 30000, windowsHide: true });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.match(result.stdout, /PASS Naga/);
  });
}
