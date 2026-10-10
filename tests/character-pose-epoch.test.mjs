import test from 'node:test';
import assert from 'node:assert/strict';
import { requireCharacterPoseEpoch, CHARACTER_POSE_MAX_EPOCH } from '../engine/character/pose-epoch.mjs';
import { packCharacterGpuSkinFrame } from '../engine/character/gpu-skinning-packet.mjs';
import { packCharacterGpuSupportUniform } from '../engine/character/gpu-support-packet.mjs';
import { buildCharacterPoseChainFixture } from '../tools/character-pose-chain-fixture.mjs';

const identity=()=>new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]);
test('epoch is an exact bounded f32 integer in both uniform ABIs',()=>{
  for(const epoch of [0,1,17,65537,CHARACTER_POSE_MAX_EPOCH]) {
    assert.equal(requireCharacterPoseEpoch(epoch),epoch);
    const frame=packCharacterGpuSkinFrame({revision:1,vertexCount:1,vertexCapacity:1,boneCount:1,boneCapacity:1,
      boneMatrices:identity(),bindMatrixInverse:identity(),matrixWorld:identity(),poseEpoch:epoch});
    const support=packCharacterGpuSupportUniform({revision:1,vertexCount:1,vertexCapacity:1,headlampIndex:0,
      modelMatrix:identity(),up:{x:0,y:1,z:0},targetFootHeight:0,grounded:true,poseEpoch:epoch});
    assert.equal(frame.params[37],epoch); assert.equal(support.words[25],epoch);
    assert.equal(frame.poseEpoch,epoch);assert.equal(support.poseEpoch,epoch);
    assert.equal(frame.params.byteLength,160);assert.equal(support.params.byteLength,128);
  }
  for(const invalid of [-1,.5,0x1000000,NaN,Infinity,'17']) assert.throws(()=>requireCharacterPoseEpoch(invalid),/poseEpoch/);
});

test('stale witness checks support rejection, not a manufactured pose mismatch',async()=>{
  const stale=(await buildCharacterPoseChainFixture('identity','stale-valid')).cases[0];
  const posed=new Float32Array(Uint32Array.from(stale.support.seed_pose).buffer);
  assert.deepEqual(Array.from(posed),stale.expected);
  assert.equal(posed[3],16);assert.equal(stale.support.params[25],17);
  const rejected=(await buildCharacterPoseChainFixture('identity','stale-reject')).cases[0];
  assert.deepEqual(rejected.expected,stale.expected);
  assert.equal(rejected.support.expected.at(-1),1);
  assert.deepEqual(rejected.support.expected.slice(4,24),Array(20).fill(0));
});
