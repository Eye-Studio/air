import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createAssetRootFetch,
  resolveAssetRootPath,
} from '../../native/tools/earth-terrain-assets.mjs';

/** Exact browser/loader URL prefix for global terrain assets. */
export const FINE_RELIEF_URL_PREFIX = '/assets/world/terrain/global/';

/** Optional test-only absolute root that already contains `assets/...` (read-only). */
export const FINE_RELIEF_ASSET_ROOT_ENV = 'AIR_FINE_RELIEF_ASSET_ROOT';

const PACK_REL = 'assets/world/terrain/global/tiles-60s/manifest.json';
const OVERVIEW_REL = 'assets/world/terrain/global/relief-10min.airdem';
const OVERVIEW_URL = `${FINE_RELIEF_URL_PREFIX}relief-10min.airdem`;
const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));

function requirePrefix(url) {
  const raw = String(url ?? '');
  if (!raw.startsWith(FINE_RELIEF_URL_PREFIX)) {
    throw new Error(`Fine relief test asset URL must use ${FINE_RELIEF_URL_PREFIX} (got ${raw})`);
  }
  return raw;
}

function assertInsideRoot(root, candidate) {
  const rel = relative(root, candidate);
  if (!rel || rel.startsWith(`..${sep}`) || rel === '..' || isAbsolute(rel)) {
    throw new Error(`Fine relief explicit asset path escapes asset root (${candidate})`);
  }
  return candidate;
}

function repoPathForUrl(url) {
  return join(REPO_ROOT, requirePrefix(url).replace(/^\/+/, ''));
}

/**
 * Resolve real fine-relief IO for Node tests.
 * Default: repo checkout; absent pack stays skippable.
 * Explicit AIR_FINE_RELIEF_ASSET_ROOT: createAssetRootFetch only; bad root or
 * missing pack fails immediately (never skip). Linked packs that escape the
 * root fail on fetch via the same containment as createAssetRootFetch.
 */
export function resolveFineReliefTestAssets(env = process.env) {
  const raw = env?.[FINE_RELIEF_ASSET_ROOT_ENV];
  const explicit = typeof raw === 'string' && raw.trim() !== '' ? resolve(raw.trim()) : null;

  if (explicit) {
    const fetchPort = createAssetRootFetch(explicit);
    const packPath = join(explicit, PACK_REL);
    const overviewPath = join(explicit, OVERVIEW_REL);
    if (!existsSync(packPath)) {
      throw new Error(`Fine relief explicit asset root missing 60s pack: ${packPath}`);
    }
    if (!existsSync(overviewPath)) {
      throw new Error(`Fine relief explicit asset root missing overview: ${overviewPath}`);
    }
    const rootReal = realpathSync(explicit);
    return Object.freeze({
      explicit: true,
      available: true,
      root: explicit,
      fetch: async (url, init) => fetchPort(requirePrefix(url), init),
      readOverview() {
        // Same containment as createAssetRootFetch (realpath must stay in root).
        const resolved = resolveAssetRootPath(explicit, OVERVIEW_URL);
        const path = assertInsideRoot(rootReal, realpathSync(resolved));
        return readFileSync(path);
      },
    });
  }

  const available = existsSync(join(REPO_ROOT, PACK_REL));
  return Object.freeze({
    explicit: false,
    available,
    root: REPO_ROOT,
    fetch: async (url) => new Response(readFileSync(repoPathForUrl(url))),
    readOverview() {
      return readFileSync(join(REPO_ROOT, OVERVIEW_REL));
    },
  });
}
