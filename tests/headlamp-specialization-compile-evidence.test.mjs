import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';

test('incomplete compiler probe cannot be mistaken for specialization timing',()=>{
  const files=unzipSync(readFileSync(new URL('../docs/evidence/headlamp-specialization-compile-20261113/incomplete.zip',import.meta.url)));
  const owner=JSON.parse(Buffer.from(files['owner.json']));
  assert.equal(owner.passed,false);assert.equal(owner.deadlineExpired,true);
  assert.equal(owner.signal,'SIGKILL');assert.equal(owner.killError,null);
  assert.ok(owner.elapsedMs>=360000);assert.ok(files['canonical-started.json']);
  assert.equal(files['canonical-result.json'],undefined);assert.equal(files['analytic-result.json'],undefined);
  assert.equal(files['analytic.wgsl'],undefined);assert.equal(files['result.json'],undefined);
  const code=Buffer.from(files['canonical.wgsl']).toString();
  assert.equal(Buffer.byteLength(code),87139);assert.match(code,/fn directMain\(/);
  assert.match(code,/if \(u.flags0.z < 0.5\)/);assert.match(code,/if \(u.flags0.z < 2.5\)/);
});
