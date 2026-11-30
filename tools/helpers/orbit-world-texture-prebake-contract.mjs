/** Shared pins for Windows Orbit world-texture packaging (authored JPEGs remain runtime fallback). */
export const ORBIT_WORLD_TEXTURE_PACKAGE_REL = 'assets/orbit-world-texture-derivatives';
/** Durable verified PNG pins for native demo packaging only; never a web runtime input. */
export const ORBIT_WORLD_TEXTURE_PINNED_REL = 'native/release-assets/orbit-world-texture-derivatives';
export const ORBIT_WORLD_TEXTURE_PACKAGE_DELIVERY = 'png-only';
export const ORBIT_WORLD_TEXTURE_CAP = 4096;
export const ORBIT_WORLD_TEXTURE_SOURCES = Object.freeze({
  ground: 'assets/earth_bmng_august_16384.jpg',
  night: 'assets/earth_black_marble_8192.jpg',
});
