import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import vm from 'node:vm';
import { createCharacterShadowBvh } from '../engine/character/shadow-bvh.mjs';
import { createCharacterShadowGpuPlan } from '../engine/character/shadow-gpu-plan.mjs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const bytes = data => Buffer.from(data.buffer, data.byteOffset, data.byteLength);

function harness() {
  const writes = [];
  const disabled = new Float32Array(4);
  const window = {
    EngineTerrainGpuPacket: {
      CAPACITY_BYTES: 16, pack: () => disabled, packDisabled: () => disabled,
      createUploadState: () => ({
        update(_patch, _origin, _revision, upload) { upload(disabled); },
        stats: () => ({}),
      }),
    },
    EngineWaterGpuPacket: {
      CAPACITY_BYTES: 16, pack: () => disabled, packDisabled: () => disabled,
    },
  };
  const device = {
    createBuffer: descriptor => ({ ...descriptor, destroy() {} }),
    queue: {
      writeBuffer(buffer, offset, data) {
        assert.ok(offset >= 0 && offset + data.byteLength <= buffer.size);
        writes.push({ buffer, offset, data: data.slice() });
      },
    },
  };
  const context = vm.createContext({ window, Float32Array,
    GPUBufferUsage: { STORAGE: 128, COPY_DST: 8 } });
  for (const path of ['../engine/character/ray-lod.js',
    '../rhi/webgpu-scene-buffers.js', '../rhi/webgpu-uniforms.js']) {
    vm.runInContext(read(path), context, { filename: path });
  }
  const api = window.EngineWebGPUSceneBuffers.createWebGPUSceneBuffers(device,
    { maxSpheres: 1, maxBoxes: 1, maxLineLights: 1 });
  const triCapacity = window.EngineCharacterRayLod.MAX_TRIS * 16;
  const shadowBase = triCapacity + 24 * 8;
  function capture(scene, plan = null) {
    writes.length = 0;
    const color = { r: 1, g: 1, b: 1 }, point = { x: 0, y: 0, z: 0 };
    const frame = { characterInRayScene: false, lightColor: color,
      playerLightPos: point, playerLightColor: color, sunDir: point,
      atmosphereColor: color, characterShadow: { center: point, radius: 0.5 } };
    api.setScene(frame, { sphereCount: 0, renderOrigin: [0, 0, 0], ...scene }, plan);
    const uniformData = new Float32Array(124);
    window.EngineWebGPUUniforms.writeWebGPUUniforms({
      device, frame, uniformData, buffer: { size: uniformData.byteLength },
      view: { camPos: point, bodyCenter: point }, terrainTileUniform: disabled,
      viewCameraBasis: () => ({ forward: point, right: point, up: point }),
    });
    return { frame, uniformData, uploads: writes.filter(w => w.buffer === api.characterBuffer),
      otherUploads: writes.filter(w => w.buffer !== api.characterBuffer).slice(0, -1) };
  }
  return { api, capture, triCapacity, shadowBase };
}

function fullGeometry() {
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0,
    2, 0, 1, 3, 0, 1, 2, 1, 1]);
  const indices = new Uint32Array([0, 1, 2, 3, 4, 5]);
  const packet = createCharacterShadowBvh(positions, indices);
  packet.refit(positions, new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
    new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]));
  return { packet, plan: createCharacterShadowGpuPlan(packet, indices, 6) };
}

for (const mode of ['CPU', 'GPU']) {
  test(`${mode} full shadow packet is independent of legacy ray subset presence`, () => {
    const { api, capture, triCapacity, shadowBase } = harness();
    const { packet, plan } = fullGeometry();
    const fullBefore = Buffer.from(bytes(packet.data));
    const outputBefore = api.getCharacterShadowRefitOutput();
    const subset = { triCount: 1, data: Float32Array.from({ length: 16 }, (_, i) => i + 1) };
    const scene = { characterShadowCapsules: { count: 1, data: new Float32Array(8).fill(7) },
      characterShadowBvh: mode === 'CPU' ? packet : null };
    const run = characterTris => capture({ ...scene, characterTris }, mode === 'GPU' ? plan : null);
    const present = run(subset);
    const absent = run(null);
    const restored = run(subset);
    for (const result of [present, absent, restored]) {
      assert.equal(result.frame.characterCapsuleCount, -packet.nodeCount);
      assert.equal(result.frame.characterCapsuleOffset, shadowBase + packet.triangleOffset);
      assert.equal(result.uniformData[83], 0, 'ordinary primary ray visibility remains disabled');
      assert.equal(result.uniformData[98], -packet.nodeCount);
      assert.equal(result.uniformData[99], shadowBase + packet.triangleOffset);
      assert.equal(result.uploads[0].offset, 0);
      assert.equal(result.uploads[0].data.length, shadowBase);
      assert.ok(result.uploads[0].data.subarray(triCapacity).every(v => v === 0));
      if (mode === 'CPU') {
        assert.equal(result.uploads.length, 2);
        assert.equal(result.uploads[1].offset, shadowBase * 4);
        assert.deepEqual(bytes(result.uploads[1].data), fullBefore);
      } else {
        assert.equal(result.uploads.length, 1, 'CPU never writes the GPU-owned BVH region');
        assert.ok(result.uploads.every(w => w.offset + w.data.byteLength <= shadowBase * 4));
      }
    }
    assert.equal(present.uniformData[88], 1);
    assert.equal(absent.uniformData[88], 0);
    const expectedUniforms = present.uniformData.slice();
    expectedUniforms[88] = 0;
    assert.deepEqual(bytes(absent.uniformData), bytes(expectedUniforms));
    assert.deepEqual(absent.frame, { ...present.frame, characterTriCount: 0 });
    assert.deepEqual(bytes(present.uploads[0].data.subarray(0, 16)), bytes(subset.data));
    assert.ok(absent.uploads[0].data.every(v => v === 0), 'no stale legacy triangles survive');
    assert.deepEqual(restored.uploads, present.uploads);
    assert.deepEqual(absent.otherUploads, present.otherUploads);
    assert.deepEqual(bytes(packet.data), fullBefore, 'full authored packet is not mutated');
    assert.deepEqual(api.getCharacterShadowRefitOutput(), outputBefore);
  });
}

