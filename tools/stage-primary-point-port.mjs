import { lstat, mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const defaultDist = fileURLToPath(new URL('../dist/', import.meta.url));
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

async function inspect(path, { missing = false, directory = false } = {}) {
  const absolute = resolve(path);
  const root = parse(absolute).root;
  const parts = relative(root, absolute).split(sep).filter(Boolean);
  let current = root;
  for (const [index, part] of parts.entries()) {
    current = join(current, part);
    let stat;
    try { stat = await lstat(current); } catch (error) {
      if (missing && error.code === 'ENOENT') return false;
      throw error;
    }
    if (stat.isSymbolicLink()) throw new Error(`Symlink path refused: ${current}`);
    if (index < parts.length - 1 || directory) {
      if (!stat.isDirectory()) throw new Error(`Expected directory: ${current}`);
    } else if (!stat.isFile()) throw new Error(`Expected regular file: ${current}`);
  }
  return true;
}

function contains(parent, child) {
  const path = relative(parent, child);
  return path === '' || (!path.startsWith(`..${sep}`) && path !== '..' && !isAbsolute(path));
}

// targetRoot is the existing served dist itself, never its repository parent.
export async function stagePrimaryPointPort({ targetRoot, candidateDist = defaultDist, slot = 'primary-point-port' } = {}) {
  if (typeof slot !== 'string' || !/^[a-z][a-z0-9-]{0,63}$/.test(slot)) throw new Error('Invalid immutable QA slot');
  const htmlPath = 'tests/' + slot + '/index.html';
  if (!targetRoot || !isAbsolute(targetRoot)) throw new Error('--target-root must be an absolute existing served dist directory');
  const target = resolve(targetRoot);
  const donor = resolve(candidateDist);
  if (contains(donor, target) || contains(target, donor)) throw new Error('Candidate and target directories must not overlap');
  await inspect(target, { directory: true });
  await inspect(donor, { directory: true });
  const sourceHtml = join(donor, 'ground', 'index.html');
  const sourceInfo = join(donor, 'build-info.json');
  await inspect(sourceHtml);
  await inspect(sourceInfo);
  const html = await readFile(sourceHtml);
  const markup = html.toString('utf8');
  const bases = [...markup.matchAll(/<base\b[^>]*>/gi)];
  if (bases.length !== 1 || !/\bhref\s*=\s*(["'])\/\1/i.test(bases[0][0])) {
    throw new Error('Candidate HTML must contain exactly one base href="/"');
  }
  const references = [...markup.matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)\s*=\s*(["'])(.*?)\1[^>]*>/gi)].map((match) => match[2]);
  const names = [];
  for (const [prefix, extension] of [['app', 'js'], ['character', 'js'], ['styles', 'css']]) {
    const related = references.filter((ref) => new RegExp(`(?:^|[/\\\\])${prefix}[.]`, 'i').test(ref));
    const valid = new RegExp(`^${prefix}\\.[a-f0-9]{8,64}\\.${extension}$`);
    if (related.length !== 1 || !valid.test(related[0])) throw new Error(`Expected one flat hashed ${prefix} reference; paths/URLs are refused`);
    names.push(related[0]);
  }
  const infoBytes = await readFile(sourceInfo);
  const buildInfo = JSON.parse(infoBytes.toString('utf8'));
  if (typeof buildInfo.revision !== 'string' || !buildInfo.revision || typeof buildInfo.dirty !== 'boolean') {
    throw new Error('Donor build-info requires revision and boolean dirty marker');
  }
  const entries = [];
  for (const name of names) {
    const source = join(donor, name);
    await inspect(source);
    entries.push({ path: name, bytes: await readFile(source) });
  }
  entries.push({ path: htmlPath, bytes: html });
  // Preflight every collision and path before creating even a directory.
  for (const entry of entries) {
    const destination = join(target, entry.path);
    entry.existing = await inspect(destination, { missing: true });
    if (entry.existing && !(await readFile(destination)).equals(entry.bytes)) {
      throw new Error(`Differing file collision refused: ${destination}`);
    }
  }
  for (const entry of entries) {
    if (entry.existing) continue;
    const destination = join(target, entry.path);
    await mkdir(dirname(destination), { recursive: true });
    // Exclusive creation also refuses a destination introduced after preflight.
    await writeFile(destination, entry.bytes, { flag: 'wx' });
  }
  return {
    targetRoot: target,
    candidateDist: donor,
    urlPath: '/tests/' + slot + '/',
    files: entries.map(({ path, bytes, existing }) => ({ path, bytes: bytes.length, sha256: sha256(bytes), status: existing ? 'preserved' : 'staged' })),
    donor: { buildInfo, buildInfoSha256: sha256(infoBytes), revision: buildInfo.revision, dirty: buildInfo.dirty },
    limitation: 'Code-only staging: assets/geodata are NOT copied or verified; the page uses shared target-root assets via base href="/". Not standalone build, GPU, visual, or performance acceptance.',
  };
}

export function parseArgs(args) {
  const options = {};
  const flags = new Map([['--target-root', 'targetRoot'], ['--candidate-dist', 'candidateDist'], ['--slot', 'slot']]);
  for (let i = 0; i < args.length; i += 2) {
    const key = flags.get(args[i]);
    if (!key || options[key] !== undefined || !args[i + 1] || args[i + 1].startsWith('--')) {
      throw new Error('Usage: node tools/stage-primary-point-port.mjs --target-root <absolute served dist> [--candidate-dist <candidate dist>]');
    }
    options[key] = args[i + 1];
  }
  return options;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    console.log(JSON.stringify(await stagePrimaryPointPort(parseArgs(process.argv.slice(2))), null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
