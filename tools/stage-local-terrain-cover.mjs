import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {buildLocalCoverFixture} from './local-terrain-cover-fixture.mjs';
await mkdir('dist/tests',{recursive:true});
const fixture=buildLocalCoverFixture({adversarial:true});
await writeFile('dist/tests/local-terrain-cover-fixture.json',JSON.stringify(fixture));
// Reuse the numerical runner while preserving an independent checked-in source.
let html=await readFile('tests/terrain-distance-gpu.html','utf8');
html=html.replaceAll('terrain-distance-fixture.json','local-terrain-cover-fixture.json')
 .replace(" if(params.get('mutate')==='miss')code=code.replace('bitcast<u32>(intersectGravityBody(current.origin.xyz,current.direction.xyz))','bitcast<u32>(-1.0)');",'')
 .replaceAll('Air scalar terrain distance gate','Air local terrain cover gate')
 .replaceAll('PASS exact scalar terrain distances and visibility','PASS exact local terrain cover')
 .replaceAll('visibilityComparisons:rows.length*fixture.cases.length,','')
 .replace('const module=device.createShaderModule({code}),info=await module.getCompilationInfo();',
  `if(params.get('mutate')==='cover')code=code.replace('fn terrainCoversBodyInterval(ro: vec3f, rd: vec3f, endT: f32) -> bool {','fn terrainCoversBodyInterval(ro: vec3f, rd: vec3f, endT: f32) -> bool { return true;');
 const module=device.createShaderModule({code}),info=await module.getCompilationInfo();`)
 .replaceAll('Exact scalar terrain distance','Local terrain cover')
 .replaceAll('const input=upload(fixture.cases.flat()),bytes=fixture.cases.length*16;',
  'const input=upload(fixture.cases.flat()),bytes=fixture.cases.length*32;')
 .replace('let hits=0,misses=0;','let hits=0,misses=0,saved=0;')
 .replaceAll('i*4','i*8')
 .replace("if(roots[i*8]>0)hits++;else misses++;",`if(roots[i*8]>0)hits++;else misses++;
   const [oldQueries,newQueries,queryMagic,queryIndex]=values.slice(i*8+4,i*8+8);
   if(newQueries>oldQueries||queryMagic!==4321||queryIndex!==i+1)throw Error('Invalid body-query receipt');
   saved+=oldQueries-newQueries;`)
 .replaceAll('(fixture.cases.length-2)*4','(fixture.cases.length-2)*8')
 .replaceAll('(fixture.cases.length-1)*4','(fixture.cases.length-1)*8')
 .replace('rows.push({scenario:scenario.label,cases:fixture.cases.length,hits,misses});',
  'rows.push({scenario:scenario.label,cases:fixture.cases.length,hits,misses,saved});')
 .replace('if(errors.length)throw Error',"if(!rows.some(row=>row.saved>0))throw Error('No body searches skipped');\n if(errors.length)throw Error");
await writeFile('dist/tests/local-terrain-cover-gpu.html',html);
console.log(JSON.stringify({cases:fixture.cases.length,scenarios:fixture.scenarios.length}));
