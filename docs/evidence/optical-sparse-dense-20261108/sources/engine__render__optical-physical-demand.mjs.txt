/** Snapshot caller-selected physical work. This is scheduling, NOT proof that
 * the selected tiles cover every aperture visibility or changed reflection. */
export function snapshotOpticalPhysicalDemand({ width, height, tiles, words } = {}) {
  if (![width, height].every(n => Number.isSafeInteger(n) && n > 0 && n <= 16384)
    || width * height > 4 * 1024 ** 2 || !Array.isArray(tiles)) throw TypeError('Optical demand extent/tiles required');
  const columns = Math.ceil(width / 8), rows = Math.ceil(height / 8);
  if (!(words instanceof Uint32Array) || words.length !== columns * rows) throw TypeError('Complete optical physical demand required');
  const snapshot = words.slice();
  if (snapshot.some(word => word !== 0 && word !== 1)) throw RangeError('Optical physical demand contains unknown bits');
  const indices = [];
  for (const [index, tile] of tiles.entries()) {
    if (!Array.isArray(tile) || tile.length !== 4 || !tile.every(Number.isSafeInteger)
      || tile[0] < 0 || tile[1] < 0 || tile[2] < 1 || tile[3] < 1
      || tile[0] + tile[2] > width || tile[1] + tile[3] > height) throw RangeError('Optical physical tile outside view');
    let selected = false;
    for (let y = Math.floor(tile[1] / 8); y < Math.ceil((tile[1] + tile[3]) / 8) && !selected; y++)
      for (let x = Math.floor(tile[0] / 8); x < Math.ceil((tile[0] + tile[2]) / 8); x++)
        if (snapshot[y * columns + x]) { selected = true; break; }
    if (selected) indices.push(index);
  }
  return { words: snapshot, indices: Object.freeze(indices) };
}
