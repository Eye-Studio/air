import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile, cp, rm, access } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';
import JavaScriptObfuscator from 'javascript-obfuscator';
import { createBuildInfo, readBuildRevision, readUIAssetManifest } from './build-info.mjs';
import { assertWebRuntimeInputs } from './web-runtime-inputs.mjs';
import { assertOrbitalRenderDimensions } from './orbital-render-dimensions.mjs';
import { assertTerrainReleaseAssets, includeReleaseAsset } from './terrain-release-assets.mjs';
import { verifyBmngReleasePack } from './bmng-release-pack.mjs';
import { prepareBmngPyramidRelease } from './prepare-bmng-pyramid-release.mjs';
import { createBmngCompatibility } from './bmng-compatibility.mjs';
import { copyWebRuntimeInput } from './copy-web-runtime-input.mjs';
import { bundlePlanetDetailWorker } from './planet-detail-worker-build.mjs';
import { buildPublicDocs } from './build-public-docs.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '..');
const dist = join(root, 'dist');

/** Static donors omitted from bounded QA bundles (not a release). */
export const QA_BUNDLE_MISSING_STATIC_DONORS = Object.freeze([
  'assets/',
  'shaders/compute/',
  'pkg/',
  'vendor/jolt-physics/',
  'dzin.mp3',
  'landing entrypoint (/)',
  'public docs (/docs/)',
  'BMNG compatibility copies',
]);

// Preserve index.html document order: classics before the module entry must
// evaluate before the ESM facade so EngineGlobalRelief exists for app boot.
const ORDERED_SCRIPT_RE = /<script([^>]*)\bsrc=["']([^"']+)["'][^>]*><\/script>/gi;

const OBFUSCATOR_OPTIONS = {
  compact: true,
  controlFlowFlattening: false,
  deadCodeInjection: false,
  debugProtection: false,
  disableConsoleOutput: false,
  identifierNamesGenerator: 'hexadecimal',
  renameGlobals: false,
  selfDefending: false,
  // Property-name decoding in numeric hot loops adds measurable frame CPU cost.
  stringArray: false,
  stringArrayCallsTransform: false,
  stringArrayEncoding: ['base64'],
  stringArrayThreshold: 0.75,
  transformObjectKeys: false,
  unicodeEscapeSequence: false,
};

async function exists(path) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

function stripQuery(url) {
  return url.split('?')[0];
}

function contentHash(buf) {
  return createHash('sha256').update(buf).digest('hex').slice(0, 10);
}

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

function rewriteRuntimeImports(source) {
  return source
    .replaceAll(`import('../../pkg/physics_wasm.js')`, `import('/pkg/physics_wasm.js')`)
    .replaceAll(`import("../../pkg/physics_wasm.js")`, `import("/pkg/physics_wasm.js")`);
}

async function concatenateClassic(scripts) {
  const parts = [];
  for (const src of scripts) {
    const path = join(root, src);
    if (!(await exists(path))) {
      throw new Error(`Missing classic script: ${src}`);
    }
    const code = await readFile(path, 'utf8');
    parts.push(`;\n${rewriteRuntimeImports(code)}\n`);
  }
  return parts.join('\n');
}

async function minifyJs(code, { format = 'iife', banner } = {}) {
  const result = await esbuild.transform(code, {
    loader: 'js',
    minify: true,
    target: ['es2020'],
    format,
    legalComments: 'none',
    banner,
  });
  return result.code;
}

function obfuscate(code, { sourceType = 'script' } = {}) {
  return JavaScriptObfuscator.obfuscate(code, {
    ...OBFUSCATOR_OPTIONS,
    sourceType,
  }).getObfuscatedCode();
}

async function bundleCharacter(entry, define = {}) {
  const result = await esbuild.build({
    absWorkingDir: root,
    entryPoints: [entry],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'browser',
    target: ['es2020'],
    minify: true,
    legalComments: 'none',
    logLevel: 'warning',
    define,
  });
  return result.outputFiles[0].text;
}

async function minifyCss(code) {
  const result = await esbuild.transform(code, {
    loader: 'css',
    minify: true,
    legalComments: 'none',
  });
  return result.code;
}

