import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { readCaptureMetadata, compileStage, dawnCreateOptions } from './dawn-capture-compile.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';
import { buildFixedReliefStage, RELIEF_FIXED_POLICY } from './relief-fixed-storage.mjs';

const [capture,modulePath,mode] = process.argv.slice(2);
if (process.argv.length !== 5 || !['original','layout','fixed'].includes(mode)) throw Error('Usage: CURRENT_CAPTURE WEBGPU_INDEX_JS original|layout|fixed');
const selected = await readCaptureMetadata(capture,'specularSolarLighting');
const stage = buildFixedReliefStage(selected.stage,mode);
console.log(JSON.stringify({event:'provenance',mode,backend:'d3d12',baseCodeSHA256:selected.selectedCodeSHA256,
  selectedCodeSHA256:createHash('sha256').update(stage.code).digest('hex'),metadataSHA256:selected.metadataSHA256,
  layoutSHA256:createHash('sha256').update(JSON.stringify(stage.bindGroups)).digest('hex'),
  compileOnly:true,image:false,fps:null,candidateAdmission:RELIEF_FIXED_POLICY}));
const api = await import(pathToFileURL(resolve(modulePath)).href); Object.assign(globalThis,api.globals);
const result = await withDawnRuntime(api.create(dawnCreateOptions('d3d12')),gpu=>compileStage(gpu,stage));
console.log(JSON.stringify(result));
if (!result.ok) process.exitCode=1;
