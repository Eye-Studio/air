import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Box3, Texture, TextureLoader, Vector3 } from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';

// FBXLoader.parse is synchronous. Never leave this process-global adapter installed.
export function withOfflineTextures(parse) {
  const original = TextureLoader.prototype.load;
  const windowDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'window');
  let embedded = 0;
  try {
    Object.defineProperty(globalThis, 'window', {
      configurable: true, value: { URL: {
        createObjectURL: () => `offline:embedded/${embedded++}`,
        revokeObjectURL() {},
      } },
    });
    TextureLoader.prototype.load = function (url) {
      const texture = new Texture();
      texture.userData.inspectionSource = {
        uri: url ?? null, loaderPath: this.path ?? '', decoded: false,
      };
      return texture;
    };
    return parse();
  } finally {
    TextureLoader.prototype.load = original;
    if (windowDescriptor) Object.defineProperty(globalThis, 'window', windowDescriptor);
    else delete globalThis.window;
  }
}

function boundsJson(box) {
  return box.isEmpty() ? null : {
    min: box.min.toArray(), max: box.max.toArray(), size: box.getSize(new Vector3()).toArray(),
  };
}

function attributeCheck(attribute) {
  let nonFiniteValues = 0;
  for (let i = 0; i < attribute.count; i++) {
    for (let c = 0; c < attribute.itemSize; c++) {
      if (!Number.isFinite(attribute.getComponent(i, c))) nonFiniteValues++;
    }
  }
  return { count: attribute.count, itemSize: attribute.itemSize,
    normalized: attribute.normalized, nonFiniteValues, finite: nonFiniteValues === 0 };
}

/** Exact position welding is an analysis map only; geometry and UV seams stay intact.
 * Components share a welded vertex (not necessarily an edge). IDs follow the first
 * source triangle, including duplicate and degenerate triangles without deduplication.
 */
export function inspectRigidGeometry(geometry, matrixWorld, meshId = 'mesh') {
  const position = geometry.getAttribute('position');
  if (!position || position.itemSize !== 3) throw new Error(`${meshId}: expected xyz positions`);
  const attributes = Object.fromEntries(Object.entries(geometry.attributes)
    .map(([name, attribute]) => [name, attributeCheck(attribute)]));
  const index = geometry.index;
  const elementCount = index ? index.count : position.count;
  if (elementCount % 3 !== 0) throw new Error(`${meshId}: incomplete triangle (${elementCount} elements)`);
  if (index && index.itemSize !== 1) throw new Error(`${meshId}: expected scalar indices`);
  const triangles = elementCount / 3;
  const sourceIndex = i => index ? index.getX(i) : i;
  for (let i = 0; i < elementCount; i++) {
    const v = sourceIndex(i);
    if (!Number.isInteger(v) || v < 0 || v >= position.count) {
      throw new Error(`${meshId}: invalid index at element ${i}: ${v}`);
    }
  }
  const checks = {
    attributes, geometryFinite: Object.values(attributes).every(a => a.finite),
    uvPresent: Boolean(attributes.uv),
    uvValid: attributes.uv ? attributes.uv.finite && attributes.uv.itemSize === 2
      && attributes.uv.count === position.count : null,
    indicesValid: true, completeTriangles: true,
  };
  const base = { indexed: Boolean(index), vertexCount: position.count, elementCount,
    triangleCount: triangles, checks, welding: { mode: 'exact-position', tolerance: 0,
      space: 'mesh-local', adjacency: 'shared-welded-vertex', mutatesGeometry: false } };
  if (!attributes.position.finite) return { ...base, worldBounds: null, components: null,
    limitation: 'Nonfinite positions prevent bounds and topology analysis.' };
  const world = new Array(position.count);
  const welded = new Array(position.count);
  const keys = new Map();
  const bounds = new Box3();
  for (let i = 0; i < position.count; i++) {
    const point = new Vector3().fromBufferAttribute(position, i);
    const key = `${point.x},${point.y},${point.z}`;
    if (!keys.has(key)) keys.set(key, keys.size);
    welded[i] = keys.get(key);
    if (matrixWorld) point.applyMatrix4(matrixWorld);
    if (!point.toArray().every(Number.isFinite)) throw new Error(`${meshId}: nonfinite world transform`);
    world[i] = point;
  }
  const parent = Array.from({ length: triangles }, (_, i) => i);
  function find(i) {
    while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; }
    return i;
  }
  const owners = new Map();
  const referenced = new Set();
  for (let t = 0; t < triangles; t++) {
    for (let c = 0; c < 3; c++) {
      const v = sourceIndex(t * 3 + c);
      referenced.add(v);
      bounds.expandByPoint(world[v]);
      const w = welded[v];
      if (owners.has(w)) {
        const a = find(t), b = find(owners.get(w));
        parent[Math.max(a, b)] = Math.min(a, b);
      } else owners.set(w, t);
    }
  }
  const groups = new Map();
  for (let t = 0; t < triangles; t++) {
    const root = find(t);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(t);
  }
  const components = [...groups.values()].map(triangleIndices => {
    const vertices = new Set(), positions = new Set(), box = new Box3();
    for (const t of triangleIndices) for (let c = 0; c < 3; c++) {
      const v = sourceIndex(t * 3 + c);
      vertices.add(v); positions.add(welded[v]); box.expandByPoint(world[v]);
    }
    return { id: `${meshId}/component-${triangleIndices[0]}`, triangleIndices,
      triangleCount: triangleIndices.length, vertexCount: vertices.size,
      weldedPositionCount: positions.size, worldBounds: boundsJson(box) };
  });
  return { ...base, referencedVertexCount: referenced.size,
    unreferencedVertexCount: position.count - referenced.size,
    worldBounds: boundsJson(bounds), componentCount: components.length, components };
}

