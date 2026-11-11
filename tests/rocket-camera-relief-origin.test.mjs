import test from 'node:test';
import assert from 'node:assert/strict';
import {withRocketCameraRelief} from '../tools/helpers/rocket-camera-relief-fixture.mjs';

test('camera relief rejects invalid origins before fixture access or network',async t=>{
  const fetch=t.mock.method(globalThis,'fetch',()=>{
    throw Error('Invalid origin must not start network');
  });
  const origins=[
    'http://example.invalid',
    'ftp://example.invalid',
    'file:///terrain',
    'https://user@example.invalid',
    'https://:password@example.invalid',
    'https://user:password@example.invalid',
    'https://example.invalid/terrain',
    'https://example.invalid/terrain/',
    'https://example.invalid/?terrain=1',
    'https://example.invalid/#terrain',
    'https://example.invalid/terrain?detail=1#point',
  ];
  for(const origin of origins)await t.test(origin,async()=>{
    const accesses=[];
    const fixture=new Proxy({}, {get(_target,key){
      accesses.push(key);
      throw Error('Invalid origin must not access fixture');
    }});
    await assert.rejects(withRocketCameraRelief(fixture,origin),{
      name:'AssertionError',message:'Exact HTTPS origin',
    });
    assert.deepEqual(accesses,[]);
    assert.equal(fetch.mock.callCount(),0);
  });
});
