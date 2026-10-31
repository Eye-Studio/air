export function attachCameraProbe({signal,document:doc=document}) {
  const panel=doc.createElement('details'),title=doc.createElement('summary'),button=doc.createElement('button'),output=doc.createElement('pre');
  title.textContent='Camera geometry diagnostics (not a performance test)';
  button.textContent='Capture current camera geometry';button.type='button';
  panel.style.cssText='position:fixed;top:170px;left:12px;max-width:620px;max-height:60vh;overflow:auto;background:#17212fee;color:#fff;padding:8px;z-index:55;font:11px monospace';
  output.style.cssText='white-space:pre-wrap;max-width:590px';
  let source=null,resolution=null;
  button.addEventListener('click',()=>{
    if(signal.aborted)return;
    output.textContent=JSON.stringify({scope:'Actual last render CPU geometry; not submitted GPU readback',state:source?.(),resolution},null,2);
  },{signal});
  panel.append(title,button,output);
  if(!signal.aborted){doc.body.append(panel);signal.addEventListener('abort',()=>{source=null;resolution=null;panel.remove();},{once:true});}
  return Object.freeze({setSource(value){if(!signal.aborted)source=value;},setResolution(value){if(!signal.aborted)resolution=value;}});
}
