import { readFile, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { capturedScene } from './body-query-dawn-qa.mjs';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { parseExactSolarInputRays, solarRecordLayout } from './exact-solar-input-rays.mjs';

export async function loadSkyQueryFixture(publishedPath, originalPath, rayPath, { sceneIds } = {}) {
  const sha = b => createHash('sha256').update(b).digest('hex');
  const originalPin = '7ec4d9237ab979caaefc308d1678e5da8ae5481d5d718013a375a554cf7c9596';
  const publishedPin = '3f8f7dcbf1c303aa2b64180b73f254762620a76d5a0e668b8f826e621e7b7c5e';
  const published = await capturedScene(publishedPath, publishedPin, sceneIds);
  const original = await capturedScene(originalPath, originalPin, sceneIds);
  for (const [id, bytes] of published.buffers) {
    if (!bytes.equals(original.buffers.get(id))) throw Error('Scene buffer mismatch');
  }
  const info = await stat(rayPath);
  if (!info.isFile() || info.size < 16 || info.size > 65 * 1024 * 1024) throw Error('Bounded Solar input required');
  const loaded = await loadRayTransport('specular'), selector = loaded.window.EngineWgslModuleSelector;
  const prepare = original.metadata.manifest.stages[0], expand = original.metadata.manifest.stages[1];
  const layout = solarRecordLayout(loaded.builder, expand.code);
  const parsed = parseExactSolarInputRays(await readFile(rayPath), { captureSha256: originalPin,
    stageSha256: sha(prepare.code), expandStageSha256: sha(expand.code), tileIndex: 5,
    tile: original.metadata.transport.plan.tiles[5], layout });
  return { published, original, selector, layout, parsed };
}
