import {packSolarWitness} from '../../rhi/solar-witness-packet.mjs';

export function attachSolarSkyComparisonQA({location,signal,rhi,document:doc=document}) {
  const params=new URLSearchParams(location.search);
  if(signal.aborted||params.get('framePerf')!=='1'||params.get('solarSkyCompare')!=='1'
    ||!['localhost','127.0.0.1','[::1]'].includes(location.hostname))return null;
  const variant=params.get('solarSkyVariant')??'scoped-sky';
  if(!['scoped-sky','parent-grazing'].includes(variant))throw RangeError('Unknown Solar comparison variant');
  const panel=doc.createElement('fieldset');panel.id='solarSkyComparisonQA';
  panel.style.cssText='position:fixed;right:12px;top:180px;z-index:8;width:min(420px,calc(100vw - 24px));box-sizing:border-box;max-height:380px;overflow:auto;background:#142020ee;color:#fff;font:12px monospace';
  const legend=doc.createElement('legend'),prepare=doc.createElement('button'),capture=doc.createElement('button'),status=doc.createElement('pre');
  legend.textContent='Solar sky: same-frame HDR (not FPS)';prepare.textContent='Prepare Solar sky comparison';
  capture.textContent='Compare Solar sky next view';capture.disabled=true;status.id='solarSkyComparisonStatus';
  status.style.cssText='white-space:pre-wrap;overflow-wrap:anywhere';status.textContent='Unprepared ['+variant+']; presentation stays canonical';
  panel.append(legend,prepare,capture,status);doc.body.append(panel);
  let closed=false,pending=false,retry=false,download=null,downloadURL=null;
  const clearDownload=()=>{download?.remove();download=null;if(downloadURL)URL.revokeObjectURL(downloadURL);downloadURL=null;};
  const show=value=>{if(!closed)status.textContent=typeof value==='string'?value:JSON.stringify(value,null,2);};
  prepare.addEventListener('click',async()=>{
    if(closed||pending)return;pending=true;prepare.disabled=true;show('Preparing one extra Solar leaf; no presentation change');
    try{await rhi.prepareSolarSkyComparison({retry,variant});if(!closed)capture.disabled=false;show('Ready ['+variant+']; paired captures are excluded from performance samples');}
    catch(error){retry=true;show('PREPARATION FAILED: '+String(error?.message??error));if(!closed)prepare.disabled=false;}
    finally{pending=false;}
  },{signal});
  capture.addEventListener('click',async()=>{
    if(closed||pending)return;pending=true;capture.disabled=true;show('Waiting for the next real view and paired HDR readback');
    try{
      clearDownload();
      const result=await rhi.requestSolarSkyComparison();
      if(result.witness){
        const packet=await packSolarWitness(result);
        if(closed)return;
        downloadURL=URL.createObjectURL(new Blob([packet],{type:'application/octet-stream'}));
        download=doc.createElement('a');download.href=downloadURL;download.download='solar-pixel-witness.airsolar';
        download.textContent='Download exact pre-Solar witness ('+packet.byteLength+' bytes)';panel.append(download);
        const {witness,...summary}=result;show({...summary,witness:{x:witness.x,y:witness.y,bytes:packet.byteLength}});
      }else show(result);
    }catch(error){show('CAPTURE FAILED: '+String(error?.message??error));}
    finally{pending=false;if(!closed)capture.disabled=false;}
  },{signal});
  signal.addEventListener('abort',()=>{closed=true;clearDownload();panel.remove();},{once:true});return {panel};
}
