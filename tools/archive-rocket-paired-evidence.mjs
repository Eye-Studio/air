import {readFileSync, readdirSync, mkdirSync, writeFileSync} from 'node:fs';
import {resolve, relative, join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {gzipSync, gunzipSync} from 'node:zlib';
import {getRocketEvidenceMode} from './helpers/rocket-evidence-modes.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const parentPath = 'docs/evidence/rocket-local-query-20261111/captures.json.gz';
const parentBytes = readFileSync(parentPath);
const parentHash = '1ffe0a08e0e35172d1ff26f43887906e230f7bb145cb4e42e8aa4bf4cf813cfd';
if (hash(parentBytes) !== parentHash) throw Error('Parent evidence identity changed');
const parent = JSON.parse(gunzipSync(parentBytes));
const mode=process.argv[2];
if(process.argv.length>3)throw Error('Unknown Rocket evidence mode');
const configuration=getRocketEvidenceMode(mode);
const archive = {schema: 1, parent: {path: parentPath, sha256: parentHash}, runs: {}, blobs: {},
  promotion: {approved: false, reason:configuration.reason}};
function retain(bytes) {
  const key = hash(bytes);
  if (!Object.hasOwn(parent.blobs, key)) archive.blobs[key] = bytes.toString('base64');
  return key;
}
function walk(root, prefix = '') {
  return readdirSync(join(root, prefix), {withFileTypes: true}).flatMap(entry => {
    const path = prefix ? prefix + '/' + entry.name : entry.name;
    return entry.isDirectory() ? walk(root, path) : [path];
  });
}
for (const [name, folder, revision] of configuration.runs) {
  const root = resolve('.air-agents', folder);
  const provenance = revision===null ? null : JSON.parse(readFileSync(join(root, 'probe/source-provenance.json')));
  const fullRevision = provenance ? execFileSync('git', ['-C', provenance.sourceRoot, 'rev-parse', revision], {encoding: 'utf8'}).trim() : null;
  const run = {revision: fullRevision, files: {}, sources: {}};
  for (const file of walk(root).filter(path => !path.endsWith('.rgba'))) {
    run.files[file] = retain(readFileSync(join(root, file)));
  }
  if (!provenance) {
    const owner=JSON.parse(readFileSync(join(root,'owner.json')));
    if(owner.passed!==false||owner.code!==1)throw Error('Only the retained pre-provenance setup failure may omit sources');
    run.setupFailure=true;
  }
  for (const source of provenance?.files??[]) {
    let bytes = readFileSync(source.path);
    if (hash(bytes) !== source.sha256) {
      const historical = execFileSync('git', ['-C', provenance.sourceRoot, 'show', `${fullRevision}:${source.relativePath}`], {maxBuffer: 16 * 1024 * 1024});
      const lf = historical.toString().replace(/\r\n/g, '\n');
      bytes = [historical, Buffer.from(lf), Buffer.from(lf.replace(/\n/g, '\r\n'))].find(b => hash(b) === source.sha256);
    }
    if (!bytes || hash(bytes) !== source.sha256) throw Error('Historical source mismatch: ' + source.relativePath);
    run.sources[source.relativePath] = retain(bytes);
  }
  archive.runs[name] = run;
}
const out = resolve('docs/evidence',configuration.directory);
mkdirSync(out, {recursive: true});
const packed = gzipSync(Buffer.from(JSON.stringify(archive)), {level: 9});
writeFileSync(join(out, 'captures.json.gz'), packed, {flag:'wx'});
writeFileSync(join(out, 'manifest.json'), JSON.stringify({schema: 1, bytes: packed.length, sha256: hash(packed),
  parent: archive.parent, runs: Object.fromEntries(Object.entries(archive.runs).map(([name, r]) => [name, r.revision])),
  promotion: archive.promotion}, null, 2) + '\n', {flag:'wx'});
console.log(JSON.stringify({path: relative(process.cwd(), out), bytes: packed.length, sha256: hash(packed)}));
