import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync,statSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {createTerrainViewError} from '../../engine/world/terrain-view-error.mjs';
import {restoreConformingTerrainGeometry} from '../restore-conforming-terrain-geometry.mjs';

const ARCHIVE_SHA='b2645948fe78da1717f1ab7eeb948e421a82677a0355d42713beefefe57cf9d5';
const PACKET_SHA='af4ac1fa0a4b1e079281edb9604ec38c427f7aabe0aadcd84480b8ed0a1f3b67';
const sha=b=>createHash('sha256').update(b).digest('hex');
const require=(ok,message)=>{if(!ok)throw RangeError('Conforming RHI seed: '+message);};
const freeze=v=>{if(v&&typeof v==='object'){Object.values(v).forEach(freeze);Object.freeze(v);}return v;};
const vector=a=>Array.isArray(a)&&a.length===3&&Array.from(a).every(Number.isFinite);
const xyz=p=>[p?.x,p?.y,p?.z];
const shared=a=>typeof SharedArrayBuffer!=='undefined'&&a?.buffer instanceof SharedArrayBuffer;
const float32=a=>ArrayBuffer.isView(a)&&Object.prototype.toString.call(a)==='[object Float32Array]'&&!shared(a);
const asBytes=a=>Buffer.from(a.buffer,a.byteOffset,a.byteLength);
function masked(words){
  require(float32(words)&&[124,128].includes(words.length)&&Array.from(words).every(Number.isFinite),'finite physical124/128 F32 frame');
  const out=new Float32Array(124);out.set(Array.from(words).slice(4,7),4);out.set(Array.from(words).slice(56,59),56);
  out[59]=words[59];out[89]=words[89];return out;
}
const sourceFrame=words=>({cameraPosition:Array.from(words.slice(4,7)),bodyCenter:Array.from(words.slice(56,59)),
  bodyRadius:words[89],cameraHeight:words[59]});
function viewOptions(input){
  const v=input?.view;
  require(v?.width===512&&v.height===320&&v.resolutionWidth===512&&v.resolutionHeight===320&&input.frame?.fov===70,'original512x320/FOV70 view');
  return {cameraPosition:xyz(v.camPos),forward:xyz(v.camForward),right:xyz(v.camRight),up:xyz(v.camUp),
    width:512,height:320,fov:70,pixels:.25,minimumMeters:.05,maximumMeters:1};
}

/** Snapshot identity gate. Low-level inputs allow synthetic unit tests; no
 * authenticity/current-generation authority follows from caller objects.
 */
