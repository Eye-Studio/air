const MAX_BYTES = 1024 * 1024;

function integer(value, name, minimum = 0) {
  if (!Number.isSafeInteger(value) || value < minimum) {
    throw new Error(`${name} must be a safe integer >= ${minimum}`);
  }
  return value;
}

function add(a, b) {
  return integer(a + b, 'sum');
}

function multiply(a, b) {
  return integer(a * b, 'product');
}

function boundedArray(value, name) {
  if (!Array.isArray(value) || value.length < 1 || value.length > 16) {
    throw new Error(`${name} must contain 1..16 entries`);
  }
  return value;
}

// Coordinates are framebuffer pixels; captured tile x coordinates are view-local.
export function buildSpecularStageProbePlan(capture, points) {
  const frame = capture?.frame;
  const offset = integer(frame?.viewOffsetX, 'viewOffsetX');
  const width = integer(frame?.viewWidth, 'viewWidth', 1);
  const height = integer(frame?.viewHeight, 'viewHeight', 1);
  const targetWidth = integer(frame?.targetWidth, 'targetWidth', 1);
  const targetHeight = integer(frame?.targetHeight, 'targetHeight', 1);
  const viewEnd = add(offset, width);
  if (viewEnd > targetWidth || height > targetHeight) {
    throw new Error('view outside target');
  }
  const stride = integer(capture?.manifest?.recordStride, 'recordStride', 1);
  if (stride % 4 !== 0 || stride > 16384) throw new Error('invalid recordStride');
  const stageIds = boundedArray(capture?.manifest?.stages, 'stages').map(stage => {
    if (typeof stage?.id !== 'string' || stage.id.trim().length === 0) {
      throw new Error('stage id must be nonempty');
    }
    return stage.id;
  });
  if (new Set(stageIds).size !== stageIds.length) throw new Error('duplicate stage id');
  const selected = boundedArray(points, 'points').map(point => ({
    x: integer(point?.x, 'point.x'), y: integer(point?.y, 'point.y'),
  }));
  if (new Set(selected.map(p => `${p.x},${p.y}`)).size !== selected.length) {
    throw new Error('duplicate point');
  }
  const totalBytes = multiply(multiply(selected.length, stageIds.length), stride);
  if (totalBytes > MAX_BYTES) throw new Error('probe output exceeds 1 MiB budget');
  const transport = capture?.transport?.plan;
  const scratchBytes = integer(transport?.scratchBytes, 'scratchBytes');
  if (!Array.isArray(transport?.tiles) || transport.tiles.length === 0) {
    throw new Error('tiles must be nonempty');
  }
  const tiles = transport.tiles.map(tile => {
    const x = integer(tile?.x, 'tile.x');
    const y = integer(tile?.y, 'tile.y');
    const tileWidth = integer(tile?.width, 'tile.width', 1);
    const tileHeight = integer(tile?.height, 'tile.height', 1);
    const endX = add(x, tileWidth);
    const endY = add(y, tileHeight);
    if (endX > width || endY > height) throw new Error('tile outside view');
    return { x, y, width: tileWidth, endX, endY };
  });
  const owners = selected.map(point => {
    if (point.x < offset || point.x >= viewEnd || point.y >= height
        || point.x >= targetWidth || point.y >= targetHeight) {
      throw new Error('point outside view or target');
    }
    const localX = point.x - offset;
    let owner;
    tiles.forEach((tile, tileIndex) => {
      if (localX < tile.x || localX >= tile.endX || point.y < tile.y || point.y >= tile.endY) return;
      if (owner !== undefined) throw new Error('ambiguous tile coverage');
      const recordIndex = add(multiply(point.y - tile.y, tile.width), localX - tile.x);
      const sourceOffset = multiply(recordIndex, stride);
      if (add(sourceOffset, stride) > scratchBytes) throw new Error('record exceeds scratchBytes');
      owner = { tileIndex, sourceOffset };
    });
    if (owner === undefined) throw new Error('point has no containing tile');
    return owner;
  });
  const copies = [];
  tiles.forEach((_, tileIndex) => {
    stageIds.forEach((_, stageIndex) => {
      owners.forEach((owner, pointIndex) => {
        if (owner.tileIndex !== tileIndex) return;
        copies.push({ tileIndex, stageIndex, pointIndex, sourceOffset: owner.sourceOffset,
          destinationOffset: copies.length * stride, byteLength: stride });
      });
    });
  });
  return { schemaVersion: 1, kind: 'specular-stage-probe-plan', recordStride: stride,
    points: selected, stageIds, totalBytes, copies };
}

export function decodeSpecularStageProbe(plan, bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength !== plan.totalBytes) {
    throw new Error('bytes must be Uint8Array with exact plan.totalBytes extent');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return plan.copies.map(copy => {
    const words = [];
    for (let offset = 0; offset < copy.byteLength; offset += 4) {
      words.push(view.getUint32(copy.destinationOffset + offset, true));
    }
    if (words.every(word => word === 0xdeadbeef)) throw new Error('unwritten sentinel record');
    const point = plan.points[copy.pointIndex];
    return { pointIndex: copy.pointIndex, x: point.x, y: point.y,
      stageId: plan.stageIds[copy.stageIndex], stageIndex: copy.stageIndex,
      tileIndex: copy.tileIndex, words };
  });
}
