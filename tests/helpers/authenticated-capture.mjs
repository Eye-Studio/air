import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
const root=new URL('../../',import.meta.url),sha=b=>createHash('sha256').update(b).digest('hex');
export function loadAuthenticatedCapture(path){
  const base=new URL(path+'/',root),packed=readFileSync(new URL('captures.json.gz',base));
  const manifest=JSON.parse(readFileSync(new URL('manifest.json',base))),archive=JSON.parse(gunzipSync(packed));
  assert.equal(packed.length,manifest.bytes);assert.equal(sha(packed),manifest.sha256);
  const parentBytes=readFileSync(new URL(archive.parent.path,root));assert.equal(sha(parentBytes),archive.parent.sha256);
  const parent=JSON.parse(gunzipSync(parentBytes)),blob=key=>Buffer.from(archive.blobs[key]??parent.blobs[key],'base64');
  for(const [key,value]of Object.entries(archive.blobs))assert.equal(sha(Buffer.from(value,'base64')),key);
  for(const run of Object.values(archive.runs)){
    for(const key of [...Object.values(run.files),...Object.values(run.sources)])assert.equal(sha(blob(key)),key);
    if(run.setupFailure){
      assert.equal(run.revision,null);assert.deepEqual(run.sources,{});
      const owner=JSON.parse(blob(run.files['owner.json']));assert.equal(owner.passed,false);assert.equal(owner.code,1);
      assert.equal(run.files['probe/source-provenance.json'],undefined);continue;
    }
    const provenance=JSON.parse(blob(run.files['probe/source-provenance.json']));
    for(const s of provenance.files)assert.equal(run.sources[s.relativePath],s.sha256);
  }
  return{archive,file:(run,path)=>blob(archive.runs[run].files[path]),json:(run,path)=>JSON.parse(blob(archive.runs[run].files[path]))};
}
