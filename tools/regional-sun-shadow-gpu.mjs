import {readFile,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {buildRegionalCasterQueryFixture} from './helpers/regional-caster-query-fixture.mjs';
import {run as runMap} from './geographic-sun-shadow-gpu.mjs';

export async function run([dawn,out,biasMode='default']){
  const modes={default:null,zero:{constant:0,slope:0},constant:{constant:2,slope:0}};
  if(!Object.hasOwn(modes,biasMode))throw RangeError('Bias mode must be default, zero or constant');
  const fixture=await buildRegionalCasterQueryFixture(await readFile('assets/world/terrain/global/relief-10min.airdem'));
  const elevation=15*Math.PI/180;
  try{
    return await runMap([dawn,out],{fixture,resolution:1024,offsetMeters:50,rasterBias:modes[biasMode],
      sunDirection:[Math.cos(elevation),Math.sin(elevation),0]});
  }finally{
    for(const path of ['engine/world/geographic-caster-mesh.mjs','tools/helpers/regional-caster-query-fixture.mjs',
      'tools/regional-sun-shadow-gpu.mjs'])
      await writeFile(join(out,'source-'+path.replaceAll('/','__')),await readFile(path));
  }
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)
  run(process.argv.slice(2)).then(r=>console.log(JSON.stringify({passed:r.passed,records:r.records.length,errors:r.errors})))
    .catch(e=>{console.error(e);process.exitCode=1;});
