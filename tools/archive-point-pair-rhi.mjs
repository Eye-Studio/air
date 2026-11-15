import assert from 'node:assert/strict';
import {readFile, readdir, mkdir, writeFile} from 'node:fs/promises';
import {resolve, join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {readPointPairRhiEvidence} from './point-pair-rhi-evidence.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');

export async function archivePointPairRhi(input, output,{finiteAnglesRhi=false,pointStatisticsMemo=false}={}) {
  assert.equal(typeof finiteAnglesRhi,'boolean');
  assert.equal(typeof pointStatisticsMemo,'boolean');assert.ok(!pointStatisticsMemo||!finiteAnglesRhi);
  const result = await readPointPairRhiEvidence(input,{finiteAnglesRhi,pointStatisticsMemo});
  const files = {}, blobs = {};
  async function walk(prefix = '') {
    for (const entry of await readdir(join(input, prefix), {withFileTypes:true})) {
      const name = prefix ? prefix + '/' + entry.name : entry.name;
      assert.ok(!entry.isSymbolicLink(), 'Evidence must not follow symlinks');
      if (entry.isDirectory()) await walk(name);
      else {
        assert.ok(entry.isFile());
        const bytes = await readFile(join(input, name)), hash = sha(bytes);
        files[name] = {sha256:hash, bytes:bytes.length};
        blobs[hash] ??= {base64:bytes.toString('base64'), bytes:bytes.length};
      }
    }
  }
  await walk();
  const archive = {schema:1, parents:[], cases:{rhi:{files}}, blobs};
  // Revalidate through the archive port, not through the original directory.
  const replay = await readPointPairRhiEvidence('', {finiteAnglesRhi,pointStatisticsMemo,read:async name => {
    const ref = files[name]; assert.ok(ref, 'Missing archived evidence: ' + name);
    const bytes = Buffer.from(blobs[ref.sha256].base64, 'base64');
    assert.equal(bytes.length,ref.bytes); assert.equal(sha(bytes),ref.sha256);
    return bytes;
  }});
  assert.deepEqual(replay, result);
  const packed = gzipSync(Buffer.from(JSON.stringify(archive)), {level:9});
  const manifest = {schema:1, parents:[], bytes:packed.length, sha256:sha(packed),
    files:Object.keys(files).length, uniqueBlobs:Object.keys(blobs).length,
    result, promotion:{approved:false, reason:result.accepted
      ? 'Frozen RHI gates passed; application promotion requires separate approval and integration'
      : 'Full frozen cost gate did not pass; no default activation'}};
  await mkdir(output,{recursive:true});
  await writeFile(join(output,'capture.json.gz'),packed,{flag:'wx'});
  await writeFile(join(output,'manifest.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});
  return {bytes:manifest.bytes,sha256:manifest.sha256,files:manifest.files,uniqueBlobs:manifest.uniqueBlobs,accepted:result.accepted};
}

if(process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  assert.ok(process.argv.length===4||process.argv.length===5&&['--finite-angles','--point-stats-memo'].includes(process.argv[4]));
  console.log(JSON.stringify(await archivePointPairRhi(resolve(process.argv[2]),resolve(process.argv[3]),{finiteAnglesRhi:process.argv[4]==='--finite-angles',pointStatisticsMemo:process.argv[4]==='--point-stats-memo'})));
}
