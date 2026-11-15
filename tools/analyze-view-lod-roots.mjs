import {readFile,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {buildViewLodRayFixture,checkViewLodRays} from './helpers/view-lod-ray-fixture.mjs';
const[directory,output]=process.argv.slice(2),root=resolve(directory),f=await buildViewLodRayFixture();
const input=await readFile(join(root,'rays.bin'));
if(!input.equals(Buffer.from(f.input.buffer)))throw Error('Raw executed inputs differ from rebuilt fixture');
const source=await readFile(join(root,'source.wgsl'),'utf8');if(source!==f.source)throw Error('Executed shader differs');
const report=checkViewLodRays(f,await readFile(join(root,'actual.bin')));
await writeFile(resolve(output),JSON.stringify(report,null,2),{flag:'wx'});console.log(JSON.stringify(report));
