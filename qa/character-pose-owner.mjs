import { createCharacterPosePass } from '../rhi/character-pose-pass.mjs';
import { packCharacterGpuSkinStatic, packCharacterGpuSkinFrame } from '../engine/character/gpu-skinning-packet.mjs';
import { packCharacterGpuSupportUniform } from '../engine/character/gpu-support-packet.mjs';

const identity = () => new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]);
const assert = (condition, message) => { if (!condition) throw Error(message); };
const near = (actual, expected, label) => {
  assert(Number.isFinite(actual) && Math.abs(actual - expected) < 2e-6,
    `${label}: ${actual} != ${expected}`);
};

export function fixture(count = 65, translation = 0, revision = 1, staticPacket = null) {
  const positions = new Float32Array(count * 3), normals = new Float32Array(count * 3);
  const weights = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    positions[i*3] = i*.01; positions[i*3+1] = 1+i*.01;
    normals[i*3+1] = 1; weights[i*4] = 1;
  }
  staticPacket ??= packCharacterGpuSkinStatic({ vertexCount:count, bindPositions:positions,
    bindNormals:normals, skinWeights:weights, skinIndices:new Uint16Array(count*4) },
  { revision:1, vertexCapacity:count, boneCapacity:1 });
  const bones = identity(); bones[13] = translation;
  const framePacket = packCharacterGpuSkinFrame({ revision, boneMatrices:bones,
    bindMatrixInverse:identity(), matrixWorld:identity(), vertexCount:count,
    vertexCapacity:count, boneCount:1, boneCapacity:1, staticPacket });
  // Start below the floor: support corrects penetration upward, never snaps down.
  const model = identity(); model[12] = 1.25; model[13] = -2; model[14] = -2;
  const supportPacket = packCharacterGpuSupportUniform({ revision, modelMatrix:model,
    up:{x:0,y:1,z:0}, targetFootHeight:0, vertexCount:count, vertexCapacity:count,
    headlampIndex:count-1, grounded:1 });
  return { staticPacket, framePacket, supportPacket };
}

// Negative control changes only which real GPU passes execute, never the oracle.
export function omitPass(encoder, label) {
  return { beginComputePass(desc) {
    if (desc.label !== label) return encoder.beginComputePass(desc);
    return { setPipeline(){}, setBindGroup(){}, dispatchWorkgroups(){}, end(){} };
  } };
}

async function readPublication(device, pub) {
  const poseBytes = pub.counts.vertexCount * 32;
  const supportBytes = (pub.counts.groupCount + 6) * 16;
  const read = device.createBuffer({ size:poseBytes+supportBytes,
    usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST });
  try {
    const copy = device.createCommandEncoder();
    copy.copyBufferToBuffer(pub.poseBuffer,0,read,0,poseBytes);
    copy.copyBufferToBuffer(pub.supportBuffer,0,read,poseBytes,supportBytes);
    device.queue.submit([copy.finish()]);
    await read.mapAsync(GPUMapMode.READ);
    const data = new Float32Array(read.getMappedRange().slice(0));
    read.unmap();
    return {pose:data.slice(0,poseBytes/4),support:data.slice(poseBytes/4)};
  } finally { read.destroy(); }
}

function verify(data, pub, translation) {
  const count = pub.counts.vertexCount;
  for (let i = 0; i < count; i++) {
    const values = [i*.01,1+i*.01+translation,0,pub.poseEpoch,0,1,0,0];
    for (let j = 0; j < 8; j++) near(data.pose[i*8+j],values[j],`vertex${i}.${j}`);
  }
  const base = pub.modelByteOffset/4;
  const model = [1,0,0,0,0,1,0,0,0,0,1,0,1.25,-1-translation,-2,1];
  for (let j = 0; j < 16; j++) near(data.support[base+j],model[j],`model${j}`);
  near(data.support[base+16],1.25+(count-1)*.01,'lampX');
  near(data.support[base+17],(count-1)*.01+.07,'lampY');
  near(data.support[base+18],-2,'lampZ');
  near(data.support[base+22],pub.poseEpoch,'final epoch');
  near(data.support[base+23],0,'final status');
}

