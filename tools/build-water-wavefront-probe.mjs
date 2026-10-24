import {build} from 'esbuild';
import {mkdir,copyFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';

const root=fileURLToPath(new URL('../',import.meta.url));
const out=resolve(root,'dist/tests');
await mkdir(out,{recursive:true});
await build({absWorkingDir:root,entryPoints:['tests/water-wavefront-resolve-gpu.mjs'],
  outfile:resolve(out,'water-wavefront-resolve-gpu.mjs'),bundle:true,format:'esm',platform:'browser'});
await copyFile(resolve(root,'tests/water-wavefront-resolve-gpu.html'),resolve(out,'water-wavefront-resolve-gpu.html'));
console.log('Wavefront resolver GPU probe -> dist/tests/water-wavefront-resolve-gpu.html');
