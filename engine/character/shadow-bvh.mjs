// Preserve the character packet ABI and provenance owner while sharing the builder.
export {
  MAX_TRIANGLE_BVH_TRIS as MAX_CHARACTER_SHADOW_TRIS,
  createTriangleBvh as createCharacterShadowBvh,
  getTriangleBvhTopologySnapshot as getCharacterShadowTopologySnapshot,
} from '../geometry/triangle-bvh.mjs';
