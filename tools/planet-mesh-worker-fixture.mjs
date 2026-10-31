import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadPlanetMeshFixtureField, hash } from './planet-mesh-seed-fixture.mjs';
import { buildSourceAlignedMeshCases } from './source-aligned-mesh-fixture.mjs';
const ROOT=resolve(import.meta.dirname,'..');
async function buildPlanetMeshWorkerFixture(){
  const input=await loadPlanetMeshFixtureField(),expected=await buildSourceAlignedMeshCases(input);
  const samples=input.pointField.copySamples(),bytes=new Uint8Array(samples.buffer);
  // Source samples use Float32LE. Reject a non-LE host rather than relabelling.
  if(new Uint8Array(new Uint32Array([1]).buffer)[0]!==1)throw Error('Worker fixture requires LE host');
  const fixture={schema:1,radius:input.source.radius,generation:input.source.packetSha256,
    sourceSha256:hash(bytes),grid:{...input.pointMetadata},cases:expected.fixture.cases};
  if(fixture.sourceSha256!==input.pointMetadata.sha256)throw Error('Worker source exact bytes');
  return {fixture,bytes};
}
export async function stagePlanetMeshWorker(destination){
  const {fixture,bytes}=await buildPlanetMeshWorkerFixture();
  await mkdir(destination,{recursive:true});
  await writeFile(join(destination,'worker-fixture.json'),JSON.stringify(fixture,null,2));
  await writeFile(join(destination,'worker-source.bin'),bytes);
  for(const [from,to]of [
    ['engine/terrain/planet-mesh-residency.mjs','planet-mesh-residency.mjs'],
    ['engine/terrain/source-aligned-planet-mesh.mjs','source-aligned-planet-mesh.mjs'],
    ['engine/terrain/spherical-bilinear-error.mjs','spherical-bilinear-error.mjs'],
    ['env/browser/planet-mesh-worker-port.mjs','planet-mesh-worker-port.mjs'],
    ['env/browser/planet-mesh-worker.mjs','planet-mesh-worker.mjs'],
    ['tests/planet-mesh-worker-browser.html','planet-mesh-worker-browser.html']]){
    let text=await readFile(join(ROOT,from),'utf8');
    if(to==='planet-mesh-worker.mjs')text=text.replace('../../engine/terrain/source-aligned-planet-mesh.mjs','./source-aligned-planet-mesh.mjs');
    if(to==='planet-mesh-worker-port.mjs')text=text.replace('../../engine/terrain/planet-mesh-residency.mjs','./planet-mesh-residency.mjs');
    await writeFile(join(destination,to),text);
  }
  return {schema:fixture.schema,sourceSha256:fixture.sourceSha256,generation:fixture.generation,cases:fixture.cases.length};
}
export function analyzePlanetMeshWorkerReport(report,fixture){
  if(report?.status!=='PASS'||!Array.isArray(report.errors)||report.errors.length||report.workerCreations!==1
    ||report.sourceSha256!==fixture.sourceSha256||report.generation!==fixture.generation
    ||report.startedObsolete!==true||report.noStaleReadyAfterReplacement!==true||report.nearNotReturnedForFar!==true
    ||report.beforeDisposal!=='ready'||report.afterDisposal!=='closed'||!Array.isArray(report.cases)||report.cases.length!==2
    ||!Array.isArray(report.workerReplies)||report.workerReplies.length!==3)throw Error('Worker report provenance/ownership');
  for(let i=0;i<3;i++){
    const reply=report.workerReplies[i];
    if(reply?.id!==i+1||reply.generation!==fixture.generation+(i===0?'-obsolete':'')||reply.error!==null)throw Error('Worker execution order');
  }
  for(let i=0;i<2;i++){
    const row=report.cases[i],spec=fixture.cases[i];
    if(row?.name!==spec.name||row.positionsSha256!==spec.positions.sha256||row.indicesSha256!==spec.indices.sha256
      ||row.vertices!==spec.vertices||row.triangles!==spec.triangles
      ||typeof row.positionErrorMeters!=='number'||!Number.isFinite(row.positionErrorMeters)
      ||row.positionErrorMeters<=0||row.positionErrorMeters>spec.positionErrorMeters)throw Error('Worker geometry identity');
  }
  return {status:'PASS',sourceSha256:fixture.sourceSha256,generation:fixture.generation,
    workerCreations:1,completedJobs:3,cases:report.cases,
    scope:'Actual worker transport, stale-result rejection and exact mesh bytes. Not ordinary render scheduling, GPU lifetime, image or FPS.'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  const [command,path]=process.argv.slice(2);
  if(command==='stage'&&path)console.log(JSON.stringify(await stagePlanetMeshWorker(resolve(path))));
  else if(command==='analyze'&&path)console.log(JSON.stringify(analyzePlanetMeshWorkerReport(
    JSON.parse(await readFile(resolve(path),'utf8')),(await buildPlanetMeshWorkerFixture()).fixture),null,2));
  else throw Error('Usage: planet-mesh-worker-fixture.mjs stage <served-dir> | analyze <raw-report>');
}
