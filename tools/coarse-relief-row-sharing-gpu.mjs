import assert from 'node:assert/strict';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {resolve, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {loadRayTransport} from '../tests/helpers/ray-transport.mjs';
import {shareCoarseReliefRows} from '../shaders/webgpu/coarse-relief-row-sharing.mjs';
import {runTerrainStorageProbe} from './helpers/terrain-storage-probe-gpu.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';

async function run(dawn, fieldPaths, out) {
  await mkdir(out);
  const h = await loadRayTransport('direct'), s = h.window.EngineWgslModuleSelector;
  const graph = h.manifest.buildDirectTransportWGSL(h.manifest.createRuntimeRaySourceProvider(h.ray), {
    maxSpheres:32, worldGeometry:true, globalRelief:true, primaryWater:false, cloudTransport:false,
  });
  const original = graph.files['direct-lighting.wgsl'];
  const candidate = s.functionRange(shareCoarseReliefRows(original, s), 'globalReliefCoarseHeight').text
    .replace('fn globalReliefCoarseHeight(', 'fn airSharedCoarseHeight(');
  const entry = `
@group(1) @binding(30) var<storage,read> airSamples:array<vec4f>;
@group(1) @binding(31) var<storage,read_write> airResults:array<vec4f>;
@compute @workgroup_size(64)
fn airCoarseMain(@builtin(global_invocation_id) gid:vec3u) {
  if (gid.x >= arrayLength(&airSamples)) { return; }
  let p = airSamples[gid.x];
  airResults[gid.x] = vec4f(globalReliefCoarseHeight(p.x,p.y),
    airSharedCoarseHeight(p.x,p.y), globalReliefCoarseHeight(p.x,p.y+0.137), uCamPos().x);
}`;
  const source = s.selectStageModuleSource(original + '\n' + candidate + entry, 'airCoarseMain');
  const pins = {};
  async function save(name, value) {
    const bytes = typeof value === 'string' ? Buffer.from(value) : ArrayBuffer.isView(value)
      ? Buffer.from(value.buffer, value.byteOffset, value.byteLength) : Buffer.from(JSON.stringify(value,null,2));
    await writeFile(join(out,name),bytes,{flag:'wx'});
    pins[name] = {bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};
  }
  await save('source.wgsl',source);
  const results = [];
  for (const [index,path] of fieldPaths.entries()) {
    const bytes = await readFile(path), field = new Float32Array(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.length));
    assert.ok([3,4].includes(field[0]));
    const width=field[2], height=field[3];
    assert.ok(Number.isInteger(width)&&width>=2&&Number.isInteger(height)&&height>=2);
    const points=[];
    for(let lat=-90;lat<=90;lat++)for(let lon=-180;lon<=180;lon++)points.push(lat,lon,0,0);
    const polar=90-90/height;
    for(const lat of [-90,-polar-0.00002,-polar,-polar+0.00002,0,polar-0.00002,polar,polar+0.00002,90])
      for(const lon of [-900,-540,-180.00002,-180,-179.99998,0,179.99998,180,180.00002,540,900])points.push(lat,lon,0,0);
    const input = new Float32Array(points), uniforms = new Float32Array(128);
    await save(`field-${index}.bin`,field); await save(`input-${index}.bin`,input);
    const result=await runTerrainStorageProbe(dawn,{source,entryPoint:'airCoarseMain',uniforms,field,input,
      outputBytes:input.byteLength,workgroups:Math.ceil(input.length/4/64)});
    await save(`output-${index}.bin`,result.bytes);
    let changed=0,nonzero=0;
    for(let offset=0;offset<result.bytes.length;offset+=16){
      assert.equal(result.bytes.readUInt32LE(offset),result.bytes.readUInt32LE(offset+4),`field${index}/sample${offset/16}`);
      assert.ok(Number.isFinite(result.bytes.readFloatLE(offset)));
      assert.equal(result.bytes.readFloatLE(offset+12),0);
      if(result.bytes.readUInt32LE(offset)!==result.bytes.readUInt32LE(offset+8))changed++;
      if(result.bytes.readFloatLE(offset)!==0)nonzero++;
    }
    assert.ok(changed>0&&nonzero>0);
    results.push({version:field[0],width,height,count:input.length/4,changedControl:changed,nonzero,
      adapter:result.adapter,errors:result.errors,diagnostics:result.diagnostics});
  }
  assert.deepEqual(results.map(r=>r.version).sort(),[3,4]);
  await save('report.json',{passed:true,results,pins,scope:'Coarse sampler equality only; no root/full-frame/compile-speed acceptance'});
  console.log(JSON.stringify({passed:true,results}));
}
const [dawn,v3,v4,destination,child]=process.argv.slice(2);
assert.ok(dawn&&v3&&v4&&destination);
if(child==='child')await run(resolve(dawn),[resolve(v3),resolve(v4)],resolve(destination));
else {
  const out=resolve(destination),logs={stdout:[],stderr:[]};await mkdir(out);
  const owner=await runOwnedProcess(process.execPath,[fileURLToPath(import.meta.url),resolve(dawn),resolve(v3),resolve(v4),join(out,'probe'),'child'],
    {deadlineMs:90000,onOutput(name,bytes){logs[name].push(bytes);}});
  for(const [name,parts]of Object.entries(logs))await writeFile(join(out,name+'.log'),Buffer.concat(parts));
  await writeFile(join(out,'owner.json'),JSON.stringify(owner,null,2));
  console.log(JSON.stringify(owner));if(!owner.passed)process.exitCode=1;
}
