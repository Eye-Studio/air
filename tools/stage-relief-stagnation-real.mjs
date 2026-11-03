import { mkdir, readFile, writeFile, readdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';
import * as esbuild from 'esbuild';
import { concatenateClassic, minifyJs } from './build.mjs';
import { buildRealReliefStagnationSource } from './relief-stagnation-real-source.mjs';
import { buildPointParentElisionProbe } from './point-parent-elision-source.mjs';
import { buildPointParentReuseProbe } from './point-parent-reuse-source.mjs';
import { buildLocalMonotoneRootProbe } from './local-monotone-root-source.mjs';

const [targetArg, assetsArg, profile = 'stagnation'] = process.argv.slice(2);
if (!targetArg || !assetsArg) throw Error('Explicit empty QA directory and existing asset root required');
if (!['stagnation', 'point-parent-elision', 'point-parent-reuse', 'local-monotone-root'].includes(profile)) throw Error('Unknown real relief QA profile');
const target = resolve(targetArg), assets = resolve(assetsArg);
await mkdir(target, { recursive: true });
if ((await readdir(target)).length) throw Error('QA directory is not empty');
const metadata = [];
const files = new Map();
for (const [site, path] of [['alps', 'Copernicus_DSM_COG_10_N46_00_E009_00_DEM/1544-1544-513'],
  ['moscow', 'Copernicus_DSM_COG_10_N55_00_E037_00_DEM/1232-644-513']]) {
  const prefix = join(assets, 'world/terrain/copernicus-dem-30m/windows', path);
  const json = await readFile(prefix + '.json'), bytes = await readFile(prefix + '.bin');
  const info = JSON.parse(json);
  const hash = createHash('sha256').update(bytes).digest('hex');
  if (hash !== info.sha256 || bytes.length !== info.bytes) throw Error('Prepared real point integrity mismatch');
  metadata.push({ site, sha256: hash, bytes: bytes.length });
  files.set(`${site}.json`, json);
  files.set(`${site}.bin`, bytes);
}
const elision = profile === 'point-parent-elision';
const reuse = profile === 'point-parent-reuse';
const monotone = profile === 'local-monotone-root';
const code = await (monotone ? buildLocalMonotoneRootProbe() : reuse ? buildPointParentReuseProbe() : elision ? buildPointParentElisionProbe() : buildRealReliefStagnationSource());
files.set('paired-root.wgsl', code);
if (reuse || monotone) for (const costArm of ['original', 'candidate']) {
  files.set(costArm + '-cost.wgsl', await (monotone ? buildLocalMonotoneRootProbe({ costArm }) : buildPointParentReuseProbe({ costArm })));
}
const owner = await concatenateClassic(['engine/terrain/gpu-packet.js', 'engine/water/gpu-packet.js', 'rhi/webgpu-scene-buffers.js']);
files.set('owner.js', await minifyJs(owner));
const bundle = await esbuild.build({ entryPoints: [elision || reuse || monotone ? 'tests/point-parent-elision-gpu.mjs' : 'tests/relief-stagnation-real-gpu.mjs'], bundle: true,
  write: false, format: 'esm', platform: 'browser', target: 'es2022', minify: true });
files.set('runtime.mjs', bundle.outputFiles[0].text);
files.set('index.html', `<!doctype html><meta charset="utf-8"><title>Real relief fixed-point probe</title>
<style>body{background:#15212a;color:#eee;font:14px monospace;padding:24px}pre{white-space:pre-wrap}</style>
<h1>Paired roots on verified real terrain</h1><pre id="result">Preparing actual GPU query test...</pre>
<script src="./owner.js"></script><script type="module" src="./runtime.mjs"></script>`);
files.set('inputs.json', JSON.stringify({ metadata, profile, shaderSHA256: createHash('sha256').update(code).digest('hex'),
  scope: monotone ? 'Short local signed-monotone prefix root refinement; geometric-zero candidate, not exact original roots or game acceptance'
    : reuse ? 'Exact same-query required-parent reuse against current elided production; not ordinary cost acceptance'
    : elision ? 'Exact-weight-one parent elision; unchanged specialized/fused roots, real data, not gameplay/performance acceptance'
    : 'Exact production root plus explicit candidate exit; real static datasets, not gameplay/performance acceptance' }, null, 2));
for (const [name, bytes] of files) await writeFile(join(target, name), bytes, { flag: 'wx' });
console.log(JSON.stringify({ target, metadata, shaderBytes: code.length }));
