import { writeFileSync } from 'node:fs';
import {
  INDEXED_BMNG_CONTRACT,
  INDEXED_BMNG_METADATA_BYTE_LIMIT,
  INDEXED_BMNG_PACK_ROOT_REL,
  INDEXED_BMNG_TILE_BYTE_LIMIT,
  INDEXED_BMNG_TILE_SIZE,
  indexedBmngZ7WindowPlan,
} from '../../tools/helpers/indexed-bmng-imagery-contract.mjs';

if (!process.argv[2]) throw new Error('Expected output path');

const WINDOW_TILES_PER_AXIS = 2;
const windowPlan = indexedBmngZ7WindowPlan(127, 47);
const TERRAIN_ATLAS_SIZE = INDEXED_BMNG_TILE_SIZE * WINDOW_TILES_PER_AXIS;
if (windowPlan.width !== TERRAIN_ATLAS_SIZE || windowPlan.height !== TERRAIN_ATLAS_SIZE) {
  throw new Error('indexed BMNG terrain atlas size contract mismatch');
}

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
  `pub const METADATA_BYTE_LIMIT: usize = ${usize(INDEXED_BMNG_METADATA_BYTE_LIMIT)};`,
  `pub const TILE_BYTE_LIMIT: usize = ${usize(INDEXED_BMNG_TILE_BYTE_LIMIT)};`,
  `pub const TILE_SIZE: u32 = ${INDEXED_BMNG_TILE_SIZE};`,
  `pub const WINDOW_TILES_PER_AXIS: u32 = ${WINDOW_TILES_PER_AXIS};`,
  `pub const TERRAIN_ATLAS_SIZE: u32 = ${TERRAIN_ATLAS_SIZE};`,
];

writeFileSync(process.argv[2], `${lines.join('\n')}\n`);