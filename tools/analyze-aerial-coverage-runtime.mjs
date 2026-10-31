import {readFile,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import jpeg from 'jpeg-js';
import {validateClockObservations,compareFixedDisplayRoi,validatePublishedReliefPacket} from './analyze-relief-runtime.mjs';

const MODES=['off1','on','off2'];
const REQUIRED=['pro-trace','direct-tiled-light-transport','pro-atmosphere','pro-output'];
export function analyzeAerialCoverageRuntime({revision,runs}) {
  if(!/^[a-f0-9]{40}$/.test(revision)||!Array.isArray(runs)||runs.length!==3)throw Error('Exact revision and three ordered captures required');
  const metrics=[],clocks=[],packets=[];
  for(let i=0;i<3;i++) {
    const run=runs[i],report=run.report,s=report?.snapshot,host=run.state?.host;
    if(run.mode!==MODES[i]||run.state?.sourceRevision!==revision||report?.frames!==240
        ||s?.gpuCapability?.available!==true||s.gpuPassTruncated!==false
        ||['fgSkipCount','throttledCount','backgroundSkipCount','uploadBusyCount'].some(k=>s[k]!==0))throw Error('Incomplete/mismatched runtime capture');
    for(const [id,m]of [['frame',s.gpuFrame],...REQUIRED.map(id=>[id,s.gpuPasses?.[id]])]) {
      if(m?.count!==120||!Number.isFinite(m.median)||!Number.isFinite(m.p95)||m.median<0||m.p95<m.median||id==='frame'&&m.median===0)throw Error('Incomplete GPU metric '+id);
    }
    if(Object.keys(s.gpuPasses).some(id=>id.includes('aerial-field')))throw Error('Excluded view dispatched field');
    if(host?.current?.current!=='full'||host.core?.state!=='ready'||host.reflections?.base!=='ready'
        ||host.reflections.atmosphereReady!==true||host.errors?.length!==0||host.generatedFrames!==0
        ||!Number.isInteger(host.realFrames)||host.realFrames<240||!Array.isArray(run.state.logs)||run.state.logs.some(row=>row.level==='error'))throw Error('Source/readiness/errors mismatch');
    for(const error of [host.current.error,host.core.error,host.transmission?.error,host.reflections.baseError,
      host.reflections.glossyError,host.reflections.indirectError,host.reflections.clouds?.error])if(error!=null)throw Error('Preparation error');
    const query=new URL(run.state.url).searchParams;
    for(const [key,value]of Object.entries({qa:'planet-shadows',geoLat:'23',geoLon:'0.062',geoHeight:'1000',geoPitch:'60',geoSun:'1'})) {
      if(query.getAll(key).length!==1||query.get(key)!==value)throw Error('Sky profile mismatch');
    }
    const settings=run.state.settings;
    if(!settings||typeof settings.pixelScale!=='string'||!/^[1-9]\d*$/.test(settings.pixelScale)
        ||typeof settings.upscaler!=='boolean')throw Error('Settings snapshot required');
    if(i===1) {
      const selection=host.aerial?.selection;
      if(selection?.requested!==true||selection.active!==false||selection.coverage?.fraction!==0
          ||selection.coverage.testedCorners!==81||host.aerial.automatic?.requested!==false)throw Error('Coverage rejection was not observed');
    } else if(host.aerial?.selection?.requested===true)throw Error('Baseline unexpectedly requested field');
    const events=host.events??[],created=events.findLastIndex(e=>e.event==='created'),owner=events[created]?.owner;
    if(!Number.isInteger(owner)||owner<1||events.slice(created+1).some(e=>['packet-prepare','packet-commit'].includes(e.event)&&e.owner!==owner))throw Error('Packet owner mismatch');
    const packet=validatePublishedReliefPacket(host,'full',3);
    packets.push([packet.fine,packet.point]);
    if(run.image?.width!==1577||run.image.height!==1119||run.image.data?.length!==1577*1119*4)throw Error('Image dimensions mismatch');
    clocks.push(validateClockObservations(run.clocks,run.mode));metrics.push(s.gpuFrame);
  }
  if(packets.some(p=>p[0]!==packets[0][0]||p[1]!==packets[0][1]))throw Error('Unmatched packet offsets');
  if(runs.some(run=>JSON.stringify(run.state.settings)!==JSON.stringify(runs[0].state.settings)))throw Error('Unmatched settings');
  const on=metrics[1];
  const cost=[metrics[0],metrics[2]].every(base=>on.median<=base.median*1.02&&on.p95<=base.p95*1.05);
  const images=[compareFixedDisplayRoi(runs[0].image,runs[1].image),compareFixedDisplayRoi(runs[0].image,runs[2].image)];
  const image=images.every(diff=>diff.max===0);
  return {status:!cost?'FAILcost':!image?'FAILimage':'PASS',revision,gpuMedianMs:metrics.map(m=>m.median),gpuP95Ms:metrics.map(m=>m.p95),images,clocks,
    scope:'Inside-shell sky-heavy exclusion only. No field passes; not ground speedup, foreground FPS, arbitrary-view quality or default acceptance.'};
}
export async function analyzeAerialCoverageDirectory(directory,revision) {
  const runs=[];
  for(const mode of MODES) {
    const read=suffix=>readFile(join(directory,mode+suffix));
    runs.push({mode,report:JSON.parse(await read('-report.json')),state:JSON.parse(await read('-state.json')),
      clocks:(await read('-clocks.csv')).toString('utf8'),image:jpeg.decode(await read('.jpg'),{useTArray:true})});
  }
  const result=analyzeAerialCoverageRuntime({revision,runs});
  await writeFile(join(directory,'analysis.json'),JSON.stringify(result,null,2));return result;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)
  analyzeAerialCoverageDirectory(process.argv[2],process.argv[3]).then(result=>{console.log(JSON.stringify(result,null,2));if(result.status!=='PASS')process.exitCode=1;}).catch(error=>{console.error(error);process.exitCode=1;});
