// Shared compile-only host for explicitly selected, unadmitted source variants.
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { readCaptureMetadata, compileStage, dawnCreateOptions } from './dawn-capture-compile.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';

export async function compileCurrentSolar({capture, modulePath, mode, transform, policy, log = console.log}) {
  if (!['original','candidate'].includes(mode) || typeof transform !== 'function'
      || !policy || policy.qaOnly !== true) throw Error('Explicit QA source policy and original/candidate mode required');
  const selected = await readCaptureMetadata(capture, 'specularSolarLighting');
  if (selected.selectedCodeSHA256 !== '7955dc48bc46f6749a9206776d4fd4f62a5cb36f00cbd118fd9d7d4ec3c7e7cd') throw Error('Current source required');
  const stage = structuredClone(selected.stage);
  if (mode === 'candidate') stage.code = await transform(stage.code);
  if (typeof stage.code !== 'string' || !stage.code.length) throw Error('Shader source required');
  log(JSON.stringify({event:'provenance',mode,backend:'d3d12',baseCodeSHA256:selected.selectedCodeSHA256,
    selectedCodeSHA256:createHash('sha256').update(stage.code).digest('hex'),metadataSHA256:selected.metadataSHA256,
    compileOnly:true,image:false,fps:null,candidateAdmission:policy}));
  const api = await import(pathToFileURL(resolve(modulePath)).href); Object.assign(globalThis,api.globals);
  const result = await withDawnRuntime(api.create(dawnCreateOptions('d3d12')), gpu=>compileStage(gpu,stage));
  log(JSON.stringify(result)); return result;
}