export function packetsFromProbeCase(c, revision) {
  const frameWords = Uint32Array.from(c.bindings[2]);
  const frame = new Float32Array(frameWords.buffer);
  const packed = Uint32Array.from(c.bindings[0]), floats = new Float32Array(packed.buffer);
  const count = frameWords[32];
  assert(count > 0 && floats.length >= count*16,'Malformed static probe data');
  const positions = new Float32Array(count*3), normals = new Float32Array(count*3);
  const weights = new Float32Array(count*4), indices = new Uint32Array(count*4);
  for (let i=0;i<count;i++) {
    positions.set(floats.subarray(i*16,i*16+3),i*3);
    normals.set(floats.subarray(i*16+4,i*16+7),i*3);
    weights.set(floats.subarray(i*16+8,i*16+12),i*4);
    indices.set(packed.subarray(i*16+12,i*16+16),i*4);
  }
  const staticPacket = packCharacterGpuSkinStatic({vertexCount:count,bindPositions:positions,
    bindNormals:normals,skinWeights:weights,skinIndices:indices},
  {revision:1,vertexCapacity:frameWords[34],boneCapacity:frameWords[35]});
  const framePacket = packCharacterGpuSkinFrame({revision,staticPacket,vertexCount:count,
    boneCount:frameWords[33],vertexCapacity:frameWords[34],boneCapacity:frameWords[35],
    boneMatrices:new Float32Array(Uint32Array.from(c.bindings[1]).buffer),
    bindMatrixInverse:frame.slice(0,16),matrixWorld:frame.slice(16,32),weightThreshold:frame[36]});
  const sw = Uint32Array.from(c.support.params), sf = new Float32Array(sw.buffer);
  const supportPacket = packCharacterGpuSupportUniform({revision,modelMatrix:sf.slice(0,16),
    up:{x:sf[16],y:sf[17],z:sf[18]},targetFootHeight:sf[19],vertexCount:sw[20],
    vertexCapacity:sw[21],headlampIndex:sw[22],grounded:sw[24],normalOffset:sf[28]});
  return {staticPacket,framePacket,supportPacket};
}

function verifyAuthored(data, pub, c) {
  assert(data.pose.length===c.expected.length,'Authored pose length mismatch');
  assert(data.support.length===c.support.expected.length,'Authored support length mismatch');
  let maxPoseError = 0, maxSupportError = 0;
  for (let i=0;i<data.pose.length;i++) {
    const expected = i%8===3 ? pub.poseEpoch : c.expected[i];
    near(data.pose[i],expected,`authored pose${i}`);
    maxPoseError = Math.max(maxPoseError,Math.abs(data.pose[i]-expected));
  }
  for (let i=0;i<data.support.length;i++) {
    const partialEpoch = i<pub.modelByteOffset/4 && i%4===2;
    const finalEpoch = i===data.support.length-2;
    const expected = partialEpoch||finalEpoch ? pub.poseEpoch : c.support.expected[i];
    near(data.support[i],expected,`authored support${i}`);
    maxSupportError = Math.max(maxSupportError,Math.abs(data.support[i]-expected));
  }
  return {maxPoseError,maxSupportError};
}

