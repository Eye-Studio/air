/** Offline occupied-volume oracle for packed sparse geometric nodes. */
import { encloseDirectedLiquidVolumeCells } from './surface-volume.mjs';

import { decodeSparsePublication, sparseLatticeCoord as latticeCoord } from './sparse-publication.mjs';

export function encloseSparseLiquidVisibleVolume(publicationUint32, {
  status,
  isoLevel,
  absoluteToleranceM3 = 1e-9,
  maxRefinements = 100000,
  maxFrontier = 250000,
  maxDepth = 16,
  clipPlanes = [],
  glass = null,
} = {}) {
  const pub = decodeSparsePublication(publicationUint32, status, isoLevel);
  const { floats, tiles, pitch, tileCells, tileCount, nodeCount, nodeBase, nodesPerTile, iso } = pub;
  const n = tileCells + 1;
  return encloseDirectedLiquidVolumeCells(add => {
    for (let t = 0; t < tileCount; t++) {
      const tb = 32 + t * 4;
      const tx = tiles[tb], ty = tiles[tb + 1], tz = tiles[tb + 2], offset = t * nodesPerTile;
      const coord = (tile, local) => latticeCoord(pitch, tile, tileCells, local);
      const xs = Array.from({ length: n }, (_, i) => coord(tx, i));
      const ys = Array.from({ length: n }, (_, i) => coord(ty, i));
      const zs = Array.from({ length: n }, (_, i) => coord(tz, i));
      const phi = (lx, ly, lz) => floats[nodeBase + (offset + (lz * n + ly) * n + lx) * 4];
      for (let z = 0; z < tileCells; z++) for (let y = 0; y < tileCells; y++) for (let x = 0; x < tileCells; x++) {
        const values = Array.from({ length: 8 }, (_, i) => phi(x + (i & 1), y + ((i >> 1) & 1), z + ((i >> 2) & 1)));
        const spaceLo = [xs[x], ys[y], zs[z]], spaceHi = [xs[x + 1], ys[y + 1], zs[z + 1]];
        const corners = Array.from({ length: 8 }, (_, i) => [xs[x + (i & 1)], ys[y + ((i >> 1) & 1)], zs[z + ((i >> 2) & 1)]]);
        add(values, corners, spaceLo, spaceHi);
      }
    }
  }, { iso, nodeCount, absoluteToleranceM3, maxRefinements, maxFrontier, maxDepth, clipPlanes, glass });
}
