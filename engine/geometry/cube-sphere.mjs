export const CUBE_FACES = Object.freeze(['px', 'nx', 'py', 'ny', 'pz', 'nz']);

// Body-fixed Air axes: +Z Greenwich, +X 90E, +Y north. Deliberately unnormalized
// so dyadic cell endpoints have identical exact keys across cube-face joins.
export function cubePoint(face, u, v) {
  switch (face) {
    case 'px': return [1, v, -u];
    case 'nx': return [-1, v, u];
    case 'py': return [u, 1, -v];
    case 'ny': return [u, -1, v];
    case 'pz': return [u, v, 1];
    case 'nz': return [-u, v, -1];
    default: throw RangeError('Cube sphere face');
  }
}
