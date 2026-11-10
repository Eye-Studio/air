import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';
const sha=b=>createHash('sha256').update(b).digest('hex');
const bytes=readFileSync('.air-agents/planet-imagery-worker-cpu-20261111.json'),receipt=JSON.parse(bytes);
for(const source of Object.values(receipt.sources)){
  if(sha(Buffer.from(source.base64,'base64'))!==source.sha256)throw Error('Worker evidence source mismatch');
}
if(sha(Buffer.from(receipt.bundle.base64,'base64'))!==receipt.bundle.sha256)throw Error('Worker bundle evidence mismatch');
const directory='docs/evidence/planet-imagery-worker-cpu-20261111';mkdirSync(directory,{recursive:true});
const packed=gzipSync(bytes,{level:9}),manifest={bytes:packed.length,sha256:sha(packed)};
writeFileSync(directory+'/capture.json.gz',packed,{flag:'wx'});
writeFileSync(directory+'/manifest.json',JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify(manifest));
