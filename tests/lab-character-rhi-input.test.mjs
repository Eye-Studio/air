import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { createLabCharacterRhiInput } from '../tools/helpers/lab-character-rhi-input.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
let inputPromise;
const input = () => inputPromise ??= createLabCharacterRhiInput(root);
const digest = a => createHash('sha256').update(Buffer.from(a.buffer, a.byteOffset, a.byteLength)).digest('hex');
const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

test('lab dimensions and source path reject invalid input before asset loading', async () => {
  for (const value of [0, -1, 1025, 1.5, NaN, Infinity, '512']) {
    await assert.rejects(createLabCharacterRhiInput(root, { width: value }), /1\.\.1024/);
    await assert.rejects(createLabCharacterRhiInput(root, { height: value }), /1\.\.1024/);
  }
  for (const path of [undefined, null, '', '   ', 123]) await assert.rejects(createLabCharacterRhiInput(path), /sourceRoot/);
  await assert.rejects(createLabCharacterRhiInput(fileURLToPath(import.meta.url)), /directory/);
  await assert.rejects(createLabCharacterRhiInput(new URL('./missing-lab-source', import.meta.url).pathname));
});

test('selected seeded authored lab packs stable actual geometry and source hashes', async () => {
  const f = await input(), sandbox = { window: {} };
  const bytes = await readFile(new URL('../engine/scene-lab-room.js', import.meta.url));
  vm.runInNewContext(bytes.toString(), sandbox);
  const authored = sandbox.window.EngineSceneLabRoom.createLabRoomScene({ maxSpheres: 16, playerIndex: 0, sceneSeed: 123 });
  assert.equal(f.metadata.sourceHashes['engine/scene-lab-room.js'], createHash('sha256').update(bytes).digest('hex'));
  assert.equal(f.packet.sphereCount, 17);
  assert.equal(f.metadata.authoredSphereCount, 16);
  assert.equal(f.packet.boxCount, 8);
  assert.equal(f.packet.lineLightCount, 2);
  assert.equal(f.metadata.sceneObjectCount, 10);
  assert.deepEqual([...f.packet.centers.slice(0, 16 * 3)], Array.from(authored.spheres).flatMap(s => [s.pos.x, s.pos.y, s.pos.z]).map(Math.fround));
  assert.deepEqual([...f.packet.radii.slice(0, 16)], Array.from(authored.spheres, s => Math.fround(s.radius)));
  assert.deepEqual([...f.packet.centers.slice(16 * 3)], [1, Math.fround(.65), Math.fround(2.7)]);
  assert.equal(f.packet.refls[16], Math.fround(.95));
  assert.deepEqual([...f.packet.boxCenters.slice(0, 3)], [0, Math.fround(-.05), 0]);
  assert.deepEqual([...f.packet.lineLightP0], [-12, Math.fround(12.19), -16, -12, Math.fround(12.19), 16]);
  assert.deepEqual([...f.packet.lineLightMeta], [.025, 289.026524130261, .025, 289.026524130261].map(Math.fround));
  assert.equal(f.packet.boxMaterials[6 * 3], Math.fround(-289.026524130261));
  assert.equal(f.packet.boxMaterials[7 * 3], Math.fround(-289.026524130261));
  for (const [key, value] of Object.entries(f.packet)) if (ArrayBuffer.isView(value)) {
    assert.ok(value.every(Number.isFinite), key);
    assert.equal(digest(value), f.metadata.packetHashes[key]);
  }
  for (const key of ['terrainPatch', 'water', 'globalReliefPointFrame', 'characterTriangles']) assert.equal(f.packet[key], undefined);
  assert.equal(f.lighting.localLights.length, 2);
  assert.deepEqual(f.lighting.localLights.map(l => l.pos.z), [-16, 16]);
  assert.match(f.metadata.lightingPolicy, /not ordinary application/);
});

test('dimension boundaries load successfully and seeded packet hashes reproduce', async () => {
  const first = await input(), repeated = await createLabCharacterRhiInput(root, { width: 1, height: 1024 });
  assert.equal(repeated.view.width, 1); assert.equal(repeated.view.height, 1024);
  assert.equal(repeated.frame.renderWidth, 1); assert.equal(repeated.frame.renderHeight, 1024);
  assert.deepEqual(repeated.metadata.packetHashes, first.metadata.packetHashes);
  assert.deepEqual(repeated.metadata.poses, first.metadata.poses);
});

test('complete familiar uniform ABI is finite with explicit lab QA policies', async () => {
  const f = await input(), sandbox = { window: {} };
  vm.runInNewContext(await readFile(new URL('../rhi/webgpu-uniforms.js', import.meta.url), 'utf8'), sandbox);
  const uniformData = new Float32Array(124);
  sandbox.window.EngineWebGPUUniforms.writeWebGPUUniforms({
    device: { queue: { writeBuffer() {} } }, buffer: {}, uniformData, frame: f.frame, view: f.view,
    terrainTileUniform: new Float32Array(4),
    viewCameraBasis: v => ({ forward: v.camForward, right: v.camRight, up: v.camUp }),
  });
  assert.ok(uniformData.every(Number.isFinite));
  assert.deepEqual([...uniformData.slice(0, 4)], [512, 320, 0, 0]);
  for (const [key, value] of Object.entries({ fov: 60, aperture: 0, focusDist: 6, enableSun: 0,
    enableAtmosphere: 0, exposure: .8, autoExposure: false, enableShadows: 1, shadowMethod: 3,
    enableReflections: 1, enableReflectionShadows: 1, enableAA: 1, computePostMode: 1,
    computeSharpness: .35, motionBlurAmount: 0, indirectTechnique: 'exact', useLabMaterials: true,
    lineLightDrawGeometry: true, rasterCharacterPending: true, rasterRigidPending: false, gravityBodyRadius: 0 })) {
    assert.equal(f.frame[key], value, key);
  }
});

