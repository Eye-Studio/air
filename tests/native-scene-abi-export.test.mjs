import test from 'node:test';
import assert from 'node:assert/strict';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { deriveSceneAbi, emitSceneAbiRust } from '../native/tools/scene-abi.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const assembleScript = join(root, 'native/tools/assemble-shaders.mjs');
const realGenerated = join(root, 'native/shaders/generated');

const SUPPORTED_WGSL = `
struct FrameUniforms {
  resolutionEyeTime: vec4f,
  prevCamRight: vec4f,
};
struct Sphere {
  centerRadius: vec4f,
  prevCenterPad: vec4f,
};
struct BoxPrim {
  centerHalfX: vec4f,
  matTypePad: vec4f,
};
struct LineLightPrim {
  p0Radius: vec4f,
  colorPad: vec4f,
};
`;

function snapshotGenerated() {
  if (!existsSync(realGenerated)) return null;
  const snapshot = {};
  function visit(directory, prefix = '') {
    for (const name of readdirSync(directory).sort()) {
      const path = join(directory, name);
      const key = prefix + name;
      const st = statSync(path);
      snapshot[key] = st.isDirectory()
        ? { dir: true, mtimeMs: st.mtimeMs }
        : {
          size: st.size,
          mtimeMs: st.mtimeMs,
          sha256: createHash('sha256').update(readFileSync(path)).digest('hex'),
        };
      if (st.isDirectory()) visit(path, `${key}/`);
    }
  }
  visit(realGenerated);
  return snapshot;
}

function assembleToTemp() {
  const outDir = mkdtempSync(join(tmpdir(), 'air-native-scene-abi-'));
  const before = snapshotGenerated();
  const result = spawnSync(process.execPath, [assembleScript, '--out-dir', outDir], {
    cwd: root,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 120000,
  });
  const after = snapshotGenerated();
  return { outDir, before, after, result };
}

test('deriveSceneAbi layouts supported vec4f structs', () => {
  const abi = deriveSceneAbi(SUPPORTED_WGSL);
  assert.deepEqual(abi.structs.FrameUniforms, {
    sizeBytes: 32,
    strideBytes: 32,
    members: [
      { name: 'resolutionEyeTime', type: 'vec4f', offsetBytes: 0 },
      { name: 'prevCamRight', type: 'vec4f', offsetBytes: 16 },
    ],
  });
  assert.equal(abi.structs.Sphere.sizeBytes, 32);
  assert.equal(abi.structs.BoxPrim.members[1].offsetBytes, 16);
  assert.equal(abi.structs.LineLightPrim.strideBytes, 32);
});

test('deriveSceneAbi tolerates comments and whitespace', () => {
  const wgsl = `
    struct FrameUniforms {
      // leading
      resolutionEyeTime : vec4f , // inline
      prevCamRight:vec4f /* mid */ ,
    };
    struct Sphere { centerRadius: vec4f, prevCenterPad: vec4f, };
    struct BoxPrim { centerHalfX: vec4f, matTypePad: vec4f };
    struct LineLightPrim {
      p0Radius: vec4f,
      colorPad: vec4f,
    };
  `;
  const abi = deriveSceneAbi(wgsl);
  assert.equal(abi.structs.FrameUniforms.members.length, 2);
  assert.equal(abi.structs.FrameUniforms.members[1].name, 'prevCamRight');
});

test('deriveSceneAbi fails closed on missing required structs', () => {
  assert.throws(
    () => deriveSceneAbi('struct FrameUniforms { a: vec4f, }; struct Sphere { a: vec4f, };'),
    /Missing required struct/,
  );
});

test('deriveSceneAbi fails closed on duplicate structs or members', () => {
  assert.throws(
    () => deriveSceneAbi(`${SUPPORTED_WGSL}\nstruct Sphere { x: vec4f, };`),
    /Duplicate struct/,
  );
  const dupMember = SUPPORTED_WGSL.replace(
    'centerRadius: vec4f,',
    'centerRadius: vec4f, centerRadius: vec4f,',
  );
  assert.throws(() => deriveSceneAbi(dupMember), /Duplicate member/);
});