export function matchConformingTerrainRhiSeed({fixture,input,authority,restored}={}){
  require(fixture&&input&&authority&&restored?.conforming&&restored.report,'explicit fixture/input/archive authority/restore');
  const packet=fixture.scene?.relief;
  require(float32(packet)&&packet.length>=16&&packet[0]===4&&packet.byteLength<=64*1024*1024,'actual composed-v4 F32 packet');
  require(authority.packetBytes instanceof Uint8Array&&!shared(authority.packetBytes),'owned archived packet bytes');
  const bytes=Buffer.from(asBytes(packet)),packetHash=sha(bytes);
  require(packetHash===authority.packetSHA256&&sha(authority.packetBytes)===authority.packetSHA256
    &&bytes.equals(Buffer.from(authority.packetBytes)),'exact current/archived relief packet bytes and hash');
  const frame=masked(fixture.frame),frameHash=sha(asBytes(frame)),currentSourceFrame=sourceFrame(frame);
  require(frameHash===authority.maskedFrameSHA256,'masked124 source frame hash');
  assert.deepEqual(currentSourceFrame,authority.preparationFrame,'Current surface frame differs');
  assert.deepEqual(input.view,authority.inputView,'Current submitted view differs from archived view');
  const options=viewOptions(input),viewKey=createTerrainViewError(options).viewKey;
  require(viewKey===authority.viewKey&&restored.report.viewKey===viewKey,'exact current/archived view-error key');
  require(vector(authority.renderOrigin)&&vector(fixture.scene.metadata?.origin),'explicit archived/current render origin');
  assert.deepEqual(Array.from(fixture.scene.metadata.origin),authority.renderOrigin,'Scene render origin differs');
  assert.deepEqual(xyz(input.view.renderOrigin),authority.renderOrigin,'Submitted render origin differs');
  if(fixture.metadata?.origin!==undefined)assert.deepEqual(Array.from(fixture.metadata.origin),authority.renderOrigin,'Profile render origin differs');
  // These uploaded per-view point frames must agree with the exact packet too.
  const d=packet[15],c=packet[d+37],uploaded=input.packet?.globalReliefPointFrame;
  require(Number.isInteger(d)&&d>=16&&d+40<=packet.length&&Number.isInteger(c)&&c>d&&c+40<=packet.length
    &&float32(uploaded)&&uploaded.length===64,'actual actor/camera point-frame uniform');
  const expected=new Float32Array(64);expected.set(Array.from(packet.slice(d+4,d+36)));expected.set(Array.from(packet.slice(c+4,c+36)),32);
  require(asBytes(expected).equals(asBytes(uploaded)),'uploaded point-frame words differ from source packet');
  const restoration=restored.report;
  require(restoration.status==='restored-geometry-reference-only'&&restoration.sourceVersion===4
    &&restoration.archivedFiniteSampleEvidenceMatched===true&&restoration.currentGenerationProven===false
    &&restoration.gpuCertified===false&&restoration.restorationSourceQueries===0&&restoration.restorationSolves===0
    &&restoration.restorationPreparationRuns===0&&restoration.restorationCensusRuns===0,'reference-only zero-query restored geometry');
  require(/^[0-9a-f]{64}$/.test(authority.archiveSHA256)&&authority.restorationInputHashes
    &&['captureManifestSHA256','captureBinarySHA256'].every(k=>/^[0-9a-f]{64}$/.test(authority.restorationInputHashes[k])),
    'explicit archived capture hash authority');
  for(const [key,value]of Object.entries(authority.restorationInputHashes))require(/^[0-9a-f]{64}$/.test(value)
    &&restoration.inputHashes?.[key]===value,'restoration capture identity '+key);
  const old=restored.conforming,n=old.mesh?.positions?.length/3,t=old.mesh?.indices?.length/3;
  require(Number.isInteger(n)&&n>=3&&n<=131072&&Number.isInteger(t)&&t>0&&t<=32768
    &&restoration.vertices===n&&restoration.triangles===t,'restored count evidence');
  const mesh={};let geometryBytes=0;
  for(const [name,type,length]of [['positions',Float64Array,n*3],['normals',Float32Array,n*3],['uvs',Float32Array,n*2],['indices',Uint32Array,t*3]]){
    const a=old.mesh[name];require(a instanceof type&&!shared(a)&&a.length===length&&a.every(Number.isFinite),'restored typed geometry '+name);
    geometryBytes+=a.byteLength;require(geometryBytes<=64*1024*1024,'seed mesh byte cap');mesh[name]=new type(a);
  }
  require(mesh.indices.every(id=>id<n)&&vector(old.frame?.anchor)&&Array.isArray(old.frame.axes)&&old.frame.axes.length===3
    &&old.frame.axes.every(vector),'restored local geometry/frame');
  const seedFrame=freeze(structuredClone(old.frame));
  const report=freeze({status:'conforming-seed-identity-matched',packetSHA256:packetHash,masked124FrameSHA256:frameHash,
    physicalFixtureFrameWords:fixture.frame.length,
    pointFrameWordsSHA256:sha(asBytes(uploaded)),archiveSHA256:authority.archiveSHA256,viewKey,
    preparationFrame:currentSourceFrame,renderOrigin:authority.renderOrigin.slice(),inputView:structuredClone(input.view),
    restoredAnchor:seedFrame.anchor.slice(),vertices:n,triangles:t,geometryBytes,restoration:structuredClone(restoration),
    anchorSpace:'Original preparation-relative coordinates; NO render-origin addition',
    seedConstructionSourceQueries:0,seedConstructionSolves:0,seedConstructionPreparationRuns:0,
    sourceAuthenticityProven:false,currentGenerationProven:false,gpuCertified:false,runtimeAdmitted:false,
    fullFrameAccepted:false,ordinaryAccepted:false,continuousAccepted:false,physicsAccepted:false,fpsAccepted:false});
  const metadata=freeze({...structuredClone(old.metadata),rhiSeedIdentity:report,
    sourceErrorValidation:'archived-finite-evidence-only',runtimeAdmitted:false,gpuCertified:false});
  return {seedTile:Object.freeze({mesh:Object.freeze(mesh),frame:seedFrame,metadata}),report};
}

