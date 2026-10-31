import { readFile, mkdir, writeFile, readdir, copyFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';
import { build } from 'esbuild';
const root = resolve(import.meta.dirname, '..'), [profile, directory, baseDirectory, ...extra] = process.argv.slice(2);
const profiles = {
  'point-core': { module: 'point-core-short-circuit', name: 'Point-core parent short circuit', exportName: 'applyPointCoreShortCircuitGraph' },
  'point-summary': { module: 'point-summary-qa', name: 'Exact point summaries / SpecularExpand only', exportName: 'applySpecularPointSummaryGraph', bundle: true, pointSummaryOwner: true },
  'shadow-funnel': { module: 'directional-shadow-funnel', name: 'Directional shadow source funnel / Specular solar only', exportName: 'applyDirectionalShadowFunnel', file: 'specular-solar-lighting.wgsl' },
  'deferred-normal': { module: 'deferred-global-normal', name: 'Deferred winning global normal / SpecularExpand only', exportName: 'applyDeferredGlobalNormalGraph' },
  'parent-erp': { module: 'parent-erp-directional', name: 'Local ERP parent directional bound', exportName: 'applyParentERPDirectionalGraph' },
  'blend-erp': { module: 'blend-erp-directional', name: 'Local ERP composed blend bound', exportName: 'applyBlendERPDirectionalGraph', bundle: true },
};
const selected = Object.hasOwn(profiles, profile) ? profiles[profile] : null;
if (!selected || extra.length) throw Error('Expected comparison profile and optional served dist directory');
const dist = resolve(directory || join(root, 'dist'));
const base = baseDirectory ? resolve(baseDirectory) : dist;
const info = JSON.parse(await readFile(join(base, 'build-info.json'), 'utf8'));
if (!/^[a-f0-9]{40}$/.test(info.revision) || info.dirty !== false) throw Error('Clean local base artifact required');
const prepared = [];
async function source(path, prefix, extension, bundle = false) {
  const bytes = bundle
    ? Buffer.from((await build({ entryPoints: [join(root, path)], bundle: true,
      platform: 'browser', format: 'esm', write: false, legalComments: 'none' })).outputFiles[0].contents)
    : await readFile(join(root, path));
  if (bytes.length < 100 || bytes.length > 64 * 1024) throw Error('Comparison source budget');
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const target = extension === 'html' ? `${prefix}.html` : `${prefix}.${sha256.slice(0, 10)}.mjs`;
  prepared.push({ target, bytes, sha256 }); return './' + target;
}
await source('tests/transport-comparison-runtime.html', 'transport-comparison-runtime', 'html');
const candidateModule = await source(`tools/candidates/${selected.module}.mjs`, 'transport-candidate', 'mjs', selected.bundle);
const hostModule = await source('tools/candidates/transport-comparison-host.mjs', 'transport-comparison-host', 'mjs');
const config = { id: profile, name: selected.name, candidateModule, hostModule, exportName: selected.exportName,
  ...(selected.pointSummaryOwner ? { pointSummaryOwner: true } : {}),
  allowedFiles: [selected.file || 'specular-expand.wgsl'], baseRevision: info.revision,
  scope: 'Loopback single-stage comparison; ordinary bundle/build-info unchanged',
  files: prepared.map(({ target, bytes, sha256 }) => ({ target, bytes: bytes.length, sha256 })) };
const targetRoot = join(dist, 'ground'); await mkdir(targetRoot, { recursive: true });
if (baseDirectory) {
  const html = await readFile(join(base, 'ground/index.html'));
  config.gameHTML = { path: './transport-comparison-base.html', sha256: createHash('sha256').update(html).digest('hex') };
  config.bundleFiles = [];
  config.sceneResourceScope = 'Scene assets/services resolve on destination server; paired runtime must verify actual data/settings identity. Not a frozen asset cohort.';
  await writeFile(join(targetRoot, 'transport-comparison-base.html'), html);
  for (const name of (await readdir(base)).filter(name => /\.[a-f0-9]{10}\.(js|mjs|css)$/.test(name))) {
    const bytes = await readFile(join(base, name)), sha256 = createHash('sha256').update(bytes).digest('hex');
    if (!name.includes('.' + sha256.slice(0, 10) + '.')) throw Error('Bundle content/name mismatch: ' + name);
    await copyFile(join(base, name), join(dist, name));
    if (createHash('sha256').update(await readFile(join(dist, name))).digest('hex') !== sha256) throw Error('Bundle copy drift');
    config.bundleFiles.push({ path: '/' + name, sha256, bytes: bytes.length });
  }
  for (const match of html.toString('utf8').matchAll(/<(script|link)\b[^>]*(?:src|href)=["']([^"']+)["'][^>]*>/g)) {
    if (match[1] !== 'script' && !/\.css$/.test(match[2])) continue;
    const path = '/' + match[2].replace(/^\//, '');
    if (!config.bundleFiles.some(file => file.path === path)) throw Error('HTML dependency outside verified bundle cohort: ' + path);
  }
}
for (const { target, bytes } of prepared) await writeFile(join(targetRoot, target), bytes);
await writeFile(join(targetRoot, 'transport-comparison-config.json'), JSON.stringify(config, null, 2) + '\n');
console.log(JSON.stringify(config, null, 2));
