import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { extractScripts, concatenateClassic, minifyJs, obfuscate, buildHtml } from './build.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const BORROWED_ASSETS = Object.freeze({
  character: 'character.ad414e9e11.js',
  css: 'styles.be87a848e6.css',
});
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

export function validatePrefix(prefix) {
  if (typeof prefix !== 'string' || !/^\/(?:[A-Za-z0-9_-]+\/)+$/.test(prefix)) {
    throw new Error('URL prefix must be an absolute, non-root directory URL without queries or escapes');
  }
  return prefix;
}

const contains = (parent, child) => {
  const rel = relative(parent, child);
  return rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`));
};

export function validatePaths(stagingDir, runtimeDir, root = ROOT) {
  if (!stagingDir || !runtimeDir || !isAbsolute(stagingDir) || !isAbsolute(runtimeDir)) {
    throw new Error('Explicit absolute staging and runtime directories are required');
  }
  const staging = resolve(stagingDir);
  const runtime = resolve(runtimeDir);
  if (contains(staging, resolve(root)) || contains(staging, runtime)) {
    throw new Error('Staging must not contain the source or runtime root');
  }
  return { staging, runtime };
}

export function verifyAssetBytes(name, bytes) {
  if (!Object.values(BORROWED_ASSETS).includes(name)) throw new Error(`Unapproved borrowed asset: ${name}`);
  return verifyFilenameHash(name, bytes);
}

export function verifyFilenameHash(name, bytes) {
  if (!/^(?:character|styles)\.[0-9a-f]{10}\.(?:js|css)$/.test(name)) throw new Error('Invalid hashed asset filename');
  const hash = sha256(bytes);
  if (!bytes.length || hash.slice(0, 10) !== name.split('.')[1]) {
    throw new Error(`Borrowed asset SHA256 filename mismatch: ${name}`);
  }
  return { file: name, sha256: hash, bytes: bytes.length };
}

export function validateProvenance(revision, dirty) {
  if (!/^[a-f0-9]{40}$/i.test(revision ?? '') || typeof dirty !== 'boolean') {
    throw new Error('Explicit full source revision and boolean source dirty state are required');
  }
  return { revision, dirty, authority: 'caller-supplied; no Git commands executed' };
}

export function stagingHtml(html, { prefix, appName }) {
  validatePrefix(prefix);
  if (!/^app\.[a-f0-9]{10}\.js$/.test(appName)) throw new Error('Invalid app bundle name');
  if (/<base\b/i.test(html)) throw new Error('Source HTML must not override the production asset base');
  if (!/<head>/i.test(html) || !/<\/body>/i.test(html)) throw new Error('Missing source HTML head/body');
  return buildHtml(html, {
    cssHref: prefix + BORROWED_ASSETS.css,
    appSrc: prefix + appName,
    characterSrc: prefix + BORROWED_ASSETS.character,
  }).replace(/<head>/i, '<head>\n  <base href="/" />');
}

function admitScripts(html) {
  const scripts = extractScripts(html);
  if (!scripts.classic.length || scripts.modules.length !== 1) throw new Error('Expected classic scripts and exactly one character module');
  for (const src of [...scripts.classic, ...scripts.modules]) {
    if (!/^[A-Za-z0-9_/-]+\.(?:js|mjs)$/.test(src) || src.startsWith('/') || src.split('/').includes('..')) {
      throw new Error(`Non-local source script: ${src}`);
    }
  }
  return scripts;
}

// No data cook, settings injection, server, or output cleanup belongs in this tool.
export async function prepareOrdinarySourceQa({ stagingDir, urlPrefix, runtimeDir, sourceRevision, sourceDirty }) {
  const provenance = validateProvenance(sourceRevision, sourceDirty);
  validatePrefix(urlPrefix);
  validatePaths(stagingDir, runtimeDir);
  const runtime = await realpath(runtimeDir);
  await mkdir(stagingDir, { recursive: true });
  const staging = await realpath(stagingDir);
  validatePaths(staging, runtime, await realpath(ROOT));
  if ((await readdir(staging)).length) throw new Error('Staging directory must be empty; no files will be removed');
  const borrowed = {};
  const borrowedBytes = {};
  for (const [kind, name] of Object.entries(BORROWED_ASSETS)) {
    const bytes = await readFile(join(runtime, name));
    borrowed[kind] = verifyAssetBytes(name, bytes);
    borrowedBytes[name] = bytes;
  }
  const html = await readFile(join(ROOT, 'index.html'), 'utf8');
  const scripts = admitScripts(html);
  const inputs = ['index.html', 'tools/build.mjs', 'tools/prepare-ordinary-source-qa.mjs', ...scripts.classic];
  const snapshot = async () => Object.fromEntries(await Promise.all(inputs.map(async src =>
    [src, sha256(await readFile(join(ROOT, src)))])));
  const sourceHashes = await snapshot();
  if (sourceHashes['index.html'] !== sha256(html)) throw new Error('Source HTML changed during staging');
  const code = await concatenateClassic(scripts.classic);
  const app = obfuscate(await minifyJs(code, { format: 'iife', banner: '/* project-air */' }));
  if (JSON.stringify(sourceHashes) !== JSON.stringify(await snapshot())) throw new Error('Source changed during staging; retry after coordinator edits finish');
  const appHash = sha256(app);
  const appName = `app.${appHash.slice(0, 10)}.js`;
  const outputHtml = stagingHtml(html, { prefix: urlPrefix, appName });
  const receipt = {
    schemaVersion: 1, purpose: 'ordinary-source-qa-not-public-delivery',
    builtAt: new Date().toISOString(), sourceRoot: ROOT, source: provenance,
    sourceHashes, runtimeDir: runtime, urlPrefix, assetBase: '/',
    app: { file: appName, sha256: appHash, bytes: Buffer.byteLength(app) },
    borrowed, htmlSha256: sha256(outputHtml),
    pipeline: 'tools/build.mjs: concatenateClassic -> minifyJs(iife, project-air banner) -> obfuscate',
  };
  for (const [name, bytes] of Object.entries(borrowedBytes)) await writeFile(join(staging, name), bytes, { flag: 'wx' });
  await writeFile(join(staging, appName), app, { flag: 'wx' });
  await writeFile(join(staging, 'index.html'), outputHtml, { flag: 'wx' });
  await writeFile(join(staging, 'source-qa-provenance.json'), JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' });
  return receipt;
}

export function parseArgs(args) {
  const allowed = ['staging-dir', 'url-prefix', 'runtime-dir', 'source-revision', 'source-dirty'];
  const values = {};
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i].replace(/^--/, '');
    if (args[i] !== `--${key}` || !allowed.includes(key) || values[key] !== undefined || !args[i + 1] || args[i + 1].startsWith('--')) {
      throw new Error('Expected unique --staging-dir, --url-prefix, --runtime-dir, --source-revision and --source-dirty true|false');
    }
    values[key] = args[i + 1];
  }
  if (allowed.some(key => values[key] === undefined) || !['true', 'false'].includes(values['source-dirty'])) throw new Error('All staging/provenance arguments are required');
  return { stagingDir: values['staging-dir'], urlPrefix: values['url-prefix'], runtimeDir: values['runtime-dir'],
    sourceRevision: values['source-revision'], sourceDirty: values['source-dirty'] === 'true' };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  prepareOrdinarySourceQa(parseArgs(process.argv.slice(2))).then(receipt => {
    console.log(JSON.stringify({ app: receipt.app.file, url: receipt.urlPrefix, provenance: 'source-qa-provenance.json' }));
  }).catch(error => { console.error(error.message); process.exitCode = 1; });
}
