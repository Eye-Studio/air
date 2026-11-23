#!/usr/bin/env node
/**
 * Isolated Rocket cohort QA stager (not production build / deploy).
 * Reuses production build-info helpers and the same prelude/app/character/css
 * packaging algorithm as tools/build.mjs; mirrors TEMP
 * rocket-prelude-stage-tools/rebuild-candidate-correlation.mjs for readonly
 * asset junctions. Explicit clean source + expected revision; new output only
 * under D:/Air-QA-Temp-20261120; never deletes/overwrites; never accepts
 * AIR_BUILD_REVISION. Asset input provenance is recorded separately from
 * source/output bundle hashes.
 *
 * Usage:
 *   node tools/stage-rocket-cohort-qa.mjs \
 *     --source <cleanGitRoot> \
 *     --expected-revision <full40hex|uniquePrefix> \
 *     [--assets <distWith assets/pkg/shaders/vendor>] \
 *     [--deps <packageRootWith node_modules>] \
 *     [--output-root D:/Air-QA-Temp-20261120]
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { access, cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_OUTPUT_ROOT = 'D:/Air-QA-Temp-20261120';
const DEFAULT_ASSETS = join(
  DEFAULT_OUTPUT_ROOT,
  'forest-wasm-built-candidate-a51ecd85/sandbox/dist',
);
const DEFAULT_DEPS = join(
  DEFAULT_OUTPUT_ROOT,
  'forest-wasm-built-candidate-a51ecd85/sandbox',
);
const ASSET_LINKS = Object.freeze(['assets', 'pkg', 'shaders', 'vendor']);

const OBFUSCATOR_OPTIONS = Object.freeze({
  compact: true,
  controlFlowFlattening: false,
  deadCodeInjection: false,
  debugProtection: false,
  disableConsoleOutput: false,
  identifierNamesGenerator: 'hexadecimal',
  renameGlobals: false,
  selfDefending: false,
  stringArray: false,
  stringArrayCallsTransform: false,
  stringArrayEncoding: ['base64'],
  stringArrayThreshold: 0.75,
  transformObjectKeys: false,
  unicodeEscapeSequence: false,
});

const ORDERED_SCRIPT_RE = /<script([^>]*)\bsrc=["']([^"']+)["'][^>]*><\/script>/gi;

function usage(message) {
  if (message) console.error(message);
  console.error(`Usage: node tools/stage-rocket-cohort-qa.mjs --source <path> --expected-revision <sha> [--assets <dist>] [--deps <pkgRoot>] [--output-root ${DEFAULT_OUTPUT_ROOT}]`);
  process.exit(2);
}

function parseArgs(argv) {
  const out = {
    source: null,
    expectedRevision: null,
    assets: DEFAULT_ASSETS,
    deps: DEFAULT_DEPS,
    outputRoot: DEFAULT_OUTPUT_ROOT,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = argv[i + 1];
    const take = () => {
      if (!next || next.startsWith('--')) usage(`Missing value for ${arg}`);
      i += 1;
      return next;
    };
    if (arg === '--source') out.source = take();
    else if (arg === '--expected-revision') out.expectedRevision = take();
    else if (arg === '--assets') out.assets = take();
    else if (arg === '--deps') out.deps = take();
    else if (arg === '--output-root') out.outputRoot = take();
    else if (arg === '--help' || arg === '-h') usage();
    else usage(`Unknown argument: ${arg}`);
  }
  if (!out.source || !out.expectedRevision) usage('Required: --source and --expected-revision');
  return out;
}

function abs(path) {
  return resolve(isAbsolute(path) ? path : join(process.cwd(), path));
}

async function exists(path) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

const contentHash = (buf) => createHash('sha256').update(buf).digest('hex').slice(0, 10);
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

function stripQuery(url) {
  return url.split('?')[0];
}

/** Production extractScripts (tools/build.mjs) — pure HTML parse, no esbuild. */
export function extractScripts(html) {
  const classicBefore = [];
  const classicAfter = [];
  const modules = [];
  let seenModule = false;
  for (const match of html.matchAll(ORDERED_SCRIPT_RE)) {
    const attrs = match[1];
    const src = stripQuery(match[2]);
    if (/\btype\s*=\s*["']module["']/i.test(attrs)) {
      seenModule = true;
      modules.push(src);
      continue;
    }
    (seenModule ? classicAfter : classicBefore).push(src);
  }
  return {
    classicBefore,
    classicAfter,
    classic: [...classicBefore, ...classicAfter],
    modules,
  };
}

/** Production buildHtml (tools/build.mjs) — pure HTML rewrite, no esbuild. */
export function buildHtml(html, { cssHref, preludeSrc, appSrc, characterSrc }) {
  let out = html
    .replace(/<script\b[\s\S]*?<\/script>/gi, '')
    .replace(/<link\b[^>]*rel=["']stylesheet["'][^>]*>/i, `<link rel="stylesheet" href="${cssHref}" />`);
  if (!out.includes(cssHref)) {
    out = out.replace('</head>', `  <link rel="stylesheet" href="${cssHref}" />\n</head>`);
  }
  const scripts = [
    `  <script src="${preludeSrc}" defer></script>`,
    `  <script type="module" src="${characterSrc}"></script>`,
    `  <script src="${appSrc}" defer></script>`,
  ].join('\n');
  out = out.replace('</body>', `${scripts}\n</body>\n`);
  return out.replace(/\n{3,}/g, '\n\n');
}

function rewriteRuntimeImports(source) {
  return source
    .replaceAll(`import('../../pkg/physics_wasm.js')`, `import('/pkg/physics_wasm.js')`)
    .replaceAll(`import("../../pkg/physics_wasm.js")`, `import("/pkg/physics_wasm.js")`);
}

function assertOutputUnderRoot(outputRoot, stageRoot) {
  const root = resolve(outputRoot).replace(/\\/g, '/').toLowerCase();
  const stage = resolve(stageRoot).replace(/\\/g, '/').toLowerCase();
  if (stage === root || !stage.startsWith(`${root}/`)) {
    throw new Error(`Stage path must be a new directory strictly under ${outputRoot}`);
  }
}

async function hashFile(path) {
  const bytes = await readFile(path);
  return { path, sha256: sha256(bytes), bytes: bytes.length };
}

async function linkRo(fromRoot, outDist, name) {
  const from = join(fromRoot, name);
  const to = join(outDist, name);
  if (!(await exists(from))) throw new Error(`missing read-only asset source: ${from}`);
  if (await exists(to)) throw new Error(`refusing overwrite of existing path: ${to}`);
  const r = spawnSync('cmd', ['/c', 'mklink', '/J', to, from], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`junction failed for ${name}: ${r.stderr || r.stdout}`);
}

export async function stageRocketCohortQa(options) {
  const sourceRoot = abs(options.source);
  const expectedRaw = String(options.expectedRevision).trim().toLowerCase();
  const assetSrc = abs(options.assets || DEFAULT_ASSETS);
  const depsRoot = abs(options.deps || DEFAULT_DEPS);
  const outputRoot = abs(options.outputRoot || DEFAULT_OUTPUT_ROOT);

  if (process.env.AIR_BUILD_REVISION) {
    throw new Error('Refusing AIR_BUILD_REVISION override; cohort staging requires real git provenance from --source');
  }
  if (!/^[0-9a-f]{7,40}$/.test(expectedRaw)) {
    throw new Error('expected-revision must be a git SHA prefix or full 40-hex');
  }
  if (!(await exists(outputRoot))) {
    throw new Error(`output-root does not exist: ${outputRoot}`);
  }
  if (!(await exists(join(depsRoot, 'node_modules', 'esbuild')))) {
    throw new Error(`existing deps only: missing esbuild under ${depsRoot}/node_modules (no install)`);
  }
  if (!(await exists(join(depsRoot, 'node_modules', 'javascript-obfuscator')))) {
    throw new Error(`existing deps only: missing javascript-obfuscator under ${depsRoot}/node_modules (no install)`);
  }
  for (const name of ASSET_LINKS) {
    if (!(await exists(join(assetSrc, name)))) {
      throw new Error(`asset input missing ${name} under ${assetSrc}`);
    }
  }

  const require = createRequire(join(depsRoot, 'package.json'));
  const esbuild = require('esbuild');
  const JavaScriptObfuscator = require('javascript-obfuscator');
  const {
    createBuildInfo,
    readBuildRevision,
    readUIAssetManifest,
  } = await import(pathToFileURL(join(sourceRoot, 'tools/build-info.mjs')).href);

  const provenance = readBuildRevision(sourceRoot, {});
  if (provenance.dirty) {
    throw new Error(`Source is dirty; cohort staging requires a clean tree at ${sourceRoot}`);
  }
  const fullRev = provenance.revision.toLowerCase();
  if (!fullRev.startsWith(expectedRaw) && expectedRaw !== fullRev) {
    throw new Error(`Revision mismatch: expected ${expectedRaw}, source HEAD is ${fullRev}`);
  }
  if (expectedRaw.length === 40 && expectedRaw !== fullRev) {
    throw new Error(`Exact revision mismatch: expected ${expectedRaw}, source HEAD is ${fullRev}`);
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const stageRoot = join(outputRoot, `rocket-cohort-qa-${fullRev.slice(0, 9)}-${stamp}`);
  assertOutputUnderRoot(outputRoot, stageRoot);
  if (await exists(stageRoot)) {
    throw new Error(`Refusing overwrite of existing stage: ${stageRoot}`);
  }
  const dist = join(stageRoot, 'dist');
  await mkdir(stageRoot);
  await mkdir(join(dist, 'ground'), { recursive: true });

  async function concatenateClassic(scripts) {
    const parts = [];
    for (const src of scripts) {
      const path = join(sourceRoot, src);
      if (!(await exists(path))) throw new Error(`Missing classic script: ${src}`);
      const code = await readFile(path, 'utf8');
      parts.push(`;\n${rewriteRuntimeImports(code)}\n`);
    }
    return parts.join('\n');
  }

  async function minifyJs(code, { format = 'iife', banner } = {}) {
    const result = await esbuild.transform(code, {
      loader: 'js', minify: true, target: ['es2020'], format, legalComments: 'none', banner,
    });
    return result.code;
  }

  function obfuscate(code) {
    return JavaScriptObfuscator.obfuscate(code, {
      ...OBFUSCATOR_OPTIONS,
      sourceType: 'script',
    }).getObfuscatedCode();
  }

  async function writeClassicBundle(scripts, { filePrefix, banner }) {
    const source = await concatenateClassic(scripts);
    const min = await minifyJs(source, { format: 'iife', banner });
    const out = obfuscate(min);
    const name = `${filePrefix}.${contentHash(out)}.js`;
    const target = join(dist, name);
    if (await exists(target)) throw new Error(`refusing overwrite: ${target}`);
    await writeFile(target, out);
    return { name, sha256: sha256(out), bytes: Buffer.byteLength(out) };
  }

  const htmlPath = join(sourceRoot, 'index.html');
  const html = await readFile(htmlPath, 'utf8');
  const { classicBefore, classicAfter, classic, modules } = extractScripts(html);
  if (classic.length === 0) throw new Error('No classic scripts found in index.html');
  if (classicBefore.length === 0) throw new Error('No classic scripts before the module entry');
  if (classicAfter.length === 0) throw new Error('No classic scripts after the module entry');
  if (!classicBefore.includes('env/browser/module-ready.js')) {
    throw new Error('module-ready.js must precede the module entry for packaged boot');
  }
  if (!classicAfter.some((src) => src === 'env/browser/app.js')) {
    throw new Error('app.js must follow the module entry for packaged boot');
  }
  if (modules.length !== 1) {
    throw new Error(`Expected exactly one module script, found ${modules.length}`);
  }

  const sourceHashes = {
    'index.html': await hashFile(htmlPath),
    'styles.css': await hashFile(join(sourceRoot, 'styles.css')),
    [modules[0]]: await hashFile(join(sourceRoot, modules[0])),
    'env/browser/app.js': await hashFile(join(sourceRoot, 'env/browser/app.js')),
    'rhi/webgpu-pro-pipelines.js': await hashFile(join(sourceRoot, 'rhi/webgpu-pro-pipelines.js')),
    'env/browser/presenter.js': await hashFile(join(sourceRoot, 'env/browser/presenter.js')),
    'rhi/webgpu.js': await hashFile(join(sourceRoot, 'rhi/webgpu.js')),
  };

  const prelude = await writeClassicBundle(classicBefore, {
    filePrefix: 'prelude', banner: '/* project-air-prelude */',
  });
  const app = await writeClassicBundle(classicAfter, {
    filePrefix: 'app', banner: '/* project-air */',
  });

  const nodePaths = [join(depsRoot, 'node_modules')];
  const workerEntry = join(sourceRoot, 'env/browser/planet-detail-compositor-worker.mjs');
  const workerResult = await esbuild.build({
    absWorkingDir: sourceRoot,
    nodePaths,
    entryPoints: [workerEntry],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'browser',
    target: ['es2020'],
    minify: true,
    legalComments: 'none',
  });
  const workerSource = workerResult.outputFiles[0].text;
  const workerName = `planet-detail-worker.${contentHash(workerSource)}.js`;
  await writeFile(join(dist, workerName), workerSource);

  const characterResult = await esbuild.build({
    absWorkingDir: sourceRoot,
    nodePaths,
    entryPoints: [modules[0]],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'browser',
    target: ['es2020'],
    minify: true,
    legalComments: 'none',
    logLevel: 'warning',
    define: {
      __AIR_PLANET_COMPOSITOR_WORKER_URL__: JSON.stringify(`/${workerName}`),
    },
  });
  const characterMin = characterResult.outputFiles[0].text;
  const characterName = `character.${contentHash(characterMin)}.js`;
  await writeFile(join(dist, characterName), characterMin);

  const cssOut = (await esbuild.transform(await readFile(join(sourceRoot, 'styles.css'), 'utf8'), {
    loader: 'css', minify: true, legalComments: 'none',
  })).code;
  const cssName = `styles.${contentHash(cssOut)}.css`;
  await writeFile(join(dist, cssName), cssOut);

  const prodHtml = buildHtml(html, {
    cssHref: cssName,
    preludeSrc: prelude.name,
    appSrc: app.name,
    characterSrc: characterName,
  });
  await writeFile(join(dist, 'ground', 'index.html'), prodHtml.replace('<head>', '<head>\n  <base href="/" />'));
  await writeFile(join(dist, 'index.html'), '<!doctype html><title>stage</title><a href="/ground/">ground</a>');

  for (const name of ASSET_LINKS) await linkRo(assetSrc, dist, name);
  const dzinFrom = join(assetSrc, 'dzin.mp3');
  if (await exists(dzinFrom)) {
    await cp(dzinFrom, join(dist, 'dzin.mp3'));
  }

  const uiAssets = await readUIAssetManifest(dist);
  const buildInfo = createBuildInfo({
    revision: provenance.revision,
    dirty: provenance.dirty,
    builtAt: new Date().toISOString(),
    prelude: prelude.name,
    app: app.name,
    character: characterName,
    css: cssName,
    workers: { planetDetail: workerName },
    uiAssets,
  });
  await writeFile(join(dist, 'build-info.json'), `${JSON.stringify(buildInfo, null, 2)}\n`);

  let assetBuildInfo = null;
  const assetBuildInfoPath = join(assetSrc, 'build-info.json');
  if (await exists(assetBuildInfoPath)) {
    assetBuildInfo = JSON.parse(await readFile(assetBuildInfoPath, 'utf8'));
  }

  const outputBundles = {
    prelude: { name: prelude.name, sha256: prelude.sha256, bytes: prelude.bytes },
    app: { name: app.name, sha256: app.sha256, bytes: app.bytes },
    character: {
      name: characterName,
      sha256: sha256(characterMin),
      bytes: Buffer.byteLength(characterMin),
    },
    css: { name: cssName, sha256: sha256(cssOut), bytes: Buffer.byteLength(cssOut) },
    worker: {
      name: workerName,
      sha256: sha256(workerSource),
      bytes: Buffer.byteLength(workerSource),
    },
  };

  const meta = {
    label: 'rocket-cohort-qa',
    mode: 'isolated-qa-minimal-production-bundles+readonly-junction-assets',
    stageRoot,
    dist,
    sourceRoot,
    expectedRevision: expectedRaw,
    resolvedRevision: provenance.revision,
    dirty: provenance.dirty,
    airBuildRevisionUsed: false,
    depsRoot,
    depsResolvedExistingOnly: true,
    assetInputProvenance: {
      assetSrc,
      linked: ASSET_LINKS,
      optionalDzinCopied: await exists(join(dist, 'dzin.mp3')),
      sourceBuildInfoRevision: assetBuildInfo?.revision ?? null,
      sourceBuildInfoDirty: assetBuildInfo?.dirty ?? null,
      sourceBuildInfoBundles: assetBuildInfo?.bundles ?? null,
      note: 'Asset junctions are separate from source/output JS/CSS bundle hashes and from git revision provenance.',
    },
    sourceHashes,
    outputBundles,
    buildInfo,
    builtAt: buildInfo.builtAt,
  };
  await writeFile(join(stageRoot, 'stage-meta.json'), `${JSON.stringify(meta, null, 2)}\n`);
  return meta;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const meta = await stageRocketCohortQa(args);
  console.log(JSON.stringify({
    ok: true,
    stageRoot: meta.stageRoot,
    dist: meta.dist,
    revision: meta.resolvedRevision,
    dirty: meta.dirty,
    sourceHashes: Object.fromEntries(
      Object.entries(meta.sourceHashes).map(([k, v]) => [k, v.sha256]),
    ),
    outputBundles: Object.fromEntries(
      Object.entries(meta.outputBundles).map(([k, v]) => [k, { name: v.name, sha256: v.sha256 }]),
    ),
    assetInputProvenance: {
      assetSrc: meta.assetInputProvenance.assetSrc,
      sourceBuildInfoRevision: meta.assetInputProvenance.sourceBuildInfoRevision,
      linked: meta.assetInputProvenance.linked,
    },
  }, null, 2));
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
