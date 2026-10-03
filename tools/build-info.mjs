import { execFileSync } from 'node:child_process';

export function createBuildInfo({ revision, dirty, builtAt, app, character, css }) {
  if (!/^[0-9a-f]{40}$/i.test(revision)) throw new Error('Build revision must be a full Git SHA');
  if (typeof dirty !== 'boolean' || !Number.isFinite(Date.parse(builtAt))) {
    throw new Error('Invalid build provenance');
  }
  for (const [kind, file] of Object.entries({ app, character, styles: css })) {
    const extension = kind === 'styles' ? 'css' : 'js';
    if (!new RegExp(`^${kind}\\.[0-9a-f]{10}\\.${extension}$`).test(file)) {
      throw new Error(`Invalid ${kind} bundle name`);
    }
  }
  return { schemaVersion: 1, revision, dirty, builtAt, bundles: { app, character, css } };
}

export function readBuildRevision(root, environment = process.env) {
  if (environment.AIR_BUILD_REVISION) {
    // Docker receives provenance explicitly; its context excludes .git.
    return { revision: environment.AIR_BUILD_REVISION, dirty: false };
  }
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  return { revision: git('rev-parse', 'HEAD'), dirty: git('status', '--porcelain').length > 0 };
}
