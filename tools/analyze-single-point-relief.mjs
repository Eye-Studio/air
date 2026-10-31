import {readFile,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {checkSinglePointResults} from './candidates/single-point-result-check.mjs';
const [input,output,...extra]=process.argv.slice(2);
if(!input||!output||extra.length)throw Error('Expected fixture directory and output JSON');
const dir=resolve(input),read=async name=>JSON.parse(await readFile(join(dir,name+'.json'),'utf8'));
const receipt=await read('receipt');
const reports=[];for(const arm of ['original','specialized','control'])reports.push(await read(arm+'-report'));
const result={...checkSinglePointResults(...reports,receipt.count),fixture:receipt,
 compileMillis:reports.map(r=>r.compileMillis),scope:'Detailed relief geometry equality and discriminating zero-height control, not full Solar dispatch, whole-frame cost or FPS.'};
await writeFile(resolve(output),JSON.stringify(result,null,2));console.log(JSON.stringify(result));