test('both full poses preserve normals, shifted source topology and exact BVH triangle/UV agreement', async () => {
  const f = await input();
  assert.equal(f.mesh.vertexCount, 65691);
  assert.equal(f.mesh.sourceVertexCount, 65691);
  assert.equal(f.mesh.indexCount, 94800 * 3);
  assert.equal(f.mesh.staticUvs, true);
  assert.strictEqual(f.packet.characterShadowBvh, f.poses[0].packet);
  let minY = Infinity;
  for (let i = 1; i < f.poses[0].positions.length; i += 3) minY = Math.min(minY, f.poses[0].positions[i]);
  near(minY, .02);
  for (const [poseIndex, p] of f.poses.entries()) {
    const draw = f.drawState(poseIndex), bvh = p.packet;
    assert.equal(bvh.triCount, 94800);
    assert.equal(p.normals.length, p.vertexCount * 3);
    assert.equal(p.uvs.length, p.vertexCount * 2);
    assert.ok(p.positions.every(Number.isFinite));
    assert.ok(p.normals.every(Number.isFinite));
    assert.ok(bvh.data.every(Number.isFinite));
    assert.strictEqual(draw.positions, p.positions);
    assert.strictEqual(draw.normals, p.normals);
    assert.strictEqual(draw.uvs, f.mesh.uvs);
    assert.deepEqual(p.uvs, f.mesh.uvs);
    for (let i = 0; i < p.normals.length; i += 3) {
      const length = Math.hypot(p.normals[i], p.normals[i + 1], p.normals[i + 2]);
      assert.ok(length < 1e-7 || Math.abs(length - 1) < 1e-5);
    }
    // Decode ALL source-ordered triangles independently of BVH traversal/bounds.
    let mismatches = 0;
    for (let t = 0; t < 94800; t++) for (let corner = 0; corner < 3; corner++) {
      const vertex = f.mesh.indices[t * 3 + corner], offset = bvh.triangleOffset + t * 16;
      for (let c = 0; c < 3; c++) if (bvh.data[offset + corner * 3 + c] !== draw.positions[vertex * 3 + c]) mismatches++;
      for (let c = 0; c < 2; c++) if (bvh.data[offset + 9 + corner * 2 + c] !== draw.uvs[vertex * 2 + c]) mismatches++;
    }
    assert.equal(mismatches, 0);
    assert.equal(digest(bvh.data), f.metadata.poses[poseIndex].packetSha256);
    assert.equal(digest(p.positions), f.metadata.poses[poseIndex].positionsSha256);
  }
  assert.notEqual(f.metadata.poses[0].positionsSha256, f.metadata.poses[1].positionsSha256);
  assert.notEqual(f.metadata.poses[0].packetSha256, f.metadata.poses[1].packetSha256);
});

test('ray-match projection and independent immutable previous copies follow view override', async () => {
  const f = await input(), v = f.view;
  for (const a of [v.camForward, v.camRight, v.camUp]) near(dot(a, a), 1);
  near(dot(v.camForward, v.camRight), 0); near(dot(v.camForward, v.camUp), 0); near(dot(v.camRight, v.camUp), 0);
  assert.ok(v.camRight.x < 0); // forward cross world-up, not a mirrored substitute.
  const override = { ...v, camPos: { x: 8, y: 2, z: -5 }, resolutionWidth: 100, resolutionHeight: 100 };
  for (const selectedView of [v, override]) {
    const draw = f.drawState(1, selectedView), m = draw.viewProjMatrix;
    assert.deepEqual([...draw.modelMatrix.slice(12, 15)], Object.values(selectedView.camPos).map(x => Math.fround(-x)));
    for (const [x, y] of [[0, 0], [.3, -.2], [-.4, .35]]) {
      const s = Math.tan(f.frame.fov * Math.PI / 360), aspect = selectedView.resolutionWidth / selectedView.resolutionHeight;
      const ray = ['x', 'y', 'z'].map(c => v.camForward[c] + s * (x * aspect * v.camRight[c] + y * v.camUp[c]));
      const clip = row => ray.reduce((sum, component, c) => sum + component * m[c * 4 + row], 0);
      near(clip(0) / clip(3), 2 * x); near(clip(1) / clip(3), 2 * y);
    }
    assert.equal(draw.motionValid, 0);
    for (const [prev, current] of [['prevPositions', 'positions'], ['prevModelMatrix', 'modelMatrix'], ['prevViewProjMatrix', 'viewProjMatrix']]) {
      assert.notStrictEqual(draw[prev], draw[current]); assert.deepEqual(draw[prev], draw[current]);
    }
  }
  for (const i of [-1, 2, .5, NaN]) assert.throws(() => f.drawState(i), /poseIndex/);
});
