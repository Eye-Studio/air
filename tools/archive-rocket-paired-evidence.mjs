import {readFileSync, readdirSync, mkdirSync, writeFileSync} from 'node:fs';
import {resolve, relative, join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {gzipSync, gunzipSync} from 'node:zlib';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const parentPath = 'docs/evidence/rocket-local-query-20261111/captures.json.gz';
const parentBytes = readFileSync(parentPath);
const parentHash = '1ffe0a08e0e35172d1ff26f43887906e230f7bb145cb4e42e8aa4bf4cf813cfd';
if (hash(parentBytes) !== parentHash) throw Error('Parent evidence identity changed');
const parent = JSON.parse(gunzipSync(parentBytes));
const mode=process.argv[2];
if(process.argv.length>3||![undefined,'--view-sweep','--terrain-counters','--primary-parent','--primary-root-audit','--root-continuation','--root-residual','--root-context','--root-retry','--primary-tail','--primary-tail-single'].includes(mode))throw Error('Unknown Rocket evidence mode');
const viewSweep=mode==='--view-sweep',counters=mode==='--terrain-counters',primary=mode==='--primary-parent',rootAudit=mode==='--primary-root-audit',continuation=mode==='--root-continuation',residual=mode==='--root-residual',context=mode==='--root-context',retry=mode==='--root-retry',tail=mode==='--primary-tail',single=mode==='--primary-tail-single';
const archive = {schema: 1, parent: {path: parentPath, sha256: parentHash}, runs: {}, blobs: {},
  promotion: {approved: false, reason: viewSweep||counters||primary||rootAudit||continuation||residual||context||retry||tail||single?'Attribution/candidate qualification only; browser 3 FPS unresolved'
    :'Both paired candidates fail a full-frame P95 gate; browser 3 FPS unresolved'}};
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
const reference=['reference','rocket-view-sweep-20261111','77463a9be'];
const runs = single ? [['optimized','relief-primary-tail-rhi-single-prepare-20261111','ab2e71484']] : tail ? [
  ['selectorFailure','relief-primary-tail-rhi-20261111','ab2e71484'],
  ['integrated','relief-primary-tail-rhi-bound-20261111','ab2e71484'],
  ['reference','relief-primary-tail-rhi-reference-20261111','ab2e71484'],
] : retry ? [
  ['firstStepFailure','relief-root-retry-boundary-20261111','ab2e71484'],
  ['boundary','relief-root-retry-search-20261111','ab2e71484'],
] : context ? [
  ['context','relief-root-context-20261111','ab2e71484'],
  ['seedContext','relief-root-seed-context-20261111','ab2e71484'],
  ['seeded','relief-root-seeded-continuation-20261111','ab2e71484'],
] : residual ? [['authenticated','relief-root-continuation-residual-authenticated-20261111','ab2e71484']] : continuation ? [
  ['layoutFailure','relief-root-continuation-20261111',null],
  ['firstBitFailure','relief-root-continuation-bound-20261111','ab2e71484'],
  ['complete','relief-root-continuation-complete-evidence-20261111','ab2e71484'],
  ['residual','relief-root-continuation-residual-20261111','ab2e71484'],
] : rootAudit ? [['initial','rocket-primary-root-audit-owned-20261111','0fe1cc2d2'],['reference','rocket-primary-root-reference-20261111','0fe1cc2d2']]
  : counters ? [reference,['instrumented','rocket-terrain-counters-20261111','a6a4c2c6e']]
  : primary ? [reference,['paired','rocket-primary-parent-paired-20261111','0fe1cc2d2']]
  : viewSweep ? [reference] : [
  ['reference', 'rocket-expanded-reference-20261111', '77463a9be'],
  ['corrected', 'rocket-expanded-paired-candidate-20261111', 'a68268ff4'],
  ['noOpElision', 'rocket-noop-body-paired-20261111', '4352b60ba'],
];
for (const [name, folder, revision] of runs) {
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
const out = resolve('docs/evidence',single?'relief-primary-tail-single-20261111':tail?'relief-primary-tail-rhi-20261111':retry?'relief-root-retry-20261111':context?'relief-root-context-20261111':residual?'relief-root-residual-authenticated-20261111':continuation?'relief-root-continuation-20261111':rootAudit?'rocket-primary-root-audit-20261111':counters?'rocket-terrain-counters-20261111':primary?'rocket-primary-parent-paired-20261111':viewSweep?'rocket-view-sweep-20261111':'rocket-paired-query-20261111');
mkdirSync(out, {recursive: true});
const packed = gzipSync(Buffer.from(JSON.stringify(archive)), {level: 9});
writeFileSync(join(out, 'captures.json.gz'), packed, {flag:'wx'});
writeFileSync(join(out, 'manifest.json'), JSON.stringify({schema: 1, bytes: packed.length, sha256: hash(packed),
  parent: archive.parent, runs: Object.fromEntries(Object.entries(archive.runs).map(([name, r]) => [name, r.revision])),
  promotion: archive.promotion}, null, 2) + '\n', {flag:'wx'});
console.log(JSON.stringify({path: relative(process.cwd(), out), bytes: packed.length, sha256: hash(packed)}));
