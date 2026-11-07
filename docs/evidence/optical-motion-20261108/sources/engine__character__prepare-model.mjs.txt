import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

// Shared by the browser importer and offline cooker; preserve UV seams when welding.
export function prepareCharacterModel(modelRoot, targetHeight) {
  modelRoot.rotation.y = Math.PI;
  const bounds = new THREE.Box3().setFromObject(modelRoot);
  const scale = targetHeight / Math.max(bounds.max.y - bounds.min.y, 0.001);
  modelRoot.scale.setScalar(scale);
  modelRoot.updateMatrixWorld(true);
  const scaled = new THREE.Box3().setFromObject(modelRoot);
  modelRoot.position.y -= scaled.min.y;
  modelRoot.updateMatrixWorld(true);

  const meshes = [];
  modelRoot.traverse(node => { if (node.isSkinnedMesh) meshes.push(node); });
  if (meshes.length !== 1) {
    throw new Error(`Expected one character skinned mesh, found ${meshes.length}; multi-mesh assets need explicit material/rig handling`);
  }
  const mesh = meshes[0];
  if (!mesh.geometry.attributes.uv) throw new Error('Character mesh has no UV coordinates');
  mesh.geometry = mergeVertices(mesh.geometry);
  mesh.geometry.computeVertexNormals();
  return mesh;
}
