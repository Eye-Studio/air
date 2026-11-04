import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { specularCaptureBlob } from '../rhi/specular-capture-file.mjs';
import { analyzeSpecularOutputDifferences } from '../tools/analyze-specular-output-differences.mjs';

const context = { window: {} };
vm.runInNewContext(readFileSync(new URL('../rhi/glass-transport-plan.js', import.meta.url), 'utf8'), context);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
async function fixture() {
  const plan = context.window.EngineGlassTransportPlan.createPlan({ viewWidth: 2, viewHeight: 1, recordStride: 32, tileWidth: 2, tileHeight: 1 });
  const buffer = (id, bytes) => ({ id, descriptor: { kind: 'buffer', offset: 0, size: bytes.length }, parts: [{ bytes }] });
  const texture = id => ({ id, descriptor: { kind: 'texture', width: 2, height: 1, layers: 1, mipLevelCount: 1, format: 'rgba16float' },
    parts: [{ mip: 0, layer: 0, width: 2, height: 1, bytes: new Uint8Array(16) }] });
  const hit1 = texture('group1:1'), hit2 = texture('group1:2'), output = texture('group1:9');
  const h1 = new DataView(hit1.parts[0].bytes.buffer), h2 = new DataView(hit2.parts[0].bytes.buffer);
  h1.setUint16(6, 0x3800, true); h1.setUint16(14, 0x3800, true);
  h2.setUint16(4, 0x3c00, true); h2.setUint16(6, 0xbc00, true); h2.setUint16(14, 0x4700, true);
  const inputs = [buffer('group0:0', new Uint8Array(16)), hit1, hit2,
    buffer('group2:0', new Uint8Array(plan.scratchBytes)), buffer('group2:1', new Uint8Array(context.window.EngineGlassTransportPlan.packParameters(plan)))];
  const entry = (binding, kind, value) => ({ binding, visibility: 4, [kind]: value });
  const stages = [false, true].map((readonly,i) => ({ id: `stage${i}`, code: '@compute fn main() {}', entryPoint: 'main', readonly, workgroupsZ: 1,
    bindGroups: [{ entries: [entry(0,'buffer',{ type:'uniform' }),entry(2,'sampler',{})] },
      { entries: [entry(1,'storageTexture',{format:'rgba16float',access:'read-only'}),entry(2,'storageTexture',{format:'rgba16float',access:'read-only'}),entry(9,'storageTexture',{format:'rgba16float'})] },
      { entries: [entry(0,'buffer',{type:readonly?'read-only-storage':'storage'}),entry(1,'buffer',{type:'uniform',hasDynamicOffset:true,minBindingSize:16})] }] }));
  const capture = { schemaVersion:1,kind:'single-frame-specular-capture',targetGeneration:1,validationErrors:[],
    frame:{serial:1,viewSlot:0,viewWidth:2,viewHeight:1,viewOffsetX:0,targetWidth:2,targetHeight:1},inputs,output:[output],
    sampler:{id:'group0:2',descriptor:{}},views:[hit1,hit2,output].map(r=>({id:r.id,descriptor:{}})),
    transport:{plan,passGrouping:'grouped',schedule:stages.map(s=>({id:s.id,readonly:s.readonly,depth:1}))},manifest:{schemaVersion:1,recordStride:32,stages} };
  const actual = new Uint8Array(16); new DataView(actual.buffer).setUint16(0,1,true); new DataView(actual.buffer).setUint16(12,0x4000,true);
  const report = { expectedOutputSha256:sha(output.parts[0].bytes),actualOutputSha256:sha(actual),
    differences:{truncated:false,mismatchedHalfWords:2,mismatches:[{x:0,y:0,channel:0,expectedWord:0,actualWord:1,ulpDistance:1},
      {x:1,y:0,channel:2,expectedWord:0,actualWord:0x4000,ulpDistance:16384}]} };
  return { bytes:Buffer.from(await specularCaptureBlob(capture).arrayBuffer()),report };
}

test('independent reconstruction verifies all bytes without mutating Buffer-backed capture', async () => {
  const {bytes,report} = await fixture(), before=sha(bytes);
  const result = analyzeSpecularOutputDifferences(bytes,report);
  assert.equal(sha(bytes),before); assert.equal(result.captureSha256,before);
  assert.equal(result.expectedOutputSha256,report.expectedOutputSha256);
  assert.equal(result.actualOutputSha256,report.actualOutputSha256);
  assert.notEqual(result.expectedOutputSha256,result.actualOutputSha256);
  assert.equal(result.primaryGroups.length,2); assert.equal(result.mismatchedPixels,2);
  assert.equal(result.primaryGroups.find(x=>x.sphereId===7).largeUlpPixels,1);
});

test('missing, duplicate, truncated, misindexed or forged sparse differences reject', async () => {
  const {bytes,report} = await fixture();
  for (const mutate of [r=>r.differences.truncated=true,r=>r.actualOutputSha256='0'.repeat(64),
    r=>r.differences.mismatches.pop(),r=>r.differences.mismatches[1]={...r.differences.mismatches[0]},
    r=>r.differences.mismatches[0].expectedWord=2,r=>r.differences.mismatches[0].x=2,
    r=>r.differences.mismatches[0].ulpDistance=20]) {
    const invalid=structuredClone(report); mutate(invalid);
    assert.throws(()=>analyzeSpecularOutputDifferences(bytes,invalid));
  }
});
