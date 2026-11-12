import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile, cp, rm, access } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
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

const CLASSIC_SCRIPT_RE = /<script(?![^>]*\btype=["']module["'])[^>]*\bsrc=["']([^"']+)["'][^>]*><\/script>/g;
const MODULE_SCRIPT_RE = /<script[^>]*\btype=["']module["'][^>]*\bsrc=["']([^"']+)["'][^>]*><\/script>/g;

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

function extractScripts(html) {
  const classic = [];
  const modules = [];
  for (const match of html.matchAll(CLASSIC_SCRIPT_RE)) {
    classic.push(stripQuery(match[1]));
  }
  for (const match of html.matchAll(MODULE_SCRIPT_RE)) {
    modules.push(stripQuery(match[1]));
  }
  return { classic, modules };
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

function buildHtml(html, { cssHref, appSrc, characterSrc }) {
  let out = html
    .replace(/<script\b[\s\S]*?<\/script>/gi, '')
    .replace(/<link\b[^>]*rel=["']stylesheet["'][^>]*>/i, `<link rel="stylesheet" href="${cssHref}" />`);

  if (!out.includes(cssHref)) {
    out = out.replace('</head>', `  <link rel="stylesheet" href="${cssHref}" />\n</head>`);
  }

  const scripts = [
    `  <script src="${appSrc}" defer></script>`,
    `  <script type="module" src="${characterSrc}"></script>`,
  ].join('\n');

  out = out.replace('</body>', `${scripts}\n</body>\n`);
  return out.replace(/\n{3,}/g, '\n\n');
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

async function main() {
  const started = Date.now();
  const provenance = readBuildRevision(root);
  const steps = [
    'Read index.html',
    'Bundle classic scripts',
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
  const { classic, modules } = extractScripts(html);

  if (classic.length === 0) throw new Error('No classic scripts found in index.html');
  if (modules.length !== 1) {
    throw new Error(`Expected exactly one module script, found ${modules.length}`);
  }

  // Reject incomplete physics packages before deleting the currently served build.
  await assertWebRuntimeInputs(root);
  await assertOrbitalRenderDimensions(root);
  await assertTerrainReleaseAssets(root);
  await verifyBmngReleasePack(join(root, 'assets/world/imagery/nasa-bmng-august/tiles'));
  await prepareBmngPyramidRelease({ root: join(root, 'assets/world/imagery/nasa-bmng-august') });
  await rm(dist, { recursive: true, force: true });
  await mkdir(dist, { recursive: true });

  report(`Bundle ${classic.length} classic scripts`);
  const classicSource = await concatenateClassic(classic);
  const classicMin = await minifyJs(classicSource, {
    format: 'iife',
    banner: '/* project-air */',
  });
  report('Obfuscate app bundle');
  const classicOut = obfuscate(classicMin, { sourceType: 'script' });
  const appName = `app.${contentHash(classicOut)}.js`;
  await writeFile(join(dist, appName), classicOut);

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
    app: appName,
    character: characterName,
    css: cssName,
    landing,
    workers: { planetDetail: detailWorker.name },
    uiAssets: await readUIAssetManifest(dist),
  });
  await writeFile(join(dist, 'build-info.json'), `${JSON.stringify(buildInfo, null, 2)}\n`);
  console.log(`[100%] Build complete → ${relative(root, dist)} (${elapsed}s)`);
  console.log(`  ${appName}`);
  console.log(`  ${characterName}`);
  console.log(`  ${cssName}`);
  console.log(`  revision ${buildInfo.revision}${buildInfo.dirty ? ' (local changes)' : ''}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
