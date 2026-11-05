import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { decodeSpecularCapture } from '../rhi/specular-capture-file.mjs';
import { validateSpecularCapture } from '../rhi/specular-capture-validation.mjs';
import { reliefSingleExit } from './candidates/relief-single-exit.mjs';
const sha = b => createHash('sha256').update(b).digest('hex');
export async function stagePipelineCpuQa(input, output, candidate = 'reference') {
  if (!['reference', 'relief-single-exit'].includes(candidate)) throw Error('Unknown explicit compiler candidate');
  if (![input, output].every(p => p && path.isAbsolute(p)) || path.basename(path.dirname(output)) !== 'tests'
      || !/^pipeline-cpu-qa-[a-z0-9-]+$/.test(path.basename(output))) throw Error('Absolute capture and NEW private tests/pipeline-cpu-qa-* directory required');
  const bytes = await readFile(input), captureSha256 = sha(bytes);
  if (captureSha256 !== '7ec4d9237ab979caaefc308d1678e5da8ae5481d5d718013a375a554cf7c9596') throw Error('Frame217 capture required');
  const capture = decodeSpecularCapture(bytes); validateSpecularCapture(capture);
  const stages = capture.manifest.stages.filter(s => s.id === 'specularSolarLighting');
  if (stages.length !== 1) throw Error('Unique Solar stage required');
  const stage = stages[0], html = await readFile(new URL('../tests/pipeline-cpu-compile.html', import.meta.url));
  const code = candidate === 'reference' ? stage.code : reliefSingleExit(stage.code);
  const fixture = { schema: 1, stageId: stage.id, entryPoint: stage.entryPoint, bindGroups: stage.bindGroups,
    sourceSha256: sha(code), captureSha256, htmlSha256: sha(html),
    ...(candidate === 'reference' ? {} : { candidate, referenceSourceSha256: sha(stage.code) }),
    scope: candidate === 'reference'
      ? 'Exact captured source/layout compile only; no GPU dispatch, shader edit or cache manipulation'
      : 'Explicit candidate source with exact captured layouts; compile only, no output equivalence, dispatch, cache or FPS claim' };
  await mkdir(output);
  for (const [name, data] of [['source.wgsl', code], ['index.html', html], ['fixture.json', JSON.stringify(fixture, null, 2)]])
    await writeFile(path.join(output, name), data, { flag: 'wx' });
  return fixture;
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href)
  console.log(JSON.stringify(await stagePipelineCpuQa(...process.argv.slice(2))));
