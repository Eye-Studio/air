import { readFile,writeFile,mkdir,copyFile,realpath } from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { build } from 'esbuild';
import { inspectCharacterSpecularCapture } from './inspect-character-specular-capture.mjs';
import { inspectSpecularCapture } from './inspect-specular-capture.mjs';
const [input,host,name,negativeOnly]=process.argv.slice(2);
if(negativeOnly!==undefined&&negativeOnly!=='--inactive-negative-only')throw Error('Unknown staging mode');
if(!path.isAbsolute(input??'')||!path.isAbsolute(host??'')||!/^character-specular-counters-[a-z0-9-]+$/.test(name??''))throw Error('Absolute reviewed actor capture/host dist and NEW character-specular-counters-* slot required');
const bytes=await readFile(input),inventory=inspectCharacterSpecularCapture(bytes);
if(!['7b042c189ce1a3f23de08eb65db8f40665eda849382920c22649ee2f6f6e04cf',
  '1fa2dd96acfa8af2ab63c49033f46f88ab248b2e872045329b30b4a060e4909d'].includes(inventory.fileSha256)
  ||inventory.shadowBvh.triCount!==94800||inventory.legacyTriCount!==0)throw Error('Exact reviewed full actor frame186/712 required');
const contribution=inspectSpecularCapture(bytes).outputVsLitColorRgb;
if(!contribution||contribution.nonfiniteRgbValues!==0)throw Error('Finite RGB contribution witness required');
if(contribution.differingPixels===0&&negativeOnly!=='--inactive-negative-only')throw Error('Inactive reflection capture: only explicit --inactive-negative-only reproduction is permitted; not a cost workload');
if(contribution.differingPixels>0&&negativeOnly)throw Error('Inactive negative-only mode requires an inactive capture');
const root=await realpath(host),parent=await realpath(path.join(root,'tests'));
if(path.dirname(parent)!==root)throw Error('Tests directory escapes host');
const directory=path.join(parent,name);await mkdir(directory);
const built=await build({absWorkingDir:path.resolve(import.meta.dirname,'..'),entryPoints:['tests/specular-browser-replay-runner.mjs'],
  format:'esm',platform:'browser',target:'es2022',bundle:true,write:false,metafile:true,logLevel:'silent'});
const html=(await readFile(new URL('../tests/specular-browser-replay.html',import.meta.url),'utf8')).replace('./specular-browser-replay-runner.mjs','./runner.mjs');
await writeFile(path.join(directory,'index.html'),html,{flag:'wx'});
await writeFile(path.join(directory,'runner.mjs'),built.outputFiles[0].contents,{flag:'wx'});
await copyFile(input,path.join(directory,'capture.airspc'),constants.COPYFILE_EXCL);
const sha=b=>createHash('sha256').update(b).digest('hex');
if(sha(await readFile(path.join(directory,'capture.airspc')))!==inventory.fileSha256)throw Error('Staged capture mismatch');
const receipt={captureSha256:inventory.fileSha256,captureBytes:bytes.length,runnerSha256:sha(built.outputFiles[0].contents),
  htmlSha256:sha(html),inputs:Object.keys(built.metafile.inputs),ordinaryEntrypointUnchanged:true,gpuAccepted:false,
  inactiveNegativeOnly:Boolean(negativeOnly),contribution,
  scope:'Exact reviewed actor frame'+inventory.frame.serial+'; per-stage character BVH counts, not hardware timing or performance candidate'};
await writeFile(path.join(directory,'receipt.json'),JSON.stringify(receipt,null,2),{flag:'wx'});
console.log(JSON.stringify({directory,...receipt}));
