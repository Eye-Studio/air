import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {loadRocketEvidence} from '../../tests/helpers/rocket-evidence-cas.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const plain=x=>JSON.parse(JSON.stringify(x));
export const ANALYTIC_REFERENCE_CASES=Object.freeze(['ambient','headlamp-clear','headlamp-blocked','line-clear',
  'line-blocked','both-clear','both-blocked','shadows-off']);

/** Immutable prior GPU output for exact-input correctness, never a new GPU baseline. */
export function archivedLocalEmitterReference(){
  const e=loadRocketEvidence(new URL('../../docs/evidence/local-emitter-execution-20261111/',import.meta.url),[
    ['../local-emitter-compile-20261111/capture.json.gz','b30d4b32a9053311c0f7d8048e3f255300ee457364c6f2fc9ada6fb27a91e8c0'],
  ]);
  assert.equal(e.manifest.sha256,'f312ec6544eb02944db3b914a84825f49d83c8315b183ac78c0ee4be41c5a680');
  const files=e.archive.cases.execution.files,read=name=>e.blob(files['probe/'+name]),json=name=>JSON.parse(read(name));
  const owner=JSON.parse(e.blob(files['owner.json']));assert.equal(owner.code,0);assert.equal(owner.deadlineExpired,false);
  const report=json('report.json');assert.equal(report.passed,true);assert.deepEqual(report.errors,[]);
  const manifest=json('candidate-manifest.json');
  const identity=Object.freeze({archiveSha256:e.manifest.sha256,ownerPid:owner.pid,
    sourceSha256:'8a37de050cf6020e23576727a20b0e0c30048214c5b3939da9de0ec2cadaca42',
    scope:'Archived actual GPU canonical outputs only; no current canonical execution or matched performance baseline'});
  return {
    identity,caseNames:ANALYTIC_REFERENCE_CASES,
    assertSource(source){assert.equal(sha(source),identity.sourceSha256);assert.ok(Buffer.from(source).equals(read('canonical.wgsl')));},
    assertContracts(contracts){assert.deepEqual(plain(contracts),json('contracts.json'));},
    assertScene({manifest:current,seed,spheres,line,packets}){
      assert.equal(current.primaryWater,false);assert.equal(current.bytesPerPixel,384);
      assert.deepEqual(plain(current.layouts),manifest.layouts);
      assert.ok(Buffer.from(seed.data.buffer,seed.data.byteOffset,seed.data.byteLength).equals(read('execution-seed.f32.bin')));
      assert.ok(Buffer.from(spheres.buffer,spheres.byteOffset,spheres.byteLength).equals(read('execution-spheres.bin')));
      assert.ok(Buffer.from(line.buffer,line.byteOffset,line.byteLength).equals(read('execution-lines.bin')));
      // These zero-packet lengths are the authenticated old fixture's resource recipe.
      for(const[name,length]of [['boxes',24],['character',32],['terrain',32],['water',32],['relief',256]]){
        assert.equal(packets[name].length,length);
        assert.ok(new Uint8Array(packets[name].buffer,packets[name].byteOffset,packets[name].byteLength).every(byte=>byte===0));
      }
    },
    read(name,uniform){
      assert.ok(ANALYTIC_REFERENCE_CASES.includes(name));
      const bytes=Buffer.from(uniform.buffer,uniform.byteOffset,uniform.byteLength);
      assert.ok(bytes.equals(read('execution-'+name+'-uniform.bin')),'Exact reference uniform '+name);
      assert.equal(bytes.readFloatLE(56),3,'Uploaded method must remain analytic bucket');
      const output=read('execution-'+name+'-canonical.bin');
      const row=report.execution.cases.find(row=>row.name===name);assert.equal(sha(output),row.canonicalSha256);
      return Buffer.from(output);
    },
  };
}