function materialDescriptor(material, id) {
  const textures = {};
  const properties = {};
  for (const [key, value] of Object.entries(material)) {
    if (value?.isTexture) textures[key] = {
      name: value.name, sourceId: value.ID ?? null,
      source: value.userData.inspectionSource ?? { decoded: false, uri: null },
      wrapS: value.wrapS, wrapT: value.wrapT, flipY: value.flipY,
      colorSpace: value.colorSpace, offset: value.offset.toArray(), repeat: value.repeat.toArray(),
      rotation: value.rotation, channel: value.channel,
    };
    else if (value?.isColor) properties[key] = value.toArray();
    else if (['number', 'boolean', 'string'].includes(typeof value)
      && !['uuid', 'id', 'version', 'name', 'type'].includes(key)) {
      properties[key] = typeof value === 'number' && !Number.isFinite(value) ? null : value;
    }
  }
  return { id, name: material.name, type: material.type, properties, textures };
}

export function inspectRigidScene(root) {
  root.updateMatrixWorld(true);
  const hierarchy = [], meshes = [], materials = [];
  const materialIds = new Map();
  function visit(node, id, parent) {
    if (!node.matrixWorld.elements.every(Number.isFinite)) throw new Error(`${id}: nonfinite world matrix`);
    hierarchy.push({ id, parent, name: node.name, type: node.type,
      sourceId: node.ID ?? null, visible: node.visible,
      matrix: node.matrix.toArray(), matrixWorld: node.matrixWorld.toArray(),
      children: node.children.map((_, i) => `${id}/${i}`) });
    if (node.isMesh) {
      const ids = (Array.isArray(node.material) ? node.material : [node.material]).map(material => {
        if (!materialIds.has(material)) {
          const materialId = `material-${materials.length}`;
          materialIds.set(material, materialId);
          materials.push(materialDescriptor(material, materialId));
        }
        return materialIds.get(material);
      });
      meshes.push({ id, name: node.name, type: node.type, materials: ids,
        skinned: Boolean(node.isSkinnedMesh), morphTargets: Object.keys(node.geometry.morphAttributes),
        groups: node.geometry.groups.map(group => ({ ...group })),
        drawRange: { start: node.geometry.drawRange.start,
          count: Number.isFinite(node.geometry.drawRange.count) ? node.geometry.drawRange.count : null },
        ...inspectRigidGeometry(node.geometry, node.matrixWorld, id) });
    }
    node.children.forEach((child, i) => visit(child, `${id}/${i}`, id));
  }
  visit(root, 'node-0', null);
  const bounds = new Box3();
  for (const mesh of meshes) if (mesh.worldBounds) {
    bounds.expandByPoint(new Vector3(...mesh.worldBounds.min));
    bounds.expandByPoint(new Vector3(...mesh.worldBounds.max));
  }
  return { schemaVersion: 1, parser: 'Three FBXLoader (data only)',
    units: 'authored; no unit conversion', pose: 'parsed static transforms; no animation evaluated',
    boundsScope: 'all referenced mesh triangles, regardless of visibility/groups/drawRange',
    hierarchy, meshes, materials, worldBounds: boundsJson(bounds),
    triangleCount: meshes.reduce((sum, mesh) => sum + mesh.triangleCount, 0),
    animations: (root.animations ?? []).map(clip => ({ name: clip.name, duration: clip.duration,
      trackCount: clip.tracks.length })),
    limitations: ['No image decoding or rendering.', 'Components are topology, not semantic parts.',
      'Skinned/morph meshes are reported in parsed geometry, not evaluated deformation.'] };
}

export function inspectRigidFbx(path) {
  const absolute = resolve(path);
  const bytes = readFileSync(absolute);
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const root = withOfflineTextures(() => new FBXLoader().parse(buffer, `${dirname(absolute)}/`));
  return { source: absolute, ...inspectRigidScene(root) };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [input, flag, output, ...extra] = process.argv.slice(2);
    if (!input || (flag !== undefined && (flag !== '--output' || !output)) || extra.length) {
      throw new Error('Usage: node tools/inspect-rigid-fbx.mjs <input.fbx> [--output <report.json>]');
    }
    if (output && resolve(output) === resolve(input)) throw new Error('Output must not overwrite input FBX');
    const json = `${JSON.stringify(inspectRigidFbx(input), null, 2)}\n`;
    if (output) writeFileSync(resolve(output), json, { flag: 'wx' });
    process.stdout.write(json);
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}
