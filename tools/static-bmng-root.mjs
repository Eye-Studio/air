import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';
import { BMNG_PYRAMID } from '../engine/world/bmng-pyramid-source.mjs';
import { includeBmngPyramidReleaseAsset } from './bmng-pyramid-pack.mjs';

export function staticBmngMember(url) {
  const path = url.split('?')[0];
  if (!path.startsWith(BMNG_PYRAMID.root + '/')
      || !/^[a-z0-9./-]+$/.test(path) || !/\.(?:json|jpg)$/.test(path)
      || !includeBmngPyramidReleaseAsset(path.slice(1))) return null;
  return path.slice(BMNG_PYRAMID.root.length + 1);
}

export function createStaticBmngRoot(assetRoot) {
  if (!isAbsolute(assetRoot)) throw Error('AIR_WEB_BMNG_DATA_ROOT must be absolute');
  const pack = realpathSync(join(assetRoot, BMNG_PYRAMID.root.slice(1)));
  function resolveMember(file) {
    try {
      const target = realpathSync(join(pack, file));
      const rel = relative(pack, target);
      if (!rel || rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) return null;
      return statSync(target).isFile() ? target : null;
    } catch { return null; }
  }
  const manifest = resolveMember('manifest.json');
  if (!manifest || statSync(manifest).size !== BMNG_PYRAMID.bytes
      || createHash('sha256').update(readFileSync(manifest)).digest('hex') !== BMNG_PYRAMID.sha256) {
    throw Error('External BMNG root does not match the pinned manifest');
  }
  return url => {
    const member = staticBmngMember(url);
    return member === null ? undefined : resolveMember(member);
  };
}