export async function runGpuOwnerQa(authoredFixtures = null) {
  assert(navigator.gpu,'WebGPU unavailable');
  const adapter = await navigator.gpu.requestAdapter();
  assert(adapter,'No adapter');
  const device = await adapter.requestDevice();
  const errors = [], cases = [];
  device.addEventListener('uncapturederror', e => errors.push(e.error.message));
  let owner;
  try {
    const sources = [];
    for (const path of ['character-skinning.wgsl','character-support.wgsl']) {
      const response = await fetch(`../shaders/compute/${path}`);
      assert(response.ok,`Shader fetch ${response.status}`); sources.push(await response.text());
    }
    owner = await createCharacterPosePass(device, {skinningSource:sources[0],supportSource:sources[1],maxSlots:2});
    const encode = (input, omit = null) => {
      const raw = device.createCommandEncoder();
      const encoder = omit ? omitPass(raw,omit) : raw;
      const pub = owner.encode(encoder,input);
      device.queue.submit([raw.finish()]); owner.afterSubmit(encoder);
      return pub;
    };
    if (authoredFixtures) {
      // Independent full production-CPU oracle; never upload expected posed data.
      for (let i=0;i<authoredFixtures.length;i++) {
        const c = authoredFixtures[i].cases[0], input = packetsFromProbeCase(c,i+1);
        assert(input.staticPacket.vertexCount===65691,'Not the full astronaut');
        const pub = encode(input), data = await readPublication(device,pub);
        const errors = verifyAuthored(data,pub,c); owner.release(pub);
        await owner.retireStatic(input.staticPacket);
        cases.push({name:c.name,vertices:pub.counts.vertexCount,supportWords:data.support.length,...errors});
      }
    } else {
      const input = fixture(), first = encode(input);
      verify(await readPublication(device,first),first,0); cases.push('65 vertices / two support groups');
      const second = encode(fixture(65,.5,2,input.staticPacket));
      verify(await readPublication(device,second),second,.5);
      verify(await readPublication(device,first),first,0); cases.push('held prior pose survives next encode');
      owner.release(first);
      const stale = encode(fixture(65,1,3,input.staticPacket),'character-skin');
      const rejected = await readPublication(device,stale), base = stale.modelByteOffset/4;
      near(rejected.pose[3],first.poseEpoch,'retained old epoch');
      near(rejected.support[base+22],stale.poseEpoch,'rejection epoch');
      near(rejected.support[base+23],1,'stale rejection');
      assert([...rejected.support.slice(base,base+20)].every(x=>x===0),'rejected model/lamp not zero');
      cases.push('missing skin rejects reused old pose'); owner.release(stale);
      const noFinal = encode(fixture(65,1,4,input.staticPacket),'character-support-finalize');
      const failedFinal = await readPublication(device,noFinal);
      near(failedFinal.support[noFinal.modelByteOffset/4+22],noFinal.poseEpoch,'seed epoch');
      near(failedFinal.support[noFinal.modelByteOffset/4+23],1,'missing finalize remains failed');
      cases.push('missing finalize cannot reuse successful status'); owner.release(noFinal);
      const recovered = encode(fixture(65,1,5,input.staticPacket));
      verify(await readPublication(device,recovered),recovered,1);
      owner.release(recovered); owner.release(second); cases.push('recovery after omitted passes');
      await owner.retireStatic(input.staticPacket);
      const reloaded = encode(fixture(65,0,6,input.staticPacket));
      verify(await readPublication(device,reloaded),reloaded,0); owner.release(reloaded);
      const grown = encode(fixture(129,.25,7));
      verify(await readPublication(device,grown),grown,.25); owner.release(grown);
      cases.push('static eviction/reload and slot growth');
    }
    await owner.dispose();
    assert(owner.resourceState.owned === 0,'owned buffers remain');
    await device.queue.onSubmittedWorkDone();
    assert(errors.length===0,errors.join('\n'));
    const info = adapter.info;
    return {status:'PASS',adapter:{vendor:info?.vendor,architecture:info?.architecture,
      device:info?.device,description:info?.description},cases,errors,resources:owner.resourceState,
      scope:'Browser RHI execution only; no game/M4/native/FPS acceptance'};
  } finally { if (owner) await owner.dispose(); device.destroy(); }
}

if (typeof document !== 'undefined' && document.getElementById('run') &&
    document.getElementById('authored') && document.getElementById('result')) {
  const run = document.getElementById('run'), authored = document.getElementById('authored');
  const result = document.getElementById('result');
  const execute = async full => {
    run.disabled = authored.disabled = true; result.textContent = 'Running actual GPU passes...';
    try {
      let fixtures = null;
      if (full) {
        fixtures = [];
        for (const mode of ['idle','running','jumping']) {
          const response = await fetch(`../.air-agents/evidence/character-pose-browser-20261011/authored-${mode}.json`);
          assert(response.ok,`Generate authored fixtures first (${response.status})`);
          fixtures.push(await response.json());
        }
      }
      result.textContent = JSON.stringify(await runGpuOwnerQa(fixtures),null,2);
    }
    catch(error) { result.textContent = `FAIL\n${error.stack}`; console.error(error); }
    finally { run.disabled = authored.disabled = false; }
  };
  run.addEventListener('click',()=>execute(false));
  authored.addEventListener('click',()=>execute(true));
}
