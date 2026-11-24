import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { stageNativeRuntimeAssets } from './native-runtime-assets-package.mjs';

export { portableAssetId, validateAssetInventory } from './native-runtime-assets-package.mjs';

/** Stage APK asset inputs only, not an APK or a redistribution clearance. */
export async function stageAndroidAssets(options) {
  return { ...await stageNativeRuntimeAssets(options), apkBuilt: false };
}

function parseAndroidAssetsCli(argv) {
  if (argv.length === 2) {
    return { rocketPath: argv[0], destination: argv[1], characterLodPackageDir: null };
  }
  if (argv.length === 4 && argv[2] === '--character-lod-package') {
    if (!argv[3] || argv[3].startsWith('--')) {
      throw Error('--character-lod-package requires a filesystem path');
    }
    return { rocketPath: argv[0], destination: argv[1], characterLodPackageDir: argv[3] };
  }
  throw Error(
    'Usage: node tools/android-assets-package.mjs <generated-rocket-mission.json> <new-output-directory>'
      + ' [--character-lod-package <cooked-dir>]',
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const args = parseAndroidAssetsCli(process.argv.slice(2));
  const rocket = JSON.parse(await readFile(args.rocketPath, 'utf8'));
  const result = await stageAndroidAssets({
    destination: args.destination,
    rocket,
    characterLodPackageDir: args.characterLodPackageDir,
  });
  console.log(JSON.stringify({ files: result.manifest.files.length, bytes: result.bytes,
    manifestSha256: result.manifestSha256, publicationReady: false, apkBuilt: false }, null, 2));
}
