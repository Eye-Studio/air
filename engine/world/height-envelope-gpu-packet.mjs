/** Immutable-generation GPU sidecar, not a replacement height field. One word
 * per original leaf, two per internal node; offsets are relative u32 words.
 * Caller owns packet identity/revision, upload admission and fence lifetime.
 */
export function buildHeightEnvelopeGpuPacket({data,width,height,periodicX=false}={}){
  if(!(data instanceof Float32Array)||![width,height].every(v=>Number.isInteger(v)&&v>0&&v<=8192)
    ||width*height!==data.length||!data.every(Number.isFinite)||typeof periodicX!=='boolean')
    throw RangeError('Finite F32 grid, dimensions 1..8192 and periodicX required');
  const levels=[{width,height}];
  while(levels.at(-1).width>1||levels.at(-1).height>1){const c=levels.at(-1);levels.push({width:Math.ceil(c.width/2),height:Math.ceil(c.height/2)});}
  const table=16,nodes=table+levels.length*4;
  const words=(nodes+levels.reduce((n,l,i)=>n+l.width*l.height*(i===0?1:2),0)+3)&~3;
  const packet=new Uint32Array(words),f=new Float32Array(packet.buffer);
  packet.set([0x41484531,1,width,height,Number(periodicX),levels.length,table,nodes]);packet[10]=words;
  let offset=nodes;
  levels.forEach((l,i)=>{l.offset=offset;packet.set([offset,l.width,l.height,2**i],table+i*4);offset+=l.width*l.height*(i===0?1:2);});
  f.set(data,nodes);
  const normal=2**-126,lower=v=>v!==0&&Math.abs(v)<normal?(v<0?-normal:0):v,
    upper=v=>v!==0&&Math.abs(v)<normal?(v>0?normal:0):v;
  for(let i=1;i<levels.length;i++){
    const l=levels[i],child=levels[i-1];
    for(let y=0;y<l.height;y++)for(let x=0;x<l.width;x++){
      let lo=Infinity,hi=-Infinity;
      for(let dy=0;dy<2;dy++)for(let dx=0;dx<2;dx++){
        const cx=x*2+dx,cy=y*2+dy;if(cx>=child.width||cy>=child.height)continue;
        const at=child.offset+(cy*child.width+cx)*(i===1?1:2);
        lo=Math.min(lo,f[at]);hi=Math.max(hi,f[at+(i===1?0:1)]);
      }
      const at=l.offset+(y*l.width+x)*2;f[at]=lower(lo);f[at+1]=upper(hi);
    }
  }
  const root=levels.at(-1);f[8]=lower(f[root.offset]);f[9]=upper(f[root.offset+(levels.length===1?0:1)]);
  return packet;
}
