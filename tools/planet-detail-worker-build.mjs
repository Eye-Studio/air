import {createHash} from 'node:crypto';
import {build} from 'esbuild';

export async function bundlePlanetDetailWorker(root){
  const result=await build({absWorkingDir:root,entryPoints:['env/browser/planet-detail-compositor-worker.mjs'],
    bundle:true,write:false,format:'esm',platform:'browser',target:['es2020'],minify:true,legalComments:'none'});
  const source=result.outputFiles[0].text;
  const hash=createHash('sha256').update(source).digest('hex').slice(0,10);
  return {name:`planet-detail-worker.${hash}.js`,source};
}
