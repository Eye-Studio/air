/** Static local mesh anchored in F64 world coordinates. RHI owns the uploaded
 * mesh; this layer owns only presented per-view transform history. */
export function createStaticWorldLayer({mesh,meshes=[mesh],anchor,axes,makeViewProjection}){
  if(!Array.isArray(meshes)||meshes.length<1||meshes.length>16||meshes.some(m=>!m||typeof m!=='object')||new Set(meshes).size!==meshes.length)
    throw TypeError('Static layer requires1..16 distinct mesh handles');
  meshes=meshes.slice();
  let previous=new Map(),disposed=false;
  return {
    captureFrame(){
      if(disposed)throw Error('Static world layer disposed');
      const pending=new Map();let closed=false;
      return {
        createForView(view,frame){
          if(disposed||closed)throw Error('Static world frame expired');
          const keys=['x','y','z'],width=view.width??view.resolutionWidth??frame.renderWidth,height=view.height??view.resolutionHeight??frame.renderHeight,id=view.viewId??'mono';
          const model=new Float32Array(16);for(let i=0;i<3;i++)model.set(axes[i],i*4);
          model.set(anchor.map((v,i)=>(v-view.renderOrigin[keys[i]])-(view.camPos?.[keys[i]]??0)),12);model[15]=1;
          const vp=makeViewProjection(view,frame.fov,width/height),old=previous.get(id),motion=!!old&&!frame.resetMotionBlur&&old.width===width&&old.height===height;
          const words=new Float32Array(104);words.set(vp);words.set(model,16);words.set(model,32);
          const sun=keys.map(k=>frame.sunDir[k]),length=Math.hypot(...sun);for(let i=0;i<3;i++)sun[i]/=Math.max(length,1e-10);
          const heightSun=axes[1].reduce((s,v,i)=>s+v*sun[i],0),sky=frame.enableSun?Math.max(0,heightSun):0;
          const light=frame.enableSun&&heightSun>0?frame.sunIntensity*.06:0;
          words.set([0,0,0,0],48);words.set([...sun,.9],52);words.set([light,light*.98,light*.94,0],56);
          words.set([.012+sky*.04,.016+sky*.05,.02+sky*.06,0],60);
          words.set(motion?old.vp:vp,64);words.set(motion?old.model:model,80);words.set([width,height,motion?1:0,view.x??0],96);words.set([view.y??0,0,0,0],100);
          pending.set(id,{vp:vp.slice(),model:model.slice(),width,height});return meshes.map(mesh=>({mesh,frame:words}));
        },
        commit(){if(disposed||closed)throw Error('Static world frame expired');previous=pending;closed=true;},
        discard(){closed=true;pending.clear();},
      };
    },
    dispose(){disposed=true;previous.clear();},
  };
}
