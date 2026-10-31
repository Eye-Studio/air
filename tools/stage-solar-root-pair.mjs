import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {createHash} from 'node:crypto';
const [basePath,candidatePath,destination,...extra]=process.argv.slice(2);
if(!basePath||!candidatePath||!destination||extra.length)throw Error('Expected two staged fixture directories and output directory');
const base=resolve(basePath),candidate=resolve(candidatePath),out=resolve(destination);
const a=JSON.parse(await readFile(join(base,'fixture.json'),'utf8'));
const b=JSON.parse(await readFile(join(candidate,'fixture.json'),'utf8'));
for(const key of Object.keys(a).filter(k=>k!=='code'))if(JSON.stringify(a[key])!==JSON.stringify(b[key]))throw Error('Pair ABI/input descriptor drift: '+key);
if(a.code===b.code)throw Error('Changed candidate required');
function uninstrument(code){
 for(const anchor of ['solarSurfaceReplayQueries++;','f32(solarSurfaceReplayQueries)'])
  if(code.split(anchor).length!==2)throw Error('Counter strip anchor drift');
 return code.replace('solarSurfaceReplayQueries++;','').replace('f32(solarSurfaceReplayQueries)','0.0');
}
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
await mkdir(out,{recursive:true});const hashes={};
for(const buffer of a.buffers.filter(v=>v.path)){
 if(!/^[a-z]+\.bin$/.test(buffer.path))throw Error('Pair input path');
 const x=await readFile(join(base,buffer.path)),y=await readFile(join(candidate,buffer.path));
 if(!x.equals(y))throw Error('Pair raw input generation mismatch: '+buffer.path);
 hashes[buffer.path]=sha(x);await writeFile(join(out,buffer.path),x);
}
const fixture={...a,code:uninstrument(a.code),comparisonCode:uninstrument(b.code)};
await writeFile(join(out,'fixture.json'),JSON.stringify(fixture));
const receipt={schema:1,baselineCodeSHA256:sha(fixture.code),candidateCodeSHA256:sha(fixture.comparisonCode),inputSHA256:hashes,
 baseline:JSON.parse(await readFile(join(base,'receipt.json'),'utf8')),
 candidate:JSON.parse(await readFile(join(candidate,'receipt.json'),'utf8')),
 scope:'Uninstrumented matched actual captured global-root component, no full Solar transport/frame/FPS claim'};
await writeFile(join(out,'receipt.json'),JSON.stringify(receipt,null,2));
console.log(JSON.stringify({output:out,baseline:receipt.baselineCodeSHA256,candidate:receipt.candidateCodeSHA256,scope:receipt.scope}));
