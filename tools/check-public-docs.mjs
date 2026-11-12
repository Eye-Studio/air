import { execFileSync } from 'node:child_process';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

export function publicDocsImpact(paths) {
  const changed = paths.filter(path => /^(engine\/|env\/|rhi\/|shaders\/|native\/src\/|platform\/|index\.html$|styles\.css$)/.test(path));
  const documented = paths.includes('website/docs/mechanisms.md');
  return { changed, documented, passed: changed.length === 0 || documented };
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const paths = execFileSync('git', ['diff', '--name-only', '-z', 'HEAD^', 'HEAD'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
  const result = publicDocsImpact(paths);
  console.log(JSON.stringify(result));
  if (!result.passed) {
    console.error('Runtime changes require a public mechanism/settings manual update in the same commit. Run the bounded air_docs batch.');
    process.exitCode = 1;
  }
}