export function buildHtml(html, { cssHref, preludeSrc, appSrc, characterSrc }) {
  let out = html
    .replace(/<script\b[\s\S]*?<\/script>/gi, '')
    .replace(/<link\b[^>]*rel=["']stylesheet["'][^>]*>/i, `<link rel="stylesheet" href="${cssHref}" />`);

  if (!out.includes(cssHref)) {
    out = out.replace('</head>', `  <link rel="stylesheet" href="${cssHref}" />\n</head>`);
  }

  // Match source index.html: classics before modules.mjs, then the module facade,
  // then classics after (including app.js). App-before-module breaks Rocket boot.
  const scripts = [
    `  <script src="${preludeSrc}" defer></script>`,
    `  <script type="module" src="${characterSrc}"></script>`,
    `  <script src="${appSrc}" defer></script>`,
  ].join('\n');

  out = out.replace('</body>', `${scripts}\n</body>\n`);
  return out.replace(/\n{3,}/g, '\n\n');
}

/** True when candidate resolves inside root (worktree/repo), including root itself. */
export function isPathInsideRoot(candidate, repoRoot) {
  const absCandidate = resolve(candidate);
  const absRoot = resolve(repoRoot);
  const rel = relative(absRoot, absCandidate);
  if (!rel) return true;
  if (isAbsolute(rel)) return false;
  const normalized = rel.replace(/\\/g, '/');
  return normalized !== '..' && !normalized.startsWith('../');
}

/**
 * Explicit external QA bundle root. Requires an absolute path outside the
 * repository, refuses preexisting destinations, and requires the parent to exist.
 */
export function resolveQaBundleOutputRoot(outPath, { repoRoot = root } = {}) {
  if (outPath == null || typeof outPath !== 'string' || !outPath.trim()) {
    throw new Error('QA --qa-out requires an absolute path outside the repository');
  }
  const trimmed = outPath.trim();
  if (!isAbsolute(trimmed)) {
    throw new Error(`QA --qa-out requires an absolute path; got: ${trimmed}`);
  }
  const abs = resolve(trimmed);
  if (isPathInsideRoot(abs, repoRoot)) {
    throw new Error(
      `QA --qa-out must be outside the repository worktree; rejected inside-repo path: ${abs}`,
    );
  }
  if (existsSync(abs)) {
    throw new Error(`QA --qa-out refuses preexisting target: ${abs}`);
  }
  const parent = dirname(abs);
  if (!existsSync(parent)) {
    throw new Error(`QA --qa-out parent directory missing: ${parent}`);
  }
  return abs;
}

/** CLI: production default; optional explicit `--qa-out <abs-dir>` for bounded QA. */
export function parseBuildCliArgs(argv) {
  let qaOut = null;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--qa-out') {
      const value = argv[++i];
      if (!value || value.startsWith('-')) {
        throw new Error('--qa-out requires an absolute path');
      }
      qaOut = value;
      continue;
    }
    if (arg.startsWith('--qa-out=')) {
      qaOut = arg.slice('--qa-out='.length);
      if (!qaOut) throw new Error('--qa-out requires an absolute path');
      continue;
    }
    throw new Error(`Unknown argument: ${arg}`);
  }
  return { qaOut };
}

/**
 * Exact local Git provenance for QA bundles. Ignores AIR_BUILD_REVISION and
 * refuses dirty trees so QA artifacts never carry fake/dirty revision claims.
 */
export function readExactCleanBuildRevision(repoRoot = root, environment = process.env) {
  if (environment.AIR_BUILD_REVISION) {
    throw new Error(
      'QA bundle refuses AIR_BUILD_REVISION override; use exact local Git HEAD only',
    );
  }
  const provenance = readBuildRevision(repoRoot, {});
  if (provenance.dirty) {
    throw new Error('QA bundle refuses dirty worktree; clean or commit before --qa-out');
  }
  if (!/^[0-9a-f]{40}$/i.test(provenance.revision)) {
    throw new Error('QA bundle requires a full 40-hex Git revision');
  }
  return provenance;
}

