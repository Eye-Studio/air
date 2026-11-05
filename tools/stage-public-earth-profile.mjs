import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, join, isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';

export const PUBLIC_PROFILE_REVISION = 'f5fc94157fa56374d87fdf42c52638476e01f988';
const expectedBundles = Object.freeze({
  app: ['app.8019e37a41.js', '8019e37a418d9f337ac49ee5703cbfa013940dc632e1587416ba2e2eec8f88ad'],
  character: ['character.cff0dc78bd.js', 'cff0dc78bd9590a86f4eb0fd92815a3761c9b1aefbf67e94b8a78a8c3444d795'],
  css: ['styles.be87a848e6.css', 'be87a848e690be80084831916cbf3ae0b314c8a68e87cf9f8fa7678ea27d6917'],
});
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

export function validatePublicProfileInput(info, html) {
  if (info?.revision !== PUBLIC_PROFILE_REVISION) throw Error('Public revision changed; inspect before profiling');
  const keys = Object.keys(info.bundles ?? {}).sort();
  if (JSON.stringify(keys) !== '["app","character","css"]'
      || keys.some(key => info.bundles[key] !== expectedBundles[key][0])) throw Error('Pinned public bundle inventory required');
  const bases = html.match(/<base\b[^>]*>/gi) ?? [];
  if (bases.length !== 1 || !/^<base\s+href="\/"\s*\/?\s*>$/i.test(bases[0])) throw Error('Exactly one effective root base URL required');
}

/** Change only the existing burst admission, never precisionQA or render policy.
 * Pinned public bundle grammar is intentional: drift requires a new review.
 */
export function admitOrdinaryPublicBurst(source) {
  const pattern = /const ([_\w$]+)=([_\w$]+)&&([_\w$]+)&&new URLSearchParams\(location\['search'\]\)\['get'\]\('gpuBurst'\)==='1'/g;
  const matches = [...source.matchAll(pattern)];
  if (matches.length !== 1) throw Error('Exactly one pinned public burst admission required');
  const [old, variable, precision, perf] = matches[0];
  const condition = `(()=>{const p=new URLSearchParams(location.search);return ['localhost','127.0.0.1','[::1]'].includes(location.hostname)&&p.getAll('framePerf').length===1&&p.get('framePerf')==='1'&&p.getAll('gpuBurst').length===1&&p.get('gpuBurst')==='1'&&p.getAll('gpuBurstStart').length===1&&p.get('gpuBurstStart')==='manual'})()`;
  const replacement = `const ${variable}=(${precision}&&${perf}&&new URLSearchParams(location['search'])['get']('gpuBurst')==='1'||${condition})`;
  const bootPattern = new RegExp(`if\\(${precision}&&\\((await [\\s\\S]{1,500}?),${variable}\\)\\)`, 'g');
  const boots = [...source.matchAll(bootPattern)];
  if (boots.length !== 1) throw Error('Exactly one pinned burst-control boot guard required');
  const bootOld = boots[0][0];
  const bootReplacement = `if((${precision}&&(${boots[0][1]}),${variable}))`;
  return { source: source.replace(old, replacement).replace(bootOld, bootReplacement), old, replacement, bootOld, bootReplacement };
}

export async function stagePublicEarthProfile(host, name) {
  if (!host || !isAbsolute(host) || !/^[a-z0-9-]+$/.test(name ?? '')) throw Error('Absolute host dist and unique name required');
  const root = resolve(host);
  const get = async path => {
    const response = await fetch('https://airengine.tech/' + path);
    if (!response.ok) throw Error(`HTTP ${response.status}: ${path}`);
    return Buffer.from(await response.arrayBuffer());
  };
  const info = JSON.parse(await get('build-info.json'));
  let html = (await get('ground/')).toString();
  validatePublicProfileInput(info, html);
  const directory = join(root, 'tests', name);
  await mkdir(directory);
  const bundles = {};
  for (const [kind, file] of Object.entries(info.bundles)) {
    const bytes = await get(file), hash = sha(bytes);
    if (hash !== expectedBundles[kind][1]) throw Error('Pinned public content digest mismatch: ' + file);
    const local = kind === 'app' ? 'app.profile.js' : file;
    let output = bytes;
    if (kind === 'app') {
      const patched = admitOrdinaryPublicBurst(bytes.toString());
      output = Buffer.from(patched.source);
      await writeFile(join(directory, 'app.public.js'), bytes, { flag: 'wx' });
      bundles.admission = { old: patched.old, replacement: patched.replacement,
        bootOld: patched.bootOld, bootReplacement: patched.bootReplacement };
    }
    await writeFile(join(directory, local), output, { flag: 'wx' });
    if (!html.includes(file)) throw Error('Missing HTML bundle: ' + file);
    html = html.replaceAll(file, `tests/${name}/${local}`);
    bundles[kind] = { file, publicSha256: hash, stagedSha256: sha(output), bytes: bytes.length };
  }
  // Dependencies/assets remain at the existing HTTPS host root. This is a
  // production-code replay with LOCAL data, not public data-delivery acceptance.
  const downloadHelper = await readFile(new URL('../tests/helpers/public-earth-profile-download.mjs', import.meta.url));
  await writeFile(join(directory, 'download.mjs'), downloadHelper, { flag: 'wx' });
  html = html.replace('</body>', `<script type="module" src="/tests/${name}/download.mjs"></script></body>`);
  await writeFile(join(directory, 'index.html'), html, { flag: 'wx' });
  const receipt = { revision: info.revision, builtAt: info.builtAt, bundles,
    scope: 'Published JS with only loopback manual burst admission changed; local host assets, not public data/FPS acceptance',
    downloadHelperSha256: sha(downloadHelper), hostBuild: JSON.parse(await readFile(join(root, 'build-info.json'))).revision };
  await writeFile(join(directory, 'receipt.json'), JSON.stringify(receipt, null, 2), { flag: 'wx' });
  return receipt;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  console.log(JSON.stringify(await stagePublicEarthProfile(...process.argv.slice(2)), null, 2));
}
