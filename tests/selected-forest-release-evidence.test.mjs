import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createOpticalEvidenceReader} from '../tools/helpers/optical-evidence-reader.mjs';

const archive=await createOpticalEvidenceReader(new URL('../docs/evidence/forest-selected-release-20261108/',import.meta.url));
const sha=b=>createHash('sha256').update(b).digest('hex');

test('selected main-based Forest GPU receipts retain actual inputs and outputs without claiming browser acceptance',async()=>{
 for(const name of Object.keys(archive.index.artifacts))await archive.readArtifact(name);
 const reports={};
 for(const [kind,digest]of [['forest','9a4d822c6ab80dc2765c1fb5a0850a1bcef2a5d4475b832e9563a228284a5003'],
  ['orbital','8a9aa4a99162bc74b5ba9bbcf52034370604719be2d5c428d515b95e1f3b66cb']]){
  const raw=await archive.readArtifact(kind+'/report.json');assert.equal(sha(raw),digest);
  const report=JSON.parse(raw);reports[kind]=report;
  assert.equal(report.executionPassed,true);assert.deepEqual(report.errors,[]);
  assert.equal(report.ordinaryAccepted,false);assert.equal(report.performanceAccepted,false);
  for(const [name,pin]of Object.entries(report.pins)){
   const raw=await archive.readArtifact(kind+'/'+name);
   assert.equal(raw.length,pin.bytes);assert.equal(sha(raw),pin.sha256);
  }
 }
 assert.equal(reports.forest.frontFace,'cw');assert.ok(reports.forest.treePixels>60000);
 assert.equal(reports.forest.resourcesAfterDispose,0);
 assert.equal(reports.orbital.dispatches,6);assert.equal(reports.orbital.outputs.absent[0][3],-1);
 assert.equal(reports.orbital.outputs.absent[1][3],100);assert.equal(reports.orbital.outputs.absent[2][3],995);
 assert.deepEqual(reports.orbital.outputs.absent[1],reports.orbital.outputs.orbital[1]);
});

test('selected clean revision, Node suite and Naga modules are retained separately from publication',async()=>{
 const info=JSON.parse(await archive.readArtifact('selected-build-info.json'));
 assert.equal(info.revision,'96478624b7fc25e353be30c59df7ce4d42dcee03');
 assert.equal(info.dirty,false);assert.equal(info.bundles.app,'app.da64b73729.js');
 const node=(await archive.readArtifact('selected-node.log')).toString();
 assert.match(node,/pass 3205\b/);assert.match(node,/fail 0\b/);assert.match(node,/skipped 40\b/);
 const naga=JSON.parse((await archive.readArtifact('selected-naga.log')).toString());
 assert.equal(naga.passed,26);assert.equal(naga.gpuExecution,false);
});

test('successful selected release has independent public revision and exact committed forest asset receipts',async()=>{
 const run=JSON.parse(await archive.readArtifact('deployment.json'));
 assert.equal(run.id,42520369034);assert.equal(run.conclusion,'success');
 assert.equal(run.sha,'96478624b7fc25e353be30c59df7ce4d42dcee03');
 for(const id of [128852349595,128853854464])assert.equal(run.jobs.find(j=>j.id===id)?.conclusion,'success');
 const web=JSON.parse(await archive.readArtifact('public-verification.json'));
 const forest=JSON.parse(await archive.readArtifact('public-forest.json'));
 assert.equal(web.revision,run.sha);assert.equal(forest.revision,run.sha);
 assert.equal(forest.gpuExecution,false);assert.equal(forest.assets.length,2);
 assert.match(forest.card,/\(.*\)/);
 for(const asset of forest.assets){assert.equal(asset.status,200);assert.equal(asset.type,'image/svg+xml');}
 const log=(await archive.readArtifact('build-job.log')).toString();
 for(const stage of ['terrain','imagery','imagery-lod','imagery-detail'])
  assert.match(log,new RegExp('\\['+stage+' [^\\n]+RUN [^\\n]+\\r?\\n[^\\n]+CACHED'));
});
