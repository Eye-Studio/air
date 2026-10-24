import {build} from 'esbuild';
import {mkdir,copyFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';

const root=fileURLToPath(new URL('../',import.meta.url));
const out=resolve(root,'dist/tests');
await mkdir(out,{recursive:true});
for(const name of ['water-wavefront-resolve-gpu','water-wavefront-prefix-gpu']){
  await build({absWorkingDir:root,entryPoints:[`tests/${name}.mjs`],
    outfile:resolve(out,`${name}.mjs`),bundle:true,format:'esm',platform:'browser'});
  await copyFile(resolve(root,`tests/${name}.html`),resolve(out,`${name}.html`));
  console.log(`Wavefront GPU probe -> dist/tests/${name}.html`);
}
