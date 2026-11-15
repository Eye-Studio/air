import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {zipSync,unzipSync,strToU8} from 'three/examples/jsm/libs/fflate.module.js';
const [directory,output]=process.argv.slice(2);assert.ok(directory&&output);
const hash=b=>createHash('sha256').update(b).digest('hex');
const inherited=readFileSync(new URL('../docs/evidence/raster-seed-terrain-20261115.zip',import.meta.url));
assert.equal(hash(inherited),'8b00d93566c84c003dcccfdcbac26806f795f963354fc3b076f824f9a9d23b15');
const parent=unzipSync(inherited),files={},references={};
for(const name of ['canonical.bin','fallback.bin','field.bin','canonical.wgsl']){
  const path='probe/'+name,bytes=readFileSync(join(directory,path));
  assert.ok(bytes.equals(Buffer.from(parent[path])),'Inherited input/output differs: '+path);references[path]=hash(bytes);
}
for(const path of ['owner.json','probe/covered.bin','probe/uniforms.bin','probe/raster-frame.bin','probe/positions.bin',
  'probe/normals.bin','probe/uvs.bin','probe/indices.bin','probe/terrain-metadata.json','probe/report.json'])files[path]=readFileSync(join(directory,path));
files['terrain-frustum-error.mjs']=readFileSync(new URL('../engine/world/terrain-frustum-error.mjs',import.meta.url));
if(existsSync(join(directory,'probe/pass-timings.json'))){
  files['probe/pass-timings.json']=readFileSync(join(directory,'probe/pass-timings.json'));
  files['seeded-pass-attribution.mjs']=readFileSync(new URL('./helpers/seeded-pass-attribution.mjs',import.meta.url));
}
if(existsSync(join(directory,'probe/fallback-bands.json'))){
  files['probe/fallback-bands.json']=readFileSync(join(directory,'probe/fallback-bands.json'));
  for(let i=0;i<3;i++)files[`probe/seed-fallback-${i}.wgsl`]=readFileSync(join(directory,`probe/seed-fallback-${i}.wgsl`));
  files['seeded-fallback-bands.mjs']=readFileSync(new URL('./helpers/seeded-fallback-bands.mjs',import.meta.url));
}
if(existsSync(join(directory,'probe/root-work.wgsl'))){
  files['probe/root-work.wgsl']=readFileSync(join(directory,'probe/root-work.wgsl'));
  for(const name of ['canonical','fallback','covered'])files[`probe/${name}-work.bin`]=readFileSync(join(directory,`probe/${name}-work.bin`));
  files['seeded-root-work.mjs']=readFileSync(new URL('./helpers/seeded-root-work.mjs',import.meta.url));
}
files['manifest.json']=strToU8(JSON.stringify({inheritedArchiveSHA256:hash(inherited),references},null,2));
const bytes=zipSync(files,{level:9});writeFileSync(output,bytes,{flag:'wx'});console.log(JSON.stringify({sha256:hash(bytes),bytes:bytes.length}));