test('deriveSceneAbi fails closed on unsupported member types', () => {
  const bad = SUPPORTED_WGSL.replace('prevCenterPad: vec4f', 'prevCenterPad: f32');
  assert.throws(() => deriveSceneAbi(bad), /Unsupported member type/);
});

test('WGSL nested comments and token-separating comments preserve declarations',()=>{
  const annotated=SUPPORTED_WGSL.replace('struct Sphere', 'struct/* outer /* nested } */ tail */Sphere');
  assert.deepEqual(deriveSceneAbi(annotated),deriveSceneAbi(SUPPORTED_WGSL));
  assert.throws(()=>deriveSceneAbi('/* unclosed '+SUPPORTED_WGSL),/Unterminated/);
  for(const invalid of [null,{},42,''])assert.throws(()=>deriveSceneAbi(invalid),/nonempty string/);
});

test('Rust emission rejects malformed layout and generated symbol collisions',()=>{
  for(const fields of ['fooBar:vec4f,foo_bar:vec4f,','sizeBytes:vec4f,']) {
    const changed=SUPPORTED_WGSL.replace('centerRadius: vec4f,',fields);
    assert.throws(()=>emitSceneAbiRust(deriveSceneAbi(changed)),/symbol collision/);
  }
  const bad=deriveSceneAbi(SUPPORTED_WGSL);bad.structs.Sphere.members[0].offsetBytes=4;
  assert.throws(()=>emitSceneAbiRust(bad),/Invalid derived ABI/);
});

