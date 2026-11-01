import {packSolarWitness} from '../../rhi/solar-witness-packet.mjs';

export function attachSolarSkyComparisonQA({location,signal,rhi,document:doc=document,isBusy=()=>false,
  setTimingMode=mode=>rhi.setSolarSkyTimingMode(mode),moveCamera}) {
  const params=new URLSearchParams(location.search);
  if(signal.aborted||params.get('framePerf')!=='1'||params.get('solarSkyCompare')!=='1'
    ||!['localhost','127.0.0.1','[::1]'].includes(location.hostname))return null;
  const variant=params.get('solarSkyVariant')??'scoped-sky';
  if(!['scoped-sky','parent-grazing','outward-components'].includes(variant))throw RangeError('Unknown Solar comparison variant');
  const coords=params.get('solarSkyWitness');
  if(params.get('solarSkyCost')==='1'&&coords!==null&&!/^(0|[1-9]\d{0,4}),(0|[1-9]\d{0,4})$/.test(coords))throw RangeError('Witness x,y coordinates');
  const panel=doc.createElement('fieldset');panel.id='solarSkyComparisonQA';
  panel.style.cssText='position:fixed;right:12px;top:180px;z-index:8;min-inline-size:0;width:min(420px,calc(100vw - 24px));box-sizing:border-box;max-height:380px;overflow:auto;background:#142020ee;color:#fff;font:12px monospace';
  const legend=doc.createElement('legend'),prepare=doc.createElement('button'),capture=doc.createElement('button'),status=doc.createElement('pre');
  legend.textContent='Solar sky: same-frame HDR (not FPS)';prepare.textContent='Prepare Solar sky comparison';
  capture.textContent='Compare Solar sky next view';capture.disabled=true;status.id='solarSkyComparisonStatus';
  status.style.cssText='white-space:pre-wrap;overflow-wrap:anywhere';status.textContent='Unprepared ['+variant+']; presentation stays canonical';
  panel.append(legend,prepare,capture,status);doc.body.append(panel);
  let closed=false,pending=false,retry=false,ready=false,download=null,downloadURL=null,lastWorst=null;
  let timingStatus=null,pointInputs=null,worstButton=null;const modeButtons=[],poseButtons=[];
  const clearDownload=()=>{download?.remove();download=null;if(downloadURL)URL.revokeObjectURL(downloadURL);downloadURL=null;};
  const show=value=>{if(!closed)status.textContent=typeof value==='string'?value:JSON.stringify(value,null,2);};
  const requireIdle=()=>{if(isBusy())throw Error('GPU timing burst is running');};
  function refreshTiming(){
    if(closed)return;
    prepare.disabled=pending||ready||isBusy();capture.disabled=pending||!ready||isBusy();
    for(const button of poseButtons)button.disabled=pending||isBusy();
    if(!timingStatus)return;
    const state=rhi.getSolarSkyTimingStatus();timingStatus.textContent=JSON.stringify(state);
    for(const [button,mode]of modeButtons){button.disabled=pending||isBusy()||(mode==='candidate'&&!ready);
      button.setAttribute('aria-pressed',String(state.actual===mode));}
  }
  if(params.get('solarSkyCost')==='1'){
    timingStatus=doc.createElement('pre');timingStatus.id='solarSkyTimingStatus';
    timingStatus.style.cssText='white-space:pre-wrap;overflow-wrap:anywhere';
    for(const mode of ['canonical','candidate']){
      const button=doc.createElement('button');button.textContent='Use '+mode+' Solar';modeButtons.push([button,mode]);
      button.addEventListener('click',()=>{if(closed||pending)return;try{requireIdle();setTimingMode(mode);refreshTiming();}catch(error){show(String(error?.message??error));}},{signal});
      panel.append(button);
    }
    panel.append(timingStatus);refreshTiming();
    if(typeof moveCamera==='function')for(const [label,command]of [['QA move left 5m','left'],['QA move right 5m','right'],
      ['QA move up 5m','up'],['QA yaw left 15deg','yaw-left'],['QA yaw right 15deg','yaw-right'],['Reset QA camera','reset']]){
      const button=doc.createElement('button');button.textContent=label;
      button.addEventListener('click',()=>{if(closed||pending)return;try{requireIdle();show({camera:moveCamera(command)});}catch(error){show(String(error?.message??error));}},{signal});poseButtons.push(button);panel.append(button);
    }
    if(coords!==null){
      pointInputs=coords.split(',').map((value,i)=>{
        const label=doc.createElement('label'),input=doc.createElement('input');label.textContent=i?'Witness Y':'Witness X';
        input.type='number';input.min='0';input.max='99999';input.step='1';input.value=value;label.append(input);panel.append(label);return input;
      });
      worstButton=doc.createElement('button');worstButton.textContent='Use previous worst pixel';worstButton.disabled=true;
      worstButton.addEventListener('click',()=>{if(closed||pending||isBusy()||!lastWorst)return;
        pointInputs[0].value=String(lastWorst.x);pointInputs[1].value=String(lastWorst.y);},{signal});panel.append(worstButton);
    }
  }
  prepare.addEventListener('click',async()=>{
    if(closed||pending)return;pending=true;prepare.disabled=true;show('Preparing one extra Solar leaf; no presentation change');
    try{requireIdle();await rhi.prepareSolarSkyComparison({retry,variant});ready=true;if(!closed)capture.disabled=false;show('Ready ['+variant+']; paired captures must not be included in timing bursts');}
    catch(error){retry=true;show('PREPARATION FAILED: '+String(error?.message??error));if(!closed)prepare.disabled=false;}
    finally{pending=false;refreshTiming();}
  },{signal});
  capture.addEventListener('click',async()=>{
    if(closed||pending)return;pending=true;capture.disabled=true;show('Waiting for the next real view and paired HDR readback');
    try{
      clearDownload();
      requireIdle();
      if(pointInputs?.some(input=>!String(input.value).trim()))throw TypeError('Witness coordinates cannot be empty');
      const options=pointInputs?{witnessPoint:{x:Number(pointInputs[0].value),y:Number(pointInputs[1].value)}}:undefined;
      const result=await rhi.requestSolarSkyComparison(options);
      lastWorst=result.analysis?.failedComponents?result.analysis.worstPixel:null;
      if(worstButton)worstButton.disabled=!lastWorst;
      if(result.witness){
        const packet=await packSolarWitness(result);
        if(closed)return;
        downloadURL=URL.createObjectURL(new Blob([packet],{type:'application/octet-stream'}));
        download=doc.createElement('a');download.href=downloadURL;download.download='solar-pixel-witness.airsolar';
        download.textContent='Download exact pre-Solar witness ('+packet.byteLength+' bytes)';panel.append(download);
        const {witness,...summary}=result;show({...summary,witness:{x:witness.x,y:witness.y,bytes:packet.byteLength}});
      }else show(result);
    }catch(error){show('CAPTURE FAILED: '+String(error?.message??error));}
    finally{pending=false;if(!closed)capture.disabled=false;refreshTiming();}
  },{signal});
  signal.addEventListener('abort',()=>{closed=true;clearDownload();panel.remove();},{once:true});refreshTiming();return {panel,refresh:refreshTiming};
}