/** Pinned original preparation archive; never infer render origin from body. */
export function loadConformingTerrainRhiAuthority(){
  const path=new URL('../../docs/evidence/adaptive-terrain-full-rhi-20261115.zip',import.meta.url);
  require(statSync(path).size<=64*1024*1024,'bounded pinned authority archive');
  const archive=readFileSync(path);require(sha(archive)===ARCHIVE_SHA,'pinned original fixture archive');
  const files=unzipSync(archive),settings=JSON.parse(Buffer.from(files['probe/input-settings.json'])),metadata=JSON.parse(Buffer.from(files['probe/fixture.json']));
  const packetBytes=Buffer.from(files['probe/global-relief.bin']);require(sha(packetBytes)===PACKET_SHA,'pinned original source packet');
  const v=settings.view,words=new Float32Array(124);words.set(xyz(v.camPos),4);words.set(xyz(v.bodyCenter),56);
  words[59]=v.cameraHeight;words[89]=settings.frame.gravityBodyRadius??metadata.radius;
  require(vector(metadata.origin),'archived metadata render origin');assert.deepEqual(xyz(v.renderOrigin),metadata.origin);
  const captureRoot=new URL('../../docs/evidence/pooled-terrain-seams-20261116/',import.meta.url);
  const captureBytes=readFileSync(new URL('terrain-meshes.json',captureRoot)),capture=JSON.parse(captureBytes),preparation=capture.report;
  const frameHash=sha(asBytes(words)),preparationFrame=sourceFrame(words),options=viewOptions(settings),viewKey=createTerrainViewError(options).viewKey;
  require(preparation.packetSHA256===PACKET_SHA&&preparation.preparationFrameSHA256===frameHash
    &&preparation.archiveSHA256===ARCHIVE_SHA&&preparation.viewKey===viewKey,'capture agrees with pinned source/frame/view authority');
  assert.deepEqual(preparation.preparationFrame,preparationFrame);assert.deepEqual(preparation.view,options);
  return {archiveSHA256:ARCHIVE_SHA,packetBytes,packetSHA256:PACKET_SHA,maskedFrameSHA256:frameHash,
    preparationFrame,inputView:freeze(structuredClone(v)),viewKey,renderOrigin:metadata.origin.slice(),
    restorationInputHashes:{captureManifestSHA256:sha(captureBytes),captureBinarySHA256:capture.binarySHA256}};
}

export function buildConformingTerrainRhiSeed(fixture,input){
  const authority=loadConformingTerrainRhiAuthority();
  const restored=restoreConformingTerrainGeometry(
    fileURLToPath(new URL('../../docs/evidence/pooled-terrain-seams-20261116/',import.meta.url)),
    fileURLToPath(new URL('../../docs/evidence/conforming-terrain-centroid-repair-20261116.json',import.meta.url)));
  return matchConformingTerrainRhiSeed({fixture,input,authority,restored});
}