test('emitSceneAbiRust emits modules, sizes and float member offsets', () => {
  const abi = deriveSceneAbi(SUPPORTED_WGSL);
  const rust = emitSceneAbiRust(abi);
  assert.match(rust, /^\/\/ Generated from shared WGSL\./m);
  assert.match(rust, /pub mod frame_uniforms \{/);
  assert.match(rust, /pub mod sphere \{/);
  assert.match(rust, /pub mod box_prim \{/);
  assert.match(rust, /pub mod line_light_prim \{/);
  assert.match(rust, /pub const SIZE_BYTES: usize = 32;/);
  assert.match(rust, /pub const STRIDE_BYTES: usize = 32;/);
  assert.match(rust, /pub const FLOATS: usize = 8;/);
  assert.match(rust, /pub const PREV_CAM_RIGHT: usize = 4;/);
  assert.match(rust, /pub const P0_RADIUS: usize = 0;/);
  assert.match(rust, /pub const MAT_TYPE_PAD: usize = 4;/);
});

test('browser uniform packing keeps bmng cross-level ABI slots zero unless overridden', () => {
  const uniformsPath = join(root, 'rhi/webgpu-uniforms.js');
  const source = readFileSync(uniformsPath, 'utf8');
  assert.match(source, /frame\.bmngTerrainBlend \?\? \[0, 0, 0, 0\]/);
  assert.match(source, /frame\.bmngTerrainSecondaryBounds \?\? \[0, 0, 0, 0\]/);
  assert.match(source, /uniformData\[128/);
  assert.doesNotMatch(source, /AIR_NATIVE_BMNG_CROSS_LEVEL_BLEND/);
});

test('browser packEyeProjectionTangents mirrors presentation order and zero sentinel', () => {
  const uniformsPath = join(root, 'rhi/webgpu-uniforms.js');
  const source = readFileSync(uniformsPath, 'utf8');
  assert.match(source, /function packEyeProjectionTangents/);
  assert.match(source, /uniformData\[124\]/);
  assert.match(source, /left, right, down, up/);
  const pack = (projection) => (projection == null
    ? [0, 0, 0, 0]
    : [projection.left, projection.right, projection.down, projection.up]);
  assert.deepEqual(pack(null), [0, 0, 0, 0]);
  assert.deepEqual(pack({ left: -1, right: 2, down: -3, up: 4 }), [-1, 2, -3, 4]);
});

test('proPrimaryRayDirection helper is wired into primary-ray entry points', () => {
  const gbuf = readFileSync(join(root, 'shaders/webgpu/ray-pro-gbuffer.js'), 'utf8');
  const sample = readFileSync(join(root, 'shaders/webgpu/ray-pro-sample.js'), 'utf8');
  assert.match(gbuf, /fn proPrimaryRayDirection\(baseUv: vec2f\)/);
  assert.match(gbuf, /let rdIdeal = proPrimaryRayDirection\(baseUv\)/);
  assert.match(sample, /let rdIdeal = proPrimaryRayDirection\(uv\)/);
});

test('assemble --out-dir exports ray-scene-abi without mutating real generated/', () => {
  const { outDir, before, after, result } = assembleToTemp();
  try {
    assert.equal(result.status, 0, `${result.stderr || ''}${result.stdout || ''}`);
    assert.deepEqual(after, before, 'real native/shaders/generated must stay untouched');

    const jsonPath = join(outDir, 'ray-scene-abi.json');
    const rustPath = join(outDir, 'ray-scene-abi.rs');
    assert.ok(existsSync(jsonPath), 'ray-scene-abi.json');
    assert.ok(existsSync(rustPath), 'ray-scene-abi.rs');

    const abi = JSON.parse(readFileSync(jsonPath, 'utf8'));
    assert.equal(abi.structs.FrameUniforms.sizeBytes, 544);
    assert.equal(abi.structs.FrameUniforms.strideBytes, 544);
    assert.equal(abi.structs.FrameUniforms.members.length, 34);
    assert.equal(abi.structs.Sphere.sizeBytes, 64);
    assert.equal(abi.structs.Sphere.members.length, 4);
    assert.equal(abi.structs.BoxPrim.sizeBytes, 96);
    assert.equal(abi.structs.BoxPrim.members.length, 6);
    assert.equal(abi.structs.LineLightPrim.sizeBytes, 48);
    assert.equal(abi.structs.LineLightPrim.members.length, 3);

    const prevCamRight = abi.structs.FrameUniforms.members.find((m) => m.name === 'prevCamRight');
    assert.ok(prevCamRight);
    assert.equal(prevCamRight.offsetBytes, 464);
    assert.equal(abi.structs.Sphere.members[3].name, 'prevCenterPad');
    assert.equal(abi.structs.Sphere.members[3].offsetBytes, 48);

    const fromWgsl = deriveSceneAbi(readFileSync(join(outDir, 'ray.wgsl'), 'utf8'));
    assert.deepEqual(abi, fromWgsl);
    assert.equal(readFileSync(rustPath, 'utf8'), emitSceneAbiRust(fromWgsl));

    const rust = readFileSync(rustPath, 'utf8');
    assert.match(rust, /pub mod frame_uniforms \{/);
    assert.match(rust, /pub const SIZE_BYTES: usize = 544;/);
    assert.match(rust, /pub const FLOATS: usize = 136;/);
    const eyeTangents = abi.structs.FrameUniforms.members.find((m) => m.name === 'eyeProjectionTangents');
    assert.ok(eyeTangents);
    assert.equal(eyeTangents.offsetBytes, 496);
    const bmngBlend = abi.structs.FrameUniforms.members.find((m) => m.name === 'bmngTerrainBlend');
    assert.ok(bmngBlend);
    assert.equal(bmngBlend.offsetBytes, 512);
    const bmngSecondary = abi.structs.FrameUniforms.members.find(
      (m) => m.name === 'bmngTerrainSecondaryBounds',
    );
    assert.ok(bmngSecondary);
    assert.equal(bmngSecondary.offsetBytes, 528);
    assert.match(rust, /pub const PREV_CAM_RIGHT: usize = 116;/);
    assert.match(rust, /pub mod sphere \{[\s\S]*pub const SIZE_BYTES: usize = 64;/);
    assert.match(rust, /pub mod box_prim \{[\s\S]*pub const SIZE_BYTES: usize = 96;/);
    assert.match(rust, /pub mod line_light_prim \{[\s\S]*pub const SIZE_BYTES: usize = 48;/);
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
});