test('without a full packet the packer retains legacy triangles, capsules and fallback metadata', () => {
  const { capture, triCapacity } = harness();
  const subset = { triCount: 1, data: new Float32Array(16).fill(3) };
  const capsules = { count: 1, data: new Float32Array(8).fill(7) };
  const legacy = capture({ characterTris: subset, characterShadowCapsules: capsules });
  assert.equal(legacy.frame.characterTriCount, 1);
  assert.equal(legacy.frame.characterCapsuleCount, 1);
  assert.equal(legacy.frame.characterCapsuleOffset, triCapacity);
  assert.deepEqual(legacy.uploads[0].data.subarray(0, 16), subset.data);
  assert.deepEqual(legacy.uploads[0].data.subarray(triCapacity, triCapacity + 8), capsules.data);
  const fallback = capture({ characterTris: null });
  assert.equal(fallback.uniformData[87], 0.5);
  assert.equal(fallback.uniformData[88], 0);
  assert.equal(fallback.uniformData[98], 0);
  assert.equal(fallback.uniformData[99], triCapacity);
});

function functionBody(source, name) {
  const start = source.indexOf(`fn ${name}(`);
  assert.ok(start >= 0, name);
  const open = source.indexOf('{', start);
  let depth = 1, end = open + 1;
  for (; depth && end < source.length; end++) {
    if (source[end] === '{') depth++;
    if (source[end] === '}') depth--;
  }
  assert.equal(depth, 0);
  return source.slice(open + 1, end - 1);
}

test('shader source guards the only legacy primary consumer and prioritizes full BVH shadows', () => {
  const dir = new URL('../shaders/webgpu/', import.meta.url);
  const sources = readdirSync(dir).filter(n => n.endsWith('.js'))
    .map(n => readFileSync(new URL(n, dir), 'utf8')).join('\n');
  assert.equal([...sources.matchAll(/\btraceCharacter\s*\(/g)].length, 2,
    'one definition and one consumer across production WebGPU chunks');
  const scene = read('../shaders/webgpu/ray-scene.js');
  assert.match(scene, /if \(uCharacterPrimaryVisible\(\) > 0\.5\) \{\s*let charHit = traceCharacter\(ro, rd\);/);
  const character = read('../shaders/webgpu/ray-character.js');
  for (const [name, query] of [['characterShadowHitDistance', 'characterBvhHit'],
    ['characterShadowBlocked', 'characterBvhQuery']]) {
    const body = functionBody(character, name);
    assert.match(body, new RegExp(`^\\s*if \\(u\\.labMaterialParams\\.z < -0\\.5\\) \\{\\s*return ${query}\\(`));
    const fullBranch = body.slice(0, body.indexOf('}') + 1);
    assert.match(fullBranch, /i32\(-u\.labMaterialParams\.z\), i32\(u\.labMaterialParams\.w\)/);
    assert.doesNotMatch(fullBranch, /characterTriCount|useCharacterShadowFallback/);
  }
  assert.doesNotMatch(functionBody(character, 'characterBvhQuery'), /characterTriCount/);
  assert.match(functionBody(character, 'useCharacterShadowFallback'),
    /characterCapsuleCount\(\) <= 0 && characterTriCount\(\) <= 0 && u\.characterShadow\.w > 0\.0/);
  assert.match(functionBody(character, 'characterShadowHitDistance'), /if \(!useCharacterShadowFallback\(\)\)/);
});