function assertPackagedScriptLayout({ classicBefore, classicAfter, classic, modules }) {
  if (classic.length === 0) throw new Error('No classic scripts found in index.html');
  if (classicBefore.length === 0) {
    throw new Error('No classic scripts before the module entry in index.html');
  }
  if (classicAfter.length === 0) {
    throw new Error('No classic scripts after the module entry in index.html');
  }
  if (!classicBefore.includes('env/browser/module-ready.js')) {
    throw new Error('module-ready.js must precede the module entry for packaged boot');
  }
  if (!classicAfter.some((src) => src === 'env/browser/app.js')) {
    throw new Error('app.js must follow the module entry for packaged boot');
  }
  if (modules.length !== 1) {
    throw new Error(`Expected exactly one module script, found ${modules.length}`);
  }
}

/**
 * Bounded local QA web surface for explicit post-build LOD staging.
 * Reuses production JS/CSS/HTML helpers; writes only compile outputs +
 * build-info + /ground. No large static donor copies; not a release.
 */
export async function buildBoundedQaWebBundle({
  outDir,
  repoRoot = root,
  environment = process.env,
} = {}) {
  const started = Date.now();
  if (resolve(repoRoot) !== resolve(root)) {
    throw new Error('QA bundle compile helpers are bound to the build.mjs repository root');
  }
  const destination = resolveQaBundleOutputRoot(outDir, { repoRoot });
  const provenance = readExactCleanBuildRevision(repoRoot, environment);

  const html = await readFile(join(repoRoot, 'index.html'), 'utf8');
  const layout = extractScripts(html);
  assertPackagedScriptLayout(layout);
  const { classicBefore, classicAfter, modules } = layout;

  await mkdir(destination, { recursive: true });

  async function writeClassicBundle(scripts, { filePrefix, banner }) {
    const source = await concatenateClassic(scripts);
    const min = await minifyJs(source, { format: 'iife', banner });
    const out = obfuscate(min, { sourceType: 'script' });
    const name = `${filePrefix}.${contentHash(out)}.js`;
    await writeFile(join(destination, name), out);
    return name;
  }

  const preludeName = await writeClassicBundle(classicBefore, {
    filePrefix: 'prelude',
    banner: '/* project-air-prelude */',
  });
  const appName = await writeClassicBundle(classicAfter, {
    filePrefix: 'app',
    banner: '/* project-air */',
  });

  const detailWorker = await bundlePlanetDetailWorker(repoRoot);
  await writeFile(join(destination, detailWorker.name), detailWorker.source);
  const characterMin = await bundleCharacter(modules[0], {
    __AIR_PLANET_COMPOSITOR_WORKER_URL__: JSON.stringify('/' + detailWorker.name),
  });
  const characterName = `character.${contentHash(characterMin)}.js`;
  await writeFile(join(destination, characterName), characterMin);

  const cssSource = await readFile(join(repoRoot, 'styles.css'), 'utf8');
  const cssOut = await minifyCss(cssSource);
  const cssName = `styles.${contentHash(cssOut)}.css`;
  await writeFile(join(destination, cssName), cssOut);

  const prodHtml = buildHtml(html, {
    cssHref: cssName,
    preludeSrc: preludeName,
    appSrc: appName,
    characterSrc: characterName,
  });
  await mkdir(join(destination, 'ground'), { recursive: true });
  await writeFile(
    join(destination, 'ground', 'index.html'),
    prodHtml.replace('<head>', '<head>\n  <base href="/" />'),
  );

  const buildInfo = createBuildInfo({
    ...provenance,
    builtAt: new Date().toISOString(),
    prelude: preludeName,
    app: appName,
    character: characterName,
    css: cssName,
    workers: { planetDetail: detailWorker.name },
  });
  await writeFile(join(destination, 'build-info.json'), `${JSON.stringify(buildInfo, null, 2)}\n`);

  const elapsed = ((Date.now() - started) / 1000).toFixed(1);
  console.log(`[QA] Bounded local bundle → ${destination} (${elapsed}s)`);
  console.log(`  ${preludeName}`);
  console.log(`  ${characterName}`);
  console.log(`  ${appName}`);
  console.log(`  ${cssName}`);
  console.log(`  revision ${buildInfo.revision} (clean; not a release)`);
  console.log(`  missing donors: ${QA_BUNDLE_MISSING_STATIC_DONORS.join(', ')}`);
  console.log('  stage with: node tools/stage-character-lod-web.mjs --artifact <out> --package <cooked>');
  return {
    destination,
    buildInfo,
    missingDonors: QA_BUNDLE_MISSING_STATIC_DONORS,
  };
}

