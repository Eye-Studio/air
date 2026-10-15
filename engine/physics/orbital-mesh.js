(function () {
  function createMeshFactory(MeshClass, isClosed = () => false) {
    if (typeof MeshClass !== 'function') throw new Error('Shared orbital WASM geometry is missing; rebuild physics_wasm');
    return function buildOrbitalMesh(ring, range, anchor) {
      if (isClosed()) throw new Error('Physics engine disposed');
      for (const cell of [range.i0, range.i1]) {
        if (!Number.isInteger(cell) || cell < -2147483648 || cell > 2147483647) {
          throw new RangeError('Orbital WASM cell index must be i32');
        }
      }
      const mesh = new MeshClass(ring.majorRadius, ring.tubeRadius,
        ring.center.x - anchor.x, ring.center.y - anchor.y, ring.center.z - anchor.z,
        range.i0, range.i1);
      try {
        return { positions: mesh.positions(), indices: mesh.indices() };
      } finally {
        mesh.free();
      }
    };
  }
  window.EngineOrbitalMeshCore = { createMeshFactory };
})();
