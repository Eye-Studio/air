import { decodeGlobalRelief } from './global-relief.mjs';
import { createFineRelief } from './fine-relief.mjs';
import { createPointHeightField } from './point-height-field.mjs';
import { createPointRelief, composePointReliefCamera } from './point-relief.mjs';
import { composeReliefInterests } from './relief-interests.mjs';

const LIMIT = 64 * 1024 * 1024;
function radiusOk(radius) {
  if (typeof radius !== 'number' || !Number.isFinite(radius) || radius < 100000) throw RangeError('Mesh relief source radius');
}
function record(value, fields) {
  if (!value || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) throw TypeError('Mesh relief plain snapshot record');
  const descriptors = Object.getOwnPropertyDescriptors(value);
  if (Reflect.ownKeys(descriptors).length !== fields.length || fields.some(key => !descriptors[key]
    || !Object.hasOwn(descriptors[key], 'value'))) throw TypeError('Mesh relief snapshot schema/data properties');
  return Object.fromEntries(fields.map(key => [key, descriptors[key].value]));
}

// Validate and own the complete tree before invoking any sampler constructor.
// Count repeated branches too: structured clones must fit the same strict cap.
function copyTree(root, radius) {
  let nodes = 0, payload = 0;
  const path = new Set();
  function budget(bytes) {
    payload += bytes;
    if (payload >= LIMIT) throw RangeError('Mesh relief snapshot payload budget');
  }
  function bytes(value) {
    if (!(value instanceof Uint8Array) || !(value.buffer instanceof ArrayBuffer)) throw TypeError('Mesh relief snapshot bytes/shared storage');
    budget(value.byteLength); return Uint8Array.from(value);
  }
  function visit(value, depth = 0) {
    if (depth > 16 || ++nodes > 128 || path.has(value)) throw RangeError('Mesh relief snapshot depth/tree budget');
    budget(256);
    const kindDescriptor = value && Object.getOwnPropertyDescriptor(value, 'kind');
    if (!kindDescriptor || !Object.hasOwn(kindDescriptor, 'value')) throw TypeError('Mesh relief snapshot kind');
    const kind = kindDescriptor.value;
    const fields = { global: ['kind', 'bytes'], fine: ['kind', 'base', 'tiles', 'x', 'y', 'radius'],
      interests: ['kind', 'overview', 'primary', 'camera', 'radius'], point: ['kind', 'parent', 'field', 'radius'],
      'point-camera': ['kind', 'parent', 'actor', 'camera', 'moatCells', 'radius'],
      'point-field': ['kind', 'bytes', 'metadata', 'blendCells'] }[kind];
    if (!fields) throw TypeError('Mesh relief snapshot kind');
    const input = record(value, fields), out = { ...input };
    if ('radius' in input && input.radius !== radius) throw RangeError('Mesh relief snapshot radius identity');
    path.add(value);
    if (kind === 'global' || kind === 'point-field') out.bytes = bytes(input.bytes);
    if (kind === 'fine') {
      if (!Array.isArray(input.tiles) || input.tiles.length !== 4) throw TypeError('Mesh relief snapshot tile count');
      const tiles = Object.getOwnPropertyDescriptors(input.tiles);
      out.tiles = [0, 1, 2, 3].map(i => {
        if (!tiles[i] || !Object.hasOwn(tiles[i], 'value')) throw TypeError('Mesh relief snapshot tile data');
        return bytes(tiles[i].value);
      });
      out.base = visit(input.base, depth + 1);
    }
    if (kind === 'point-field') {
      const metadata = record(input.metadata, ['width', 'height', 'grid', 'dataType', 'horizontalCrs', 'verticalCrs', 'units', 'origin', 'step']);
      for (const key of ['origin', 'step']) {
        const array = metadata[key];
        if (!Array.isArray(array) || array.length !== 2) throw TypeError('Mesh relief snapshot point coordinates');
        const parts = Object.getOwnPropertyDescriptors(array);
        if (![0, 1].every(i => parts[i] && Object.hasOwn(parts[i], 'value')
          && typeof parts[i].value === 'number' && Number.isFinite(parts[i].value))) throw TypeError('Mesh relief snapshot point coordinate data');
        metadata[key] = [parts[0].value, parts[1].value];
      }
      out.metadata = metadata;
    }
    for (const key of kind === 'interests' ? ['overview', 'primary', 'camera'] : kind === 'point' ? ['parent', 'field']
      : kind === 'point-camera' ? ['parent', 'actor', 'camera'] : []) out[key] = visit(input[key], depth + 1);
    path.delete(value);
    return out;
  }
  return visit(root);
}
function restore(tree, radius) {
  switch (tree.kind) {
    case 'global': return decodeGlobalRelief(tree.bytes);
    case 'fine': return createFineRelief(restore(tree.base, radius), tree.tiles, { x: tree.x, y: tree.y, radius });
    case 'interests': return composeReliefInterests(restore(tree.overview, radius), restore(tree.primary, radius), restore(tree.camera, radius), { radius });
    case 'point-field': return createPointHeightField(tree.bytes, tree.metadata, { blendCells: tree.blendCells });
    case 'point': return createPointRelief(restore(tree.parent, radius), restore(tree.field, radius), { radius });
    case 'point-camera': {
      const parent = restore(tree.parent, radius);
      return composePointReliefCamera(createPointRelief(parent, restore(tree.actor, radius), { radius }),
        createPointRelief(parent, restore(tree.camera, radius), { radius }), { radius, moatCells: tree.moatCells });
    }
    default: throw TypeError('Mesh relief snapshot kind');
  }
}

export function snapshotMeshReliefSource(relief, { radius } = {}) {
  radiusOk(radius);
  if (relief?.coverage !== 'global' || relief.verticalCrs !== 3855 || typeof relief.snapshotMeshSource !== 'function') {
    throw TypeError('Canonical mesh relief source required');
  }
  return { schema: 1, kind: 'air-mesh-relief', radius, source: copyTree(relief.snapshotMeshSource(), radius) };
}

export function restoreMeshReliefSource(snapshot, { radius } = {}) {
  const input = record(snapshot, ['schema', 'kind', 'radius', 'source']);
  if (radius === undefined) radius = input.radius;
  radiusOk(radius);
  if (input.schema !== 1 || input.kind !== 'air-mesh-relief' || input.radius !== radius) throw RangeError('Mesh relief snapshot identity/radius');
  const result = restore(copyTree(input.source, radius), radius);
  if (result.coverage !== 'global' || result.verticalCrs !== 3855 || typeof result.gpuPacket !== 'function') {
    throw TypeError('Mesh relief snapshot root field');
  }
  return result;
}
