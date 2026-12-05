import { createHash } from 'node:crypto';
import { decodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { GLOBAL_RELIEF_CONTRACT as contract } from '../engine/terrain/global-relief-contract.mjs';
import { createFineRelief, FINE_SIZE } from '../engine/terrain/fine-relief.mjs';
import { assertRegionalReliefPacket } from '../engine/terrain/relief-source-capability.mjs';

/** Distinct manifest kind so overview-v1 admission cannot consume regional payloads. */
export const REGIONAL_FINE_RELIEF_KIND = 'air-regional-relief-fine-transfer';

function canonicalBodyRadius(bodyRadius) {
  if (!Number.isFinite(bodyRadius) || bodyRadius < contract.MIN_BODY_RADIUS_M) {
    throw new RangeError('Relief transfer body radius is invalid');
  }
}

function regionBounds(tileX, tileY) {
  return {
    regionTileX: tileX,
    regionTileY: tileY,
    regionSouth: 90 - (tileY + 2) * 5,
    regionNorth: 90 - tileY * 5,
    regionWest: tileX * 5 - 180,
    regionEast: tileX * 5 - 170,
  };
}

/** Package the actual shared field producer's words, never a second sampler. */
export function createGlobalReliefTransfer(sourceBytes, bodyRadius) {
  const field = decodeGlobalRelief(sourceBytes);
  const words = field.gpuPacket(bodyRadius);
  if (!(words[contract.LIPSCHITZ_WORD] >= 1 && words[contract.LIPSCHITZ_WORD] <= contract.MAX_LIPSCHITZ)) {
    throw new RangeError('Global relief exceeds the shared shader Lipschitz domain');
  }
  const payload = new Uint8Array(words.length * 4);
  const view = new DataView(payload.buffer);
  for (let i = 0; i < words.length; i++) view.setFloat32(i * 4, words[i], true);
  const hash = bytes => createHash('sha256').update(bytes).digest('hex');
  const manifest = Object.freeze({
    schemaVersion: contract.TRANSFER_SCHEMA,
    kind: contract.KIND,
    encoding: contract.ENCODING,
    verticalCrs: contract.VERTICAL_CRS,
    bodyRadius,
    width: field.width,
    height: field.height,
    gpuVersion: contract.VERSION,
    sourceBytes: sourceBytes.byteLength,
    sourceSha256: hash(sourceBytes),
    payloadBytes: payload.byteLength,
    payloadSha256: hash(payload),
  });
  return { manifest, payload };
}

/** Serialize createFineRelief().gpuPacket after shared regional-v1 schema admission. */
export function createRegionalFineReliefTransfer(parentSourceBytes, tileBytes, region, bodyRadius) {
  canonicalBodyRadius(bodyRadius);
  if (!Number.isInteger(region?.x) || region.x < 0 || region.x >= 72
      || !Number.isInteger(region?.y) || region.y < 1 || region.y > 33) {
    throw new RangeError('Regional fine relief tile address');
  }
  if (!Array.isArray(tileBytes) || tileBytes.length !== 4
      || tileBytes.some(bytes => !(bytes instanceof Uint8Array))) {
    throw new TypeError('Regional fine relief requires four tile byte arrays');
  }
  const parent = decodeGlobalRelief(parentSourceBytes);
  const field = createFineRelief(parent, tileBytes, { ...region, radius: bodyRadius });
  const words = field.gpuPacket(bodyRadius);
  assertRegionalReliefPacket(words);
  if (words[9] === 0 || words[10] !== FINE_SIZE || words[15] !== 0 || words[0] !== 1) {
    throw new RangeError('Regional fine relief producer returned a non-fine or point packet');
  }
  const payload = new Uint8Array(words.length * 4);
  const view = new DataView(payload.buffer);
  for (let i = 0; i < words.length; i++) view.setFloat32(i * 4, words[i], true);
  const hash = bytes => createHash('sha256').update(bytes).digest('hex');
  const sourceHash = createHash('sha256').update(parentSourceBytes);
  let sourceBytes = parentSourceBytes.byteLength;
  for (const bytes of tileBytes) {
    sourceHash.update(bytes);
    sourceBytes += bytes.byteLength;
  }
  const manifest = Object.freeze({
    schemaVersion: contract.TRANSFER_SCHEMA,
    kind: REGIONAL_FINE_RELIEF_KIND,
    encoding: contract.ENCODING,
    verticalCrs: contract.VERTICAL_CRS,
    bodyRadius,
    width: words[2],
    height: words[3],
    gpuVersion: contract.VERSION,
    ...regionBounds(region.x, region.y),
    sourceBytes,
    sourceSha256: sourceHash.digest('hex'),
    payloadBytes: payload.byteLength,
    payloadSha256: hash(payload),
  });
  return { manifest, payload };
}
