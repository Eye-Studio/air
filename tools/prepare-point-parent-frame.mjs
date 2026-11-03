import { readFile, writeFile, copyFile, mkdir, readdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';
import * as esbuild from 'esbuild';

// Reuse the reviewed seven-field QA owner, never fork its transport algorithm.
const [targetArg, harnessArg, runtimeArg, prefix] = process.argv.slice(2);
if (![targetArg, harnessArg, runtimeArg, prefix].every(Boolean) || !/^\/tests\/[a-z0-9-]+\/$/.test(prefix))
  throw Error('Explicit empty target, existing harness tree, staged runtime and /tests/name/ prefix required');
const target = resolve(targetArg), harness = resolve(harnessArg), runtime = resolve(runtimeArg);
await mkdir(target, { recursive: true });
if ((await readdir(target)).length) throw Error('Target must be empty');
const sha = data => createHash('sha256').update(data).digest('hex');
const once = (text, a, b) => { if (text.split(a).length !== 2) throw Error('QA anchor drift: ' + a); return text.replace(a, b); };
const provenance = JSON.parse(await readFile(join(runtime, 'source-qa-provenance.json'), 'utf8'));
const base = await readFile(join(runtime, 'index.html'), 'utf8');
if (sha(base) !== provenance.htmlSha256) throw Error('Runtime HTML snapshot mismatch');
const app = await readFile(join(runtime, provenance.app.file));
if (sha(app) !== provenance.app.sha256) throw Error('Runtime app snapshot mismatch');
await copyFile(join(runtime, 'index.html'), join(target, 'base.html'));
const html = await readFile(join(harness, 'tests/specular-signal-runtime.html'), 'utf8');
let code = html.slice(html.indexOf('<script type="module">') + '<script type="module">'.length, html.lastIndexOf('</script>'));
if (!code.startsWith('\nimport ')) throw Error('Expected existing module QA page');
code = code.replaceAll("from '/shaders/", "from '../shaders/").replaceAll("from '/rhi/", "from '../rhi/")
  .replace("from '/tests/capture-compute-sources.mjs'", "from './helpers/capture-compute-sources.mjs'");
code = once(code, "'/ground/specular-signal-base.html'", JSON.stringify(prefix + 'base.html'));
code = once(code, "'/rhi/specular-source-candidate.mjs?revision='", "'./source-candidate.mjs?revision='");
code = once(code, "import('./source-candidate.mjs?revision='+revision)",
  "import(new URL('./source-candidate.mjs?revision='+revision,location.href).href)");
code = once(code, '${pointFusionMode});', '${pointFusionMode});window.__pointParentTap=window.__installPointParentTap(window);');
code = "import {installFrameTargetTap} from './source-candidate.mjs';\nwindow.__installPointParentTap=installFrameTargetTap;\n" + code;
code = code.replaceAll('Prepare point fusion', 'Prepare exact parent elision')
  .replaceAll('Compare fusion HDR once', 'Compare parent elision HDR once')
  .replaceAll('Point fusion (exact math)', 'Exact parent elision');
const inputFiles = {};
const wrapper = `import {createSpecularSourceCandidate as create} from ${JSON.stringify(join(harness, 'rhi/specular-source-candidate.mjs'))};
import {installFrameTargetTap} from ${JSON.stringify(join(harness, 'tests/helpers/frame-target-tap.mjs'))};
import {elideOpaquePointParent} from ${JSON.stringify(resolve('tools/candidates/point-parent-elision.mjs'))};
export {installFrameTargetTap};
export function createSpecularSourceCandidate(options){
  const frameHook=window.__pointParentTap?.current(options.device);
  if(!frameHook)throw Error('Existing frame comparison owner was not installed before RHI creation');
  return create({...options,frameHook,transform:elideOpaquePointParent});
}`;
for (const [name, contents, resolveDir, external] of [
  ['runtime.mjs', code, join(harness, 'tests'), ['./source-candidate.mjs']],
  ['source-candidate.mjs', wrapper, process.cwd(), []],
]) {
  const result = await esbuild.build({ stdin: { contents, resolveDir }, bundle: true, write: false,
    format: 'esm', platform: 'browser', target: 'es2022', external, metafile: true });
  for (const path of Object.keys(result.metafile.inputs)) {
    if (!path.startsWith('<')) inputFiles[path] = sha(await readFile(resolve(path)));
  }
  await writeFile(join(target, name), result.outputFiles[0].text, { flag: 'wx' });
}
await writeFile(join(target, 'index.html'), '<!doctype html><meta charset="utf-8"><title>Exact point parent frame comparison</title><body><script type="module" src="./runtime.mjs"></script>', { flag: 'wx' });
await writeFile(join(target, 'provenance.json'), JSON.stringify({ sourceRuntime: provenance,
  harnessHtmlSHA256: sha(html), inputFiles, scope: 'Private seven-field QA, exact parent-elision transform only; no public/default change' }, null, 2));
console.log(JSON.stringify({ target, prefix, app: provenance.app.file, inputs: Object.keys(inputFiles).length }));
