import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createEngineVmHost, loadEngineScripts, resolveDefaultAssetRoot } from './earth-terrain-assets.mjs';
import { createGlobalReliefTransfer } from '../../tools/global-relief-transfer.mjs';
import { GLOBAL_RELIEF_CONTRACT as contract } from '../../engine/terrain/global-relief-contract.mjs';

/** Build-time only: embed the permanent global parent, not a local terrain patch. */
export function exportDefaultRelief(outDir) {
  if (typeof outDir !== 'string' || !outDir.trim()) {
    throw new Error('Usage: node native/tools/export-default-relief.mjs OUT_DIR');
  }
  const sourceDir = join(resolveDefaultAssetRoot(), 'assets/world/terrain/global');
  const metadata = JSON.parse(readFileSync(join(sourceDir, 'relief-10min.json'), 'utf8'));
  if (metadata.version !== 1 || metadata.file !== 'relief-10min.airdem'
    || metadata.width !== 2160 || metadata.height !== 1080
    || metadata.verticalCrs !== contract.VERTICAL_CRS || metadata.verticalDatum !== 'EGM2008'
    || metadata.horizontalCrs !== 4326 || metadata.registration !== 'pixel-area') {
    throw new Error('Default relief source filename, schema, dimensions or datum mismatch');
  }
  const source = readFileSync(join(sourceDir, 'relief-10min.airdem'));
  const sourceSha256 = createHash('sha256').update(source).digest('hex');
  if (metadata.bytes !== contract.SOURCE_HEADER_BYTES + metadata.width * metadata.height * 4
    || source.byteLength !== metadata.bytes || sourceSha256 !== metadata.sha256) {
    throw new Error('Default relief source byte count or SHA256 mismatch');
  }
  const { context, window } = createEngineVmHost();
  loadEngineScripts(context, ['world.js', 'bodies.js']);
  const radius = window.EngineBodies.createDefaultWorld().primaryContext.radius;
  const { manifest, payload } = createGlobalReliefTransfer(source, radius);
  if (manifest.width !== metadata.width || manifest.height !== metadata.height
    || manifest.verticalCrs !== metadata.verticalCrs) {
    throw new Error('Default relief binary dimensions or datum disagree with source metadata');
  }
  const output = resolve(outDir);
  // Never replace permanent source assets, even if the CLI receives their directory.
  if (output === resolve(sourceDir)) throw new Error('OUT_DIR must not be the permanent source directory');
  mkdirSync(output, { recursive: true });
  writeFileSync(join(output, 'global-relief-default.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  writeFileSync(join(output, 'global-relief-default.bin'), payload);
  return manifest;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  if (process.argv.length !== 3) {
    throw new Error('Usage: node native/tools/export-default-relief.mjs OUT_DIR');
  }
  exportDefaultRelief(process.argv[2]);
}