async function copyIfExists(from, to, required = false) {
  return copyWebRuntimeInput(from, to, { required,
    filter: source => includeReleaseAsset(relative(root, source)),
    allowedLinkedDirectories: [
      join(root, 'assets/world/terrain/global/tiles-60s'),
      join(root, 'assets/world/imagery/nasa-bmng-august/tiles-lod'),
    ],
  });
}

async function main(argv = process.argv.slice(2)) {
  const { qaOut } = parseBuildCliArgs(argv);
  if (qaOut) {
    await buildBoundedQaWebBundle({ outDir: qaOut });
    return;
  }

  const started = Date.now();
  const provenance = readBuildRevision(root);
  const steps = [
    'Read index.html',
    'Bundle prelude classics',
    'Obfuscate prelude bundle',
    'Bundle app classics',
    'Obfuscate app bundle',
    'Bundle character module',
    'Minify CSS',
    'Write production HTML',
    'Copy assets',
    'Copy shaders/compute',
    'Copy pkg',
    'Copy dzin.mp3',
    'Copy vendor/jolt-physics',
    'Clean pkg extras',
  ];
  let stepIndex = 0;
  const report = (label) => {
    stepIndex += 1;
    const pct = Math.round((stepIndex / steps.length) * 100);
    console.log(`[${pct}%] ${label}`);
  };

  report('Read index.html');
  const htmlPath = join(root, 'index.html');
  const html = await readFile(htmlPath, 'utf8');
  const layout = extractScripts(html);
  assertPackagedScriptLayout(layout);
  const { classicBefore, classicAfter, modules } = layout;

  // Reject incomplete physics packages before deleting the currently served build.
  await assertWebRuntimeInputs(root);
  await assertOrbitalRenderDimensions(root);
  await assertTerrainReleaseAssets(root);
  await verifyBmngReleasePack(join(root, 'assets/world/imagery/nasa-bmng-august/tiles'));
  await prepareBmngPyramidRelease({ root: join(root, 'assets/world/imagery/nasa-bmng-august') });
  await rm(dist, { recursive: true, force: true });
  await mkdir(dist, { recursive: true });

  async function writeClassicBundle(scripts, { label, filePrefix, banner }) {
    report(`Bundle ${scripts.length} ${label}`);
    const source = await concatenateClassic(scripts);
    const min = await minifyJs(source, { format: 'iife', banner });
    report(`Obfuscate ${label}`);
    const out = obfuscate(min, { sourceType: 'script' });
    const name = `${filePrefix}.${contentHash(out)}.js`;
    await writeFile(join(dist, name), out);
    return name;
  }

  const preludeName = await writeClassicBundle(classicBefore, {
    label: 'prelude classics',
    filePrefix: 'prelude',
    banner: '/* project-air-prelude */',
  });
  const appName = await writeClassicBundle(classicAfter, {
    label: 'app classics',
    filePrefix: 'app',
    banner: '/* project-air */',
  });

  report(`Bundle module ${modules[0]}`);
  const detailWorker = await bundlePlanetDetailWorker(root);
  await writeFile(join(dist, detailWorker.name), detailWorker.source);
  const characterMin = await bundleCharacter(modules[0], {
    __AIR_PLANET_COMPOSITOR_WORKER_URL__: JSON.stringify('/' + detailWorker.name),
  });
  const characterName = `character.${contentHash(characterMin)}.js`;
  await writeFile(join(dist, characterName), characterMin);

  report('Minify CSS');
  const cssSource = await readFile(join(root, 'styles.css'), 'utf8');
  const cssOut = await minifyCss(cssSource);
  const cssName = `styles.${contentHash(cssOut)}.css`;
  await writeFile(join(dist, cssName), cssOut);

  report('Write production HTML');
  const prodHtml = buildHtml(html, {
    cssHref: cssName,
    preludeSrc: preludeName,
    appSrc: appName,
    characterSrc: characterName,
  });
  await mkdir(join(dist, 'ground'), { recursive: true });
  await writeFile(join(dist, 'ground', 'index.html'), prodHtml.replace('<head>', '<head>\n  <base href="/" />'));
  const landingCss = await minifyCss(await readFile(join(root, 'website/styles.css'), 'utf8'));
  const landingJs = await minifyJs(await readFile(join(root, 'website/landing.mjs'), 'utf8'), { format: 'esm' });
  const landing = {
    css: `landing.${contentHash(landingCss)}.css`,
    script: `landing.${contentHash(landingJs)}.js`,
  };
  const landingHtml = (await readFile(join(root, 'website/index.html'), 'utf8'))
    .replace(/href="\.\/?styles\.css"/, `href="/${landing.css}"`)
    .replace(/src="\.\/?landing\.mjs"/, `src="/${landing.script}"`);
  await writeFile(join(dist, landing.css), landingCss);
  await writeFile(join(dist, landing.script), landingJs);
  await writeFile(join(dist, 'index.html'), landingHtml);
  // CI validates references in the full checkout before Docker's reduced context.
  await buildPublicDocs({ root, destination: dist, revision: provenance.revision,
    validateSources: !process.env.AIR_BUILD_REVISION });

  const copies = [
    ['assets', join(dist, 'assets')],
    ['shaders/compute', join(dist, 'shaders/compute')],
    ['pkg', join(dist, 'pkg')],
    ['dzin.mp3', join(dist, 'dzin.mp3')],
  ];
  for (const [fromRel, to] of copies) {
    const from = join(root, fromRel);
    const ok = await copyIfExists(from, to, fromRel !== 'dzin.mp3');
    report(ok ? `Copy ${fromRel}` : `Skip missing ${fromRel}`);
  }
  await createBmngCompatibility(join(dist, 'assets/world/imagery/nasa-bmng-august'));

  const joltFrom = join(root, 'node_modules', 'jolt-physics', 'dist');
  const joltTo = join(dist, 'vendor', 'jolt-physics', 'dist');
  if (await exists(joltFrom)) {
    await mkdir(joltTo, { recursive: true });
    for (const name of [
      'jolt-physics.wasm-compat.js',
      'jolt-physics.wasm-compat.d.ts',
    ]) {
      const src = join(joltFrom, name);
      if (name.endsWith('.js')) await cp(src, join(joltTo, name));
      else if (await exists(src)) await cp(src, join(joltTo, name));
    }
    report('Copy vendor/jolt-physics');
  } else {
    throw new Error('Required Jolt runtime disappeared during build');
  }

  report('Clean pkg extras');
  for (const name of ['package.json', 'README.md', 'physics_wasm.d.ts', 'physics_wasm_bg.wasm.d.ts']) {
    const p = join(dist, 'pkg', name);
    if (await exists(p)) await rm(p);
  }

  const elapsed = ((Date.now() - started) / 1000).toFixed(1);
  const buildInfo = createBuildInfo({
    ...provenance,
    builtAt: new Date().toISOString(),
    prelude: preludeName,
    app: appName,
    character: characterName,
    css: cssName,
    landing,
    workers: { planetDetail: detailWorker.name },
    uiAssets: await readUIAssetManifest(dist),
  });
  await writeFile(join(dist, 'build-info.json'), `${JSON.stringify(buildInfo, null, 2)}\n`);
  console.log(`[100%] Build complete → ${relative(root, dist)} (${elapsed}s)`);
  console.log(`  ${preludeName}`);
  console.log(`  ${characterName}`);
  console.log(`  ${appName}`);
  console.log(`  ${cssName}`);
  console.log(`  revision ${buildInfo.revision}${buildInfo.dirty ? ' (local changes)' : ''}`);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
