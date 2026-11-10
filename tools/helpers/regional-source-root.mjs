import { realpath } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';

// The fixture stays shared; shader generation and host contracts come from the
// checkout being qualified, not implicitly from the research tool's checkout.
export async function loadRegionalSourceHost(override = process.env.AIR_REGIONAL_SOURCE_ROOT,
  expectedRevision = process.env.AIR_REGIONAL_EXPECTED_REVISION) {
  const root = await realpath(override ? resolve(override) : fileURLToPath(new URL('../../', import.meta.url)));
  const git = args => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', windowsHide: true }).trim();
  const revision = git(['rev-parse', 'HEAD']);
  const trackedDirty = git(['status', '--porcelain', '--untracked-files=no']) !== '';
  if (override && trackedDirty) throw Error('Explicit regional source checkout must be tracked-clean');
  if (override) {
    if (!/^[a-f0-9]{40}$/.test(expectedRevision || '') || revision !== expectedRevision)
      throw Error('Explicit regional source revision must match the expected full commit');
    const paths = ['shaders/webgpu', 'tests/helpers', 'rhi', 'engine'];
    const extra = [git(['ls-files', '--others', '--exclude-standard', '--', ...paths]),
      git(['ls-files', '--others', '--ignored', '--exclude-standard', '--', ...paths])].filter(Boolean);
    if (extra.length) throw Error('Untracked or ignored regional source inputs: ' + extra.join('\n'));
  }
  const { loadRayTransport } = await import(pathToFileURL(join(root, 'tests/helpers/ray-transport.mjs')).href);
  return { root, loadRayTransport, provenance: { revision, trackedDirty, explicit: Boolean(override) } };
}
