import { writeFileSync } from 'node:fs';
import { IMAGERY_ZOOM_HEIGHT_SCALE_M, IMAGERY_ZOOM_HEIGHT_FLOOR_M } from '../../engine/world/planet-surface-source.mjs';
import {
  INDEXED_BMNG_CONTRACT,
  INDEXED_BMNG_METADATA_BYTE_LIMIT,
  INDEXED_BMNG_PACK_ROOT_REL,
  INDEXED_BMNG_TILE_BYTE_LIMIT,
  INDEXED_BMNG_TILE_SIZE,
} from '../../tools/helpers/indexed-bmng-imagery-contract.mjs';

if (!process.argv[2]) throw new Error('Expected output path');

const usize = value => {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error('Invalid usize contract value');
  return String(value);
};

const lines = [
  '// Generated from tools/helpers/indexed-bmng-imagery-contract.mjs.',
  `pub const PACK_ROOT_REL: &str = ${JSON.stringify(INDEXED_BMNG_PACK_ROOT_REL)};`,
  `pub const RECIPE: &str = ${JSON.stringify(INDEXED_BMNG_CONTRACT.recipe)};`,
  `pub const MANIFEST_BYTES: usize = ${usize(INDEXED_BMNG_CONTRACT.manifestBytes)};`,
  `pub const MANIFEST_SHA256: &str = ${JSON.stringify(INDEXED_BMNG_CONTRACT.manifestSha256)};`,
  `pub const BASE_MANIFEST_SHA256: &str = ${JSON.stringify(INDEXED_BMNG_CONTRACT.baseManifestSha256)};`,
  `pub const SOURCE_SHA256: &str = ${JSON.stringify(INDEXED_BMNG_CONTRACT.sourceSha256)};`,
  `pub const MIN_ZOOM: u32 = ${INDEXED_BMNG_CONTRACT.minZoom};`,
  `pub const MAX_ZOOM: u32 = ${INDEXED_BMNG_CONTRACT.maxZoom};`,
  `pub const ZOOM_HEIGHT_SCALE_M: f64 = ${usize(IMAGERY_ZOOM_HEIGHT_SCALE_M)}.0;`,
  `pub const ZOOM_HEIGHT_FLOOR_M: f64 = ${usize(IMAGERY_ZOOM_HEIGHT_FLOOR_M)}.0;`,
  `pub const METADATA_BYTE_LIMIT: usize = ${usize(INDEXED_BMNG_METADATA_BYTE_LIMIT)};`,
  `pub const TILE_BYTE_LIMIT: usize = ${usize(INDEXED_BMNG_TILE_BYTE_LIMIT)};`,
  `pub const TILE_SIZE: u32 = ${INDEXED_BMNG_TILE_SIZE};`,
];

writeFileSync(process.argv[2], `${lines.join('\n')}\n`);
