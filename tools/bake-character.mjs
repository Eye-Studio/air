#!/usr/bin/env node
/**
 * Dev-only: bakes Mixamo FBX files into engine/character runtime bundle.
 * Matches Three.js overlay prep: raw FBX skeleton + mixamoRoot transform at runtime.
 * Usage: node tools/bake-character.mjs
 */
import { readFileSync, writeFileSync, mkdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { JSDOM } from 'jsdom';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import * as THREE from 'three';

const __dir = dirname(fileURLToPath(import.meta.url));
const root = join(__dir, '..');
const srcDir = join(root, 'assets/character');
const outDir = join(root, 'assets/character/baked');

const CLIPS = [
  { key: 'idle', file: 'breathing-idle-mesh.fbx', fromMesh: true },
  { key: 'running', file: 'running.fbx' },
  { key: 'running2', file: 'running-2.fbx' },
  { key: 'jumping', file: 'jumping.fbx' },
  { key: 'runningJump', file: 'jump-run.fbx' },
  { key: 'falling', file: 'falling.fbx' },
];

const TARGET_HEIGHT = 1.76;

function setupDom() {
  const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', { url: 'http://localhost/' });
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  Object.defineProperty(globalThis, 'navigator', {
    value: dom.window.navigator,
    configurable: true,
  });
  globalThis.self = dom.window;
  globalThis.Blob = dom.window.Blob;
  globalThis.HTMLImageElement = dom.window.HTMLImageElement;
  dom.window.URL.createObjectURL = () => 'blob:mock';
  dom.window.URL.revokeObjectURL = () => {};
  globalThis.URL = dom.window.URL;
  dom.window.Image = class {
    addEventListener(type, cb) {
      if (type === 'load') setTimeout(cb, 0);
    }
    set src(_) {}
  };
}

function parseFbx(path) {
  const buffer = readFileSync(path);
  const ab = buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
  return new FBXLoader().parse(ab, path);
}

function findSkinnedMesh(object) {
  let found = null;
  object.traverse((node) => {
    if (node.isSkinnedMesh && !found) found = node;
  });
  return found;
}

function computeMeshLocalYBounds(root) {
  const mesh = findSkinnedMesh(root);
  if (!mesh) return { minY: 0, maxY: TARGET_HEIGHT };
  const posAttr = mesh.geometry.attributes.position;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < posAttr.count; i++) {
    const y = posAttr.getY(i);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  return { minY, maxY };
}

function sortBonesHierarchically(bones) {
  const byName = new Map(bones.map((b, i) => [b.name, { ...b, oldIndex: i }]));
  const sorted = [];
  const seen = new Set();
  function visit(name) {
    if (seen.has(name)) return;
    const bone = byName.get(name);
    if (!bone) return;
    if (bone.parent) visit(bone.parent);
    sorted.push(bone);
    seen.add(name);
  }
  for (const b of bones) visit(b.name);
  const oldToNew = new Map(sorted.map((b, i) => [b.oldIndex, i]));
  return { sorted, oldToNew };
}

function computeMixamoRoot(fbxRoot) {
  const bounds = computeMeshLocalYBounds(fbxRoot);
  const scale = TARGET_HEIGHT / Math.max(bounds.maxY - bounds.minY, 0.001);
  return {
    rotationY: Math.PI,
    scale,
    footOffsetY: -bounds.minY * scale,
  };
}

function extractMesh(mesh) {
  mesh.skeleton.pose();
  mesh.skeleton.bones.forEach((bone) => bone.updateMatrixWorld(true));

  const geom = mesh.geometry;
  const pos = geom.attributes.position.array;
  const norm = geom.attributes.normal.array;
  const skinIndex = geom.attributes.skinIndex.array;
  const skinWeight = geom.attributes.skinWeight.array;
  const index = geom.index ? Array.from(geom.index.array) : Array.from({ length: pos.length / 3 }, (_, i) => i);

  const boneNames = new Set(mesh.skeleton.bones.map((b) => b.name));
  function resolveBoneParent(bone) {
    let p = bone.parent;
    while (p) {
      if (boneNames.has(p.name)) return p.name;
      p = p.parent;
    }
    return null;
  }

  const rawBones = mesh.skeleton.bones.map((bone, i) => ({
    name: bone.name,
    parent: resolveBoneParent(bone),
    inverseBindMatrix: Array.from(mesh.skeleton.boneInverses[i].elements),
  }));

  const { sorted, oldToNew } = sortBonesHierarchically(rawBones);
  const bones = sorted.map((entry) => ({
    name: entry.name,
    parent: entry.parent,
    inverseBindMatrix: rawBones[entry.oldIndex].inverseBindMatrix,
  }));

  const remappedSkinIndices = [];
  for (let i = 0; i < skinIndex.length; i++) {
    remappedSkinIndices.push(oldToNew.get(skinIndex[i]) ?? skinIndex[i]);
  }

  const restByName = new Map(mesh.skeleton.bones.map((bone) => [
    bone.name,
    {
      position: [bone.position.x, bone.position.y, bone.position.z],
      quaternion: [bone.quaternion.x, bone.quaternion.y, bone.quaternion.z, bone.quaternion.w],
    },
  ]));
  const restPose = bones.map((b) => ({
    name: b.name,
    position: restByName.get(b.name).position,
    quaternion: restByName.get(b.name).quaternion,
  }));

  return {
    vertexCount: pos.length / 3,
    positions: Array.from(pos),
    normals: Array.from(norm),
    skinIndices: remappedSkinIndices,
    skinWeights: Array.from(skinWeight),
    indices: index,
    bones,
    restPose,
    boneMap: new Map(bones.map((b, i) => [b.name, i])),
  };
}

function extractClip(clip, boneMap) {
  const tracks = [];
  for (const track of clip.tracks) {
    const dot = track.name.indexOf('.');
    if (dot < 0) continue;
    const boneName = track.name.slice(0, dot);
    const property = track.name.slice(dot + 1);
    if (!boneMap.has(boneName)) continue;
    if (!property.startsWith('quaternion') && !property.startsWith('position')) continue;
    if (track.times.length === 0) continue;
    tracks.push({
      bone: boneMap.get(boneName),
      property: property.startsWith('position') ? 'position' : 'quaternion',
      times: Array.from(track.times),
      values: Array.from(track.values),
    });
  }
  return { name: clip.name, duration: clip.duration, tracks };
}

function packFloat32(arr, name) {
  writeFileSync(join(outDir, name), Buffer.from(new Float32Array(arr).buffer));
  return { file: name, count: arr.length };
}

function packUint16(arr, name) {
  writeFileSync(join(outDir, name), Buffer.from(new Uint16Array(arr).buffer));
  return { file: name, count: arr.length };
}

function packUint32(arr, name) {
  writeFileSync(join(outDir, name), Buffer.from(new Uint32Array(arr).buffer));
  return { file: name, count: arr.length };
}

setupDom();
mkdirSync(outDir, { recursive: true });

const meshRoot = parseFbx(join(srcDir, 'breathing-idle-mesh.fbx'));
const skinned = findSkinnedMesh(meshRoot);
if (!skinned) throw new Error('No skinned mesh in breathing-idle-mesh.fbx');

const mixamoRoot = computeMixamoRoot(meshRoot);
const meshData = extractMesh(skinned);
const animations = {};

for (const clipDef of CLIPS) {
  const root = clipDef.fromMesh ? meshRoot : parseFbx(join(srcDir, clipDef.file));
  const clip = root.animations?.[0];
  if (!clip) {
    console.warn(`No clip in ${clipDef.file}`);
    continue;
  }
  animations[clipDef.key] = extractClip(clip, meshData.boneMap);
}

const manifest = {
  version: 4,
  targetHeight: TARGET_HEIGHT,
  mixamoRoot,
  mesh: {
    vertexCount: meshData.vertexCount,
    indexCount: meshData.indices.length,
    positions: packFloat32(meshData.positions, 'positions.bin'),
    normals: packFloat32(meshData.normals, 'normals.bin'),
    skinIndices: packFloat32(meshData.skinIndices, 'skin-indices.bin'),
    skinWeights: packFloat32(meshData.skinWeights, 'skin-weights.bin'),
    indices: meshData.indices.length > 65535
      ? packUint32(meshData.indices, 'indices.bin')
      : packUint16(meshData.indices, 'indices.bin'),
    indexType: meshData.indices.length > 65535 ? 'u32' : 'u16',
  },
  skeleton: meshData.bones,
  restPose: meshData.restPose,
  animations,
};

writeFileSync(join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
console.log(`Baked character v4: ${meshData.vertexCount} verts, ${meshData.bones.length} bones, mixamo scale ${mixamoRoot.scale.toFixed(5)}`);
