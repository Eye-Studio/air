import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const base=new URL('../docs/evidence/native-forest-window-20261108/',import.meta.url);
const read=name=>readFileSync(new URL(name,base));
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
test('native full-mesh refit retains all21 baseline binary artifacts and actual window profiling evidence',()=>{
  const comparisonBytes=read('bvh-comparison.json');
  assert.equal(sha(comparisonBytes),'6ab6549bdb8ca7553438a3b886750e061a4055a02831fa3ac28a6c7f559f6944');
  const comparison=JSON.parse(comparisonBytes),afterBytes=read('after-bvh-report.json'),after=JSON.parse(afterBytes);
  assert.equal(sha(afterBytes),comparison.afterReportSha256);
  const before=JSON.parse(readFileSync(new URL('../docs/evidence/native-forest-capture-20261108/report.json',import.meta.url)));
  assert.equal(comparison.beforeReportSha256,'54e803a837eb160bf0f2f7c7cf6c9b2a34e49c0d41d38786d897d05008803c5c');
  assert.equal(comparison.exact,true);assert.equal(comparison.artifacts.length,21);
  assert.equal(after.execution_passed,true);assert.deepEqual(after.errors,[]);
  assert.equal(after.ordinary_accepted,false);assert.equal(after.performance_accepted,false);
  for(const item of comparison.artifacts){
    assert.deepEqual(before.pins[item.name],{bytes:item.bytes,sha256:item.sha256});
    assert.deepEqual(after.pins[item.name],before.pins[item.name]);
  }
  for(const [name,digest]of [['stderr.log','b600895ddb501cd1d508601f7e5d618e9336cc00c320beb12cd95b3aa74a0f79'],
    ['after-window-stderr.log','ce508e9e693306541dbcad3ecdfa5febb9bd1e029a41d9cc465a98e61b6f4958']]){
    const bytes=read(name);assert.equal(sha(bytes),digest);const log=bytes.toString();
    assert.match(log,/GPU backend: Vulkan/);assert.match(log,/Surface Bgra8Unorm 1280x800/);
    assert.match(log,/Shared Pro optional ready: Reflections/);
    assert.ok(log.split('\n').filter(l=>l.includes('frame-profile CPU')&&l.includes('warming=false')&&l.includes('640x400')).length>=5);
    assert.doesNotMatch(log,/ERROR|panicked at|Validation Error/);
  }
});
