// Compile-only CLI. Actual launches require the coordinator's owned GPU guard.
import { readFile, stat } from 'node:fs/promises';
import { isAbsolute, basename, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { compileStage, dawnCreateOptions } from './dawn-capture-compile.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { transformPrimaryRegionalStage, PRIMARY_REGIONAL_MANIFEST,
  PRIMARY_REGIONAL_BASE_SHA256 } from './primary-regional-elision.mjs';

export function parsePrimaryRegionalCompileArgs(args) {
  if (!Array.isArray(args) || args.length !== 3 || args.some(x => typeof x !== 'string' || !x)
      || !['original','candidate'].includes(args[2])) throw Error('Usage: STAGE_JSON ABS_WEBGPU_INDEX_JS original|candidate');
  const [file,modulePath,mode] = args;
  if (!isAbsolute(modulePath) || basename(modulePath) !== 'index.js' || modulePath.includes('://')
      || /^[\\/]{2}/.test(modulePath) || /[?#\0]/.test(modulePath)) throw Error('Absolute local webgpu index.js required');
  return {file,modulePath,mode};
}

export async function main(args, { importModule = url => import(url), log = console.log } = {}) {
  const {file,modulePath,mode} = parsePrimaryRegionalCompileArgs(args);
  if ((await stat(file)).size > 2*1024*1024) throw Error('Bounded Primary stage required');
  const raw = await readFile(file);
  if (raw.length > 2*1024*1024) throw Error('Primary stage grew beyond bound');
  const original = JSON.parse(raw.toString('utf8'));
  const {window} = await loadRayTransport('specular');
  // Validate the same pinned base contract in BOTH modes, before Dawn import.
  const candidate = transformPrimaryRegionalStage(original, window.EngineWgslModuleSelector);
  const selected = mode === 'candidate' ? candidate : original;
  const sha = bytes => createHash('sha256').update(bytes).digest('hex');
  log(JSON.stringify({event:'provenance',mode,backend:'d3d12',stage:'trace',
    baseCodeSHA256:PRIMARY_REGIONAL_BASE_SHA256,selectedCodeSHA256:sha(selected.code),
    captureSha256:selected.captureSha256,stageFileSHA256:sha(raw),
    layoutSHA256:sha(JSON.stringify(selected.bindGroups)),
    sourceVariant:mode === 'candidate' ? candidate.sourceVariant : 'original',
    compileOnly:true,image:false,fps:null,candidateAdmission:PRIMARY_REGIONAL_MANIFEST}));
  const api = await importModule(pathToFileURL(resolve(modulePath)).href);
  Object.assign(globalThis,api.globals);
  const result = await withDawnRuntime(api.create(dawnCreateOptions('d3d12')), gpu => compileStage(gpu,selected));
  log(JSON.stringify(result)); return result;
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).then(result => { if (!result.ok) process.exitCode=1; })
    .catch(error => { console.error(error); process.exitCode=1; });
}
