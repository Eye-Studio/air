import {mkdir, writeFile} from 'node:fs/promises';
import {isAbsolute, join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {loadRayTransport} from '../tests/helpers/ray-transport.mjs';
import {batchDirectLocalEmitters} from '../shaders/webgpu/direct-local-emitter-batch.mjs';

const [output, validator, mode='all'] = process.argv.slice(2);
if(!['all','pairs'].includes(mode))throw Error('Expected all or pairs export mode');
const transform=mode==='pairs'
  ?(await import('../shaders/webgpu/direct-local-emitter-pairs.mjs')).pairDirectLocalEmitters
  :batchDirectLocalEmitters;
if (!output || !validator || !isAbsolute(output) || !isAbsolute(validator))
  throw Error('Expected absolute NEW output directory and Naga validator');
await mkdir(output);
const h = await loadRayTransport('direct');
const records = [];
for (const [profile, worldGeometry, lineLighting] of [
  ['lab', false, true], ['world-lines', true, true], ['world-single', true, false],
]) {
  const base = h.manifest.buildDirectTransportWGSL(h.ray, {maxSpheres:32,
    worldGeometry, globalRelief:worldGeometry, lineLighting, primaryWater:false,
    orbitalGeometry:false, cloudTransport:false});
  const legacy = h.window.EngineDirectShadowQueryBuilder.createShadowQueryDirectTransport(base,
    {queryDispatch:'lanes'});
  const graph = transform(legacy, {functionRange:h.builder.functionRange,
    selectStageModuleSource:h.window.EngineWgslModuleSelector.selectStageModuleSource});
  await mkdir(join(output, profile));
  for (const [name, source] of Object.entries(graph.files)) {
    const file = join(profile, name);
    await writeFile(join(output, file), source, {flag:'wx'});
    const result = spawnSync(validator, [], {input:source, encoding:'utf8', windowsHide:true,
      timeout:30000, maxBuffer:1024*1024});
    if (result.error || result.status !== 0
        || !result.stdout.includes('PASS Naga; no GPU pipeline or dispatch executed'))
      throw result.error ?? Error(`${file}: ${result.stderr || result.stdout}`);
    records.push({file, sha256:createHash('sha256').update(source).digest('hex'),
      exitCode:result.status, stdout:result.stdout});
  }
  await writeFile(join(output, profile, 'manifest.json'), JSON.stringify(graph.manifest,null,2), {flag:'wx'});
}
await writeFile(join(output, 'validation.json'), JSON.stringify({mode,records,
  runtimeActivated:false, gpuExecuted:false, performanceAccepted:false},null,2), {flag:'wx'});
console.log(JSON.stringify({validated:records.length, gpuExecuted:false, runtimeActivated:false}));
