import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync} from 'node:fs';
import {isAbsolute, relative, resolve, sep} from 'node:path';
import {fileURLToPath} from 'node:url';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const inside = (root, path) => {
  const rel = relative(root, path);
  return rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep));
};
const safePath = path => typeof path === 'string' && !isAbsolute(path)
  && !/[\\\x00-\x1f:\x7f]/.test(path)
  && path.split('/').every(p => p && p !== '.' && p !== '..')
  && !/(^|\/)(\.git|\.air-agents|node_modules|target)(\/|$)/i.test(path);

// Creates only Git objects, a private index and an exported candidate. Never
// updates a ref, commits, pushes, or stages into the caller's index.
export function preparePinnedCandidate({root, manifest, output}) {
  root = realpathSync(root);
  output = resolve(output);
  if (manifest.schema !== 1 || !Array.isArray(manifest.files) || !manifest.files.length
    || !/^[0-9a-f]{40}$/.test(manifest.base)) throw new Error('Pinned base/files required');
  if (!inside(resolve(root, '.air-agents'), output) || output === resolve(root, '.air-agents')) {
    throw new Error('Candidate must be a fresh child of .air-agents');
  }
  if (existsSync(output)) throw new Error('Candidate output already exists');
  const git = (args, options = {}) => execFileSync('git', ['-C', root, ...args], {
    encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
    env: {...process.env, GIT_INDEX_FILE: undefined}, ...options,
  });
  const head = git(['rev-parse', 'HEAD']).trim();
  const index = git(['rev-parse', '--path-format=absolute', '--git-path', 'index']).trim();
  const indexHash = () => existsSync(index) ? digest(readFileSync(index)) : null;
  const originalIndex = indexHash();
  if (git(['rev-parse', `${manifest.base}^{commit}`]).trim() !== manifest.base) {
    throw new Error('Base must name an existing commit');
  }
  const seen = new Set();
  const readPinned = file => {
    if (!safePath(file.path) || seen.has(file.path.toLowerCase())
      || typeof file.source !== 'string' || !/^[0-9a-f]{64}$/.test(file.sha256)
      || !Number.isSafeInteger(file.bytes) || file.bytes < 0) throw new Error('Invalid pinned file');
    const source = realpathSync(file.source), path = resolve(source, file.path);
    if (!inside(source, path) || !inside(source, realpathSync(path)) || !lstatSync(path).isFile()) {
      throw new Error(`Not an ordinary contained file: ${file.path}`);
    }
    const bytes = readFileSync(path);
    if (bytes.length !== file.bytes || digest(bytes) !== file.sha256) {
      throw new Error(`Pinned source changed: ${file.path}`);
    }
    return bytes;
  };
  // Validate the entire inventory before writing any candidate state.
  for (const file of manifest.files) { readPinned(file); seen.add(file.path.toLowerCase()); }
  const deletions = manifest.deletions ?? [];
  if (!Array.isArray(deletions)) throw new Error('Invalid pinned deletions');
  const baseModes = new Map(git(['ls-tree', '-r', '-z', manifest.base]).split('\0')
    .map(entry => entry.match(/^(100(?:644|755)) blob [0-9a-f]{40}\t([\s\S]+)$/))
    .filter(Boolean).map(match => [match[2], match[1]]));
  const baseFiles = new Set(baseModes.keys());
  const assertAbsent = path => {
    try { lstatSync(resolve(root, path)); }
    catch (error) { if (error.code === 'ENOENT') return; throw error; }
    throw new Error(`Deletion source still exists: ${path}`);
  };
  for (const path of deletions) {
    if (!safePath(path) || seen.has(path.toLowerCase())) throw new Error('Invalid pinned deletion path');
    if (!baseFiles.has(path)) throw new Error(`Deletion is not an exact base file: ${path}`);
    assertAbsent(path);
    seen.add(path.toLowerCase());
  }
  seen.clear();
  mkdirSync(resolve(root, '.air-agents'), {recursive: true});
  if (!inside(realpathSync(root), realpathSync(resolve(root, '.air-agents')))) {
    throw new Error('Physical candidate boundary escapes repository');
  }
  // mkdir of a direct child prevents an unchecked intermediate junction.
  if (relative(resolve(root, '.air-agents'), output).includes(sep)) throw new Error('Use a direct child output');
  mkdirSync(output);
  const env = {...process.env, GIT_INDEX_FILE: resolve(output, 'candidate.index')};
  git(['read-tree', manifest.base], {env});
  // Mode zero removes only this private index entry; never delete source files.
  const entries = deletions.map(path => `0 ${'0'.repeat(40)}\t${path}\n`);
  for (const path of deletions) assertAbsent(path);
  for (const file of manifest.files) {
    const bytes = readPinned(file);
    const object = git(['hash-object', '-w', '--no-filters', '--stdin'], {input: bytes}).trim();
    entries.push(`${baseModes.get(file.path) ?? '100644'} ${object}\t${file.path}\n`);
  }
  git(['update-index', '--index-info'], {env, input: entries.join('')});
  const tree = git(['write-tree'], {env}).trim();
  const source = resolve(output, 'source'); mkdirSync(source);
  git(['-c', 'core.autocrlf=false', 'checkout-index', '--all', `--prefix=${source.replaceAll('\\', '/')}/`], {env});
  const treeFiles = git(['ls-tree', '-r', '-z', tree]).split('\0').filter(Boolean).map(entry => {
    const match = entry.match(/^(100644|100755) blob ([0-9a-f]{40})\t([\s\S]+)$/);
    if (!match) throw new Error('Candidate contains a non-ordinary Git entry');
    return {object: match[2], path: match[3]};
  });
  const exportedObjects = git(['hash-object', '--no-filters', '--stdin-paths'], {
    input: treeFiles.map(file => JSON.stringify(resolve(source, file.path).replaceAll('\\', '/'))).join('\n') + '\n',
  }).trim().split(/\r?\n/);
  if (exportedObjects.length !== treeFiles.length
    || treeFiles.some((file, i) => file.object !== exportedObjects[i])) {
    throw new Error('Export differs from complete candidate Git tree');
  }
  for (const file of manifest.files) {
    readPinned(file);
    if (digest(readFileSync(resolve(source, file.path))) !== file.sha256) {
      throw new Error(`Export differs from pinned bytes: ${file.path}`);
    }
  }
  for (const path of deletions) {
    assertAbsent(path);
    if (existsSync(resolve(source, path))) throw new Error(`Deleted file retained in export: ${path}`);
  }
  if (git(['rev-parse', 'HEAD']).trim() !== head || indexHash() !== originalIndex) {
    throw new Error('Primary HEAD/index changed during preparation');
  }
  const result = {schema: 1, base: manifest.base, tree, source, primaryHead: head,
    primaryIndexSha256: originalIndex, files: manifest.files, deletions: [...deletions],
    verifiedTreeFiles: treeFiles.length,
    changed: git(['diff-tree', '--no-commit-id', '--name-only', '-r', '-z', manifest.base, tree]).split('\0').filter(Boolean),
    acceptance: 'unverified', bytePolicy: 'Raw pinned bytes; no EOL filters',
    scope: 'Explicit overlay on base; no refs, commit, push or runtime acceptance'};
  writeFileSync(resolve(output, 'candidate.json'), JSON.stringify(result, null, 2) + '\n');
  return result;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 4) throw new Error('Usage: node tools/prepare-pinned-candidate.mjs <manifest> <fresh-output>');
    const result = preparePinnedCandidate({root: process.cwd(), manifest: JSON.parse(readFileSync(process.argv[2], 'utf8')), output: process.argv[3]});
    console.log(JSON.stringify({base: result.base, tree: result.tree, source: result.source, changed: result.changed.length, acceptance: result.acceptance}));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
