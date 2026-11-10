import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {relative,resolve,join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';
const sha=b=>createHash('sha256').update(b).digest('hex');
const receipt=JSON.parse(readFileSync('.air-agents/planet-imagery-composite-cpu-20261111.json'));
const sources={};
for(const s of receipt.sources){
  const file=fileURLToPath(s.url),path=relative(resolve('.'),file).replaceAll('\\','/');
  if(path.startsWith('../'))throw Error('Source outside repository');
  let bytes=readFileSync(file);
  if(sha(bytes)!==s.sha256){
    const historical=execFileSync('git',['show','8290c71e8:'+path]);
    const lf=historical.toString().replace(/\r\n/g,'\n');
    bytes=[historical,Buffer.from(lf),Buffer.from(lf.replace(/\n/g,'\r\n'))].find(b=>sha(b)===s.sha256);
  }
  if(!bytes||sha(bytes)!==s.sha256)throw Error('Source identity mismatch: '+path);
  sources[path]={sha256:s.sha256,base64:bytes.toString('base64')};
}
const directory='docs/evidence/planet-imagery-composite-cpu-20261111';
mkdirSync(directory,{recursive:true});
const packed=gzipSync(Buffer.from(JSON.stringify({schema:1,receipt,sources})),{level:9});
writeFileSync(join(directory,'capture.json.gz'),packed,{flag:'wx'});
writeFileSync(join(directory,'manifest.json'),JSON.stringify({bytes:packed.length,sha256:sha(packed)},null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({bytes:packed.length,sha256:sha(packed)}));
