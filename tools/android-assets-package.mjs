import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { stageNativeRuntimeAssets } from './native-runtime-assets-package.mjs';

export { portableAssetId, validateAssetInventory } from './native-runtime-assets-package.mjs';

/** Stage APK asset inputs only, not an APK or a redistribution clearance. */
export async function stageAndroidAssets(options) {
  return { ...await stageNativeRuntimeAssets(options), apkBuilt: false };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  if (process.argv.length !== 4) throw Error('Usage: node tools/android-assets-package.mjs <generated-rocket-mission.json> <new-output-directory>');
  const rocket = JSON.parse(await readFile(process.argv[2], 'utf8'));
  const result = await stageAndroidAssets({ destination: process.argv[3], rocket });
  console.log(JSON.stringify({ files: result.manifest.files.length, bytes: result.bytes,
    manifestSha256: result.manifestSha256, publicationReady: false, apkBuilt: false }, null, 2));
}
