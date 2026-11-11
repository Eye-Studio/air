import { readFile, realpath, stat } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { loadCharacterVisibilityPose } from './character-visibility-reference.mjs';

const xyz = (x = 0, y = 0, z = 0) => ({ x, y, z });
const rgb = (r = 1, g = 1, b = 1) => ({ r, g, b });
const vector = p => [p.x, p.y, p.z];
const color = p => [p.r, p.g, p.b];
const flatten = (items, get) => Float32Array.from(items.flatMap(get));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const hashArray = a => hash(Buffer.from(a.buffer, a.byteOffset, a.byteLength));
const normalize = p => {
  const length = Math.hypot(p.x, p.y, p.z);
  return xyz(p.x / length, p.y / length, p.z / length);
};
const cross = (a, b) => xyz(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);

/** Full authored lab + full skinned actor for bounded RHI QA, not an app capture. */
export async function createLabCharacterRhiInput(sourceRoot, { width = 512, height = 320 } = {}) {
  if (![width, height].every(v => Number.isInteger(v) && v >= 1 && v <= 1024)) {
    throw new RangeError('Lab RHI dimensions must be integers in 1..1024');
  }
  if (typeof sourceRoot !== 'string' || !sourceRoot.trim()) throw new TypeError('sourceRoot must be a directory path');
  const root = await realpath(resolve(sourceRoot));
  if (!(await stat(root)).isDirectory()) throw new TypeError('sourceRoot must be a directory');
  const sources = {};
  const context = vm.createContext({ window: {} });
  for (const path of ['engine/scene-lab-room.js', 'engine/character/math.js']) {
    const bytes = await readFile(join(root, path));
    sources[path] = hash(bytes);
    vm.runInContext(bytes.toString('utf8'), context, { filename: path, timeout: 1000 });
  }
  const bvhPath = 'engine/character/shadow-bvh.mjs';
  sources[bvhPath] = hash(await readFile(join(root, bvhPath)));
  const { createCharacterShadowBvh } = await import(pathToFileURL(join(root, bvhPath)).href);
  const math = context.window.EngineCharacterMath;
  const scene = context.window.EngineSceneLabRoom.createLabRoomScene({ maxSpheres: 16, playerIndex: 0, sceneSeed: 123 });
  const boxes = Array.from(scene.sceneObjects).filter(o => o.type === 'box');
  const lines = Array.from(scene.sceneObjects).filter(o => o.type === 'lineLight');
  const spheres = Array.from(scene.spheres);
  const controlMirror = { name: 'qa.shadow-reflection-mirror', pos: xyz(1, .65, 2.7), radius: .65,
    color: rgb(.8, .8, .8), reflectivity: .95, roughness: .03, emission: 0 };
  spheres.push(controlMirror);
  const identity = math.createMat4Identity(new Float32Array(16));
  // Load sequentially: the offline FBX loader temporarily installs a DOM.
  const originalPoses = [await loadCharacterVisibilityPose(0), await loadCharacterVisibilityPose(.4)];
  let feet = Infinity;
  for (let i = 1; i < originalPoses[0].positions.length; i += 3) feet = Math.min(feet, originalPoses[0].positions[i]);
  const shiftY = .02 - feet;
  const poses = originalPoses.map(pose => {
    const positions = pose.positions.slice();
    for (let i = 1; i < positions.length; i += 3) positions[i] += shiftY;
    const packet = createCharacterShadowBvh(positions, pose.indices);
    packet.refit(positions, pose.uvs, identity);
    return { ...pose, positions, packet };
  });
  const camPos = xyz(3, 1.6, -2);
  const camForward = normalize(xyz(-3, .9 - 1.6, 5));
  const camRight = normalize(cross(camForward, xyz(0, 1, 0)));
  const camUp = normalize(cross(camRight, camForward));
  const view = { x: 0, y: 0, width, height, resolutionWidth: width, resolutionHeight: height, eyeOffsetX: 0,
    camPos, camForward, camRight, camUp, camYaw: 0, camPitch: 0, camRoll: 0,
    bodyCenter: xyz(), renderOrigin: xyz(), cameraHeight: camPos.y };
  const packet = {
    sphereCount: spheres.length, centers: flatten(spheres, s => vector(s.pos)),
    radii: flatten(spheres, s => [s.radius]), colors: flatten(spheres, s => color(s.color)),
    refls: flatten(spheres, s => [s.reflectivity]), roughs: flatten(spheres, s => [s.roughness]),
    emissions: flatten(spheres, s => [s.emission ?? 0]),
    boxCount: boxes.length, boxCenters: flatten(boxes, b => vector(b.center)),
    boxHalves: flatten(boxes, b => vector(b.half)),
    boxAxes: flatten(boxes, b => [...vector(b.axisX), ...vector(b.axisY), ...vector(b.axisZ)]),
    boxColors: flatten(boxes, b => color(b.color)),
    boxMaterials: flatten(boxes, b => [b.emission > 0 ? -b.emission : b.reflectivity, b.roughness, b.materialType]),
    lineLightCount: lines.length, lineLightP0: flatten(lines, l => vector(l.p0)),
    lineLightP1: flatten(lines, l => vector(l.p1)), lineLightColors: flatten(lines, l => color(l.color)),
    lineLightMeta: flatten(lines, l => [l.radius, l.emission]),
    characterShadowBvh: poses[0].packet, renderOrigin: view.renderOrigin,
  };
  const frame = {
    time: 0, fov: 60, aperture: 0, focusDist: 6, showCrosshair: 0,
    enableShadows: 1, shadowMethod: 3, enableReflections: 1, enableSmartReflections: 0,
    reflectionBlurMethod: 0, enableReflectionShadows: 1, dofMode: 0, ambientMethod: 0,
    exposure: .8, enableAA: 1, frameAlpha: 1, reflectionMaxDist: 280,
    lightIntensity: 1, lightColor: rgb(), glowStrength: .2,
    sphereCount: packet.sphereCount, boxCount: packet.boxCount, lineLightCount: packet.lineLightCount,
    playerLightPos: xyz(), playerLightIntensity: 0, playerLightColor: rgb(), playerLightDir: xyz(0, 0, 1),
    playerLightCosOuter: .951, playerLightSpot: { lampRadius: .05 }, playerLensIntensity: 0,
    skyRotation: 0, sunDir: xyz(0, 1, 0), sunIntensity: 0, enableSun: 0, sunAngularRadius: .00465,
    enableAtmosphere: 0, atmosphereDensity: 0, atmosphereThickness: 0, atmosphereColor: rgb(),
    proceduralMipFiltering: 1, enableLensGhosts: 0, enableLensStreak: 0, renderSolverMode: 0,
    cloudLayer: { enabled: false, bottom: 1800, top: 12000, density: 0 },
    characterInRayScene: false, characterTriCount: 0, characterCapsuleCount: 0, characterCapsuleOffset: 0,
    gravityBodyRadius: 0, useLabMaterials: true, lineLightDrawGeometry: true,
    orbitalGeometry: false, rasterCharacterPending: true, rasterRigidPending: false,
    renderWidth: width, renderHeight: height, primaryViewCount: 1,
    computePostMode: 1, computeSharpness: .35, motionBlurAmount: 0, pathDenoise: 0,
    indirectTechnique: 'exact', resetMotionBlur: true, autoExposure: false,
    dofNoiseResample: 0, stochasticSampleTick: 0,
  };
  const mesh = { vertexCount: poses[0].vertexCount, sourceVertexCount: poses[0].vertexCount,
    indexCount: poses[0].indices.length, indices: poses[0].indices, uvs: poses[0].uvs, staticUvs: true };
  function drawState(poseIndex, viewOverride = view) {
    if (!Number.isInteger(poseIndex) || !poses[poseIndex]) throw new RangeError('poseIndex must be 0 or 1');
    const pose = poses[poseIndex], v = viewOverride;
    const modelMatrix = math.createMat4Identity(new Float32Array(16));
    modelMatrix.set([-v.camPos.x, -v.camPos.y, -v.camPos.z], 12);
    const viewProjMatrix = math.mat4ViewProjRayMatch(new Float32Array(16), v.camRight, v.camUp,
      v.camForward, frame.fov, v.resolutionWidth / v.resolutionHeight, 1);
    return { positions: pose.positions, normals: pose.normals, uvs: mesh.uvs, modelMatrix, viewProjMatrix,
      prevPositions: pose.positions.slice(), prevModelMatrix: modelMatrix.slice(),
      prevViewProjMatrix: viewProjMatrix.slice(), motionValid: 0 };
  }
  const lighting = { sunDir: xyz(0, 1, 0), sunIntensity: 0, sunShadow: 1, ambient: .1,
    exposure: 1, sceneExposure: .8, localLights: lines.map(l => ({
      pos: xyz((l.p0.x + l.p1.x) / 2, (l.p0.y + l.p1.y) / 2, (l.p0.z + l.p1.z) / 2),
      intensity: 1.5, color: { ...l.color },
    })) };
  const metadata = { sourceRoot: root, sourceHashes: sources, sceneSeed: 123,
    asset: poses[0].sourceAsset, assetCount: 1, poseCount: poses.length,
    vertexCount: mesh.vertexCount, triangleCount: mesh.indexCount / 3, shiftY, floorY: 0, feetClearance: .02,
    sceneObjectCount: scene.sceneObjects.length, authoredSphereCount: scene.spheres.length,
    controlMirror, sphereCount: spheres.length, boxCount: boxes.length, lineLightCount: lines.length,
    packetHashes: Object.fromEntries(Object.entries(packet).filter(([, a]) => ArrayBuffer.isView(a)).map(([k, a]) => [k, hashArray(a)])),
    poses: poses.map(p => ({ seconds: p.seconds, positionsSha256: hashArray(p.positions),
      normalsSha256: hashArray(p.normals), packetSha256: hashArray(p.packet.data), triangleCount: p.packet.triCount })),
    lightingPolicy: 'fixed authoring QA; not ordinary application lighting parity',
    poseSource: 'loadCharacterVisibilityPose: repository-local full FBX importer and skinning',
  };
  return { frame, view, packet, poses, mesh, metadata, drawState, lighting };
}
