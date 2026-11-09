const vec=(v,name)=>{
 const out=Array.isArray(v)||ArrayBuffer.isView(v)?Array.from(v):['x','y','z'].map(k=>v?.[k]);
 if(out.length!==3||!out.every(Number.isFinite))throw TypeError(`Finite shadow ${name} required`);
 return out;
};
const dot=(a,b)=>a.reduce((s,v,k)=>s+v*b[k],0);
export function disabledSunShadowReceiver(){
 const packet=new Float32Array(36);for(let i=0;i<4;i++){packet[i*5]=1;packet[16+i*5]=1;}return packet;
}

/** One144B receiver ABI for camera-relative rigid positions, render-relative
 * ray positions and volume-normalized fog positions. Only inputToLocal differs.
 * Subtract F64 anchors BEFORE adding a small local camera offset. */
export function packStaticSunShadowReceiver({shadow,anchor,axes,inputOrigin,inputOffset=[0,0,0],
 inputBasis=[[1,0,0],[0,1,0],[0,0,1]],enabled=true,biasMeters=.02}={}){
 if(!(shadow?.matrix instanceof Float32Array)||shadow.matrix.length!==16||!shadow.matrix.every(Number.isFinite)
  ||typeof shadow.enabled!=='boolean'||typeof enabled!=='boolean')throw TypeError('Finite shadow frame required');
 anchor=vec(anchor,'anchor');inputOrigin=vec(inputOrigin,'input origin');inputOffset=vec(inputOffset,'input offset');
 if(!Array.isArray(axes)||axes.length!==3||!Array.isArray(inputBasis)||inputBasis.length!==3)throw TypeError('Three shadow axes required');
 axes=axes.map(a=>vec(a,'mesh axis'));inputBasis=inputBasis.map(a=>vec(a,'input basis'));
 for(let i=0;i<3;i++)for(let j=0;j<3;j++)if(Math.abs(dot(axes[i],axes[j])-Number(i===j))>1e-8)throw RangeError('Orthonormal mesh axes required');
 if(!Number.isFinite(biasMeters)||biasMeters<0||biasMeters>1)throw RangeError('Shadow bias must be metres in [0,1]');
 const delta=inputOrigin.map((v,k)=>(v-anchor[k])+inputOffset[k]);
 const packet=disabledSunShadowReceiver();packet.set(shadow.matrix);
 for(let column=0;column<3;column++)for(let row=0;row<3;row++)packet[16+column*4+row]=dot(axes[row],inputBasis[column]);
 for(let row=0;row<3;row++)packet[28+row]=dot(axes[row],delta);
 packet[32]=enabled&&shadow.enabled?1:0;packet[33]=biasMeters;
 if(!packet.every(Number.isFinite))throw RangeError('Shadow receiver F32 overflow');
 return packet;
}
