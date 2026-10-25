import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Matrix3, Matrix4, Vector3 } from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { inspectRigidScene, withOfflineTextures } from './inspect-rigid-fbx.mjs';

/** Portable data only. No renderer, stage inference or implicit unit conversion. */
export function cookRigidScene(root, { metersPerUnit, sourceUp } = {}) {
  if (!Number.isFinite(metersPerUnit) || metersPerUnit <= 0) {
    throw new Error('Explicit positive metersPerUnit required');
  }
  if (!['Y', 'Z'].includes(sourceUp)) throw new Error('Explicit sourceUp Y or Z required');
  const inspection = inspectRigidScene(root);
  const basis = new Matrix4().makeRotationX(sourceUp === 'Z' ? -Math.PI / 2 : 0);
  basis.premultiply(new Matrix4().makeScale(metersPerUnit, metersPerUnit, metersPerUnit));
  const meshes = [];
  function visit(node, id, parentVisible = true) {
    const visible = parentVisible && node.visible;
    if (node.isMesh) {
      if (node.isSkinnedMesh || Object.keys(node.geometry.morphAttributes).length) {
        throw new Error(`${id}: deformed mesh requires a deformation cooker`);
      }
      const info = inspection.meshes.find(mesh => mesh.id === id);
      if (!info.checks.geometryFinite || !info.checks.uvValid) {
        throw new Error(`${id}: finite geometry and complete UVs required`);
      }
      const geometry = node.geometry;
      const position = geometry.getAttribute('position');
      const normal = geometry.getAttribute('normal');
      const uv = geometry.getAttribute('uv');
      if (!normal || normal.itemSize !== 3 || normal.count !== position.count) {
        throw new Error(`${id}: complete xyz normals required`);
      }
      if (Object.keys(geometry.attributes).some(name => !['position', 'normal', 'uv'].includes(name))) {
        throw new Error(`${id}: unsupported attributes must not be silently discarded`);
      }
      if (geometry.drawRange.start !== 0 || geometry.drawRange.count !== Infinity) {
        throw new Error(`${id}: partial draw range unsupported`);
      }
      const transform = new Matrix4().multiplyMatrices(basis, node.matrixWorld);
      const determinant = transform.determinant();
      if (!Number.isFinite(determinant) || determinant === 0) throw new Error(`${id}: singular transform`);
      const normalTransform = new Matrix3().getNormalMatrix(transform);
      const positions = [], normals = [], uvs = [];
      const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < position.count; i++) {
        const point = new Vector3().fromBufferAttribute(position, i).applyMatrix4(transform);
        const direction = new Vector3().fromBufferAttribute(normal, i).applyMatrix3(normalTransform);
        if (!point.toArray().every(Number.isFinite) || !direction.toArray().every(Number.isFinite)
          || direction.lengthSq() === 0) throw new Error(`${id}: invalid transformed vertex`);
        direction.normalize();
        positions.push(...point.toArray()); normals.push(...direction.toArray());
        uvs.push(uv.getX(i), uv.getY(i));
        point.toArray().forEach((v, axis) => { lo[axis] = Math.min(lo[axis], v); hi[axis] = Math.max(hi[axis], v); });
      }
      const indices = Array.from({ length: info.elementCount }, (_, i) => geometry.index ? geometry.index.getX(i) : i);
      // Baking a reflected transform reverses handedness; retain front-face normals.
      if (determinant < 0) for (let i = 0; i < indices.length; i += 3) {
        [indices[i + 1], indices[i + 2]] = [indices[i + 2], indices[i + 1]];
      }
      const groups = geometry.groups.map(group => ({ ...group }));
      const ranges = groups.length ? groups : [{ start: 0, count: indices.length, materialIndex: 0 }];
      let end = 0;
      for (const group of ranges) {
        if (group.start !== end || !Number.isInteger(group.count) || group.count < 0 || group.count % 3
          || group.start % 3 || !Number.isInteger(group.materialIndex) || group.materialIndex < 0
          || group.materialIndex >= info.materials.length) throw new Error(`${id}: incomplete/overlapping material groups`);
        end += group.count;
      }
      if (end !== indices.length) throw new Error(`${id}: material groups do not cover mesh`);
      meshes.push({ id, name: node.name, visible, materials: info.materials,
        positions, normals, uvs, indices, groups: ranges, bounds: { min: lo, max: hi },
        components: info.components.map(part => ({
          id: part.id, triangleIndices: part.triangleIndices,
        })) });
    }
    node.children.forEach((child, i) => visit(child, `${id}/${i}`, visible));
  }
  visit(root, 'node-0');
  if (!meshes.length) throw new Error('No rigid meshes');
  return { schema: 'air-rigid-mesh', version: 1, units: 'meters', up: 'Y',
    sourceConversion: { metersPerUnit, sourceUp }, geometrySpace: 'baked-source-world',
    triangleCount: inspection.triangleCount, materials: inspection.materials, meshes,
    limitations: ['Components are topology, not semantic stages.',
      'Texture metadata is preserved; image upload and material rendering require runtime validation.'] };
}

export function cookRigidFbx(input, options) {
  const source = resolve(input);
  const bytes = readFileSync(source);
  const root = withOfflineTextures(() => new FBXLoader().parse(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), `${dirname(source)}/`));
  const packet=cookRigidScene(root, options);
  // Runtime manifests bind packaged images, never machine-local importer paths.
  for(const material of packet.materials)for(const texture of Object.values(material.textures)){
    if(texture.source){
      const uri=texture.source.uri;
      texture.source={...texture.source,loaderPath:'',uri:typeof uri==='string'&&!uri.startsWith('data:')?uri.split(/[\\/]/).at(-1):uri};
    }
  }
  return packet;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [input, output, scale, up, ...extra] = process.argv.slice(2);
    if (!input || !output || !scale || !up || extra.length) {
      throw new Error('Usage: node tools/cook-rigid-fbx.mjs <source.fbx> <output.json> <meters-per-unit> <Y|Z>');
    }
    if (resolve(input) === resolve(output)) throw new Error('Output must not overwrite source');
    const packet = cookRigidFbx(input, { metersPerUnit: Number(scale), sourceUp: up });
    writeFileSync(resolve(output), `${JSON.stringify(packet)}\n`, { flag: 'wx' });
    console.log(JSON.stringify({ meshes: packet.meshes.length, triangles: packet.triangleCount,
      components: packet.meshes.reduce((n, mesh) => n + mesh.components.length, 0), output: resolve(output) }));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
