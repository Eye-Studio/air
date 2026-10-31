/** Schema admission for an owned v3/single-point/parent-v1 packet. This does
 * not own publication or certify Lipschitz/producer geometry. Hosts must keep
 * matching data and shader cohorts atomic, never drop a v4/fine upgrade.
 */
export function assertSinglePointReliefPacket(p){
 if(!(p instanceof Float32Array)||p.length<65
  ||typeof SharedArrayBuffer!=='undefined'&&p.buffer instanceof SharedArrayBuffer)throw TypeError('Owned single-point Float32Array required');
 if(p[0]!==3||p[1]!==1)throw RangeError('Enabled v3 single-point packet required');
 const w=p[2],h=p[3],integer=(n,min,max)=>Number.isInteger(n)&&n>=min&&n<=max;
 if(!integer(w,2,4320)||!integer(h,2,2160))throw RangeError('Global grid dimensions');
 const need=16+w*h,d=p[15];
 if(!integer(d,need,p.length-40))throw RangeError('Single point descriptor offset');
 const min=p[4],max=p[5],bound=p[6];
 if(![min,max,bound,p[7],p[8]].every(Number.isFinite)||min< -12000||max>10000||max<min
  ||bound<1||bound>10000||p[7]<min||p[7]>max||p[8]<min||p[8]>max)throw RangeError('Global elevation envelope');
 const hasFine=p[9]!==0;
 if(hasFine){
  if(p[9]!==need||p[10]!==602||!integer(p[11],0,71)||!integer(p[12],1,33)
   ||p[13]!==.5||p[14]!==10800||d!==need+602*602)throw RangeError('Single primary fine layer');
 }else{
  if(d!==need)throw RangeError('Unexpected parent payload');
  for(let i=9;i<15;i++)if(p[i]!==0)throw RangeError('Absent fine metadata');
 }
 const width=p[d+11],height=p[d+15];
 if(!integer(width,3,1025)||!integer(height,3,1025)||p.length!==d+40+width*height
  ||p[d]!==1||p[d+1]!==0||p[d+2]!==d+40||!Number.isFinite(p[d+3])||p[d+3]<1||p[d+3]>bound
  ||p[d+32]!==1||p[d+33]!==3855||!Number.isFinite(p[d+36])||p[d+36]<=0)throw RangeError('Single point descriptor/payload contract');
 for(const at of [34,35,37,38,39])if(p[d+at]!==0)throw RangeError('Camera/summary/reserved metadata unsupported');
 for(let i=d+4;i<d+34;i++)if(!Number.isFinite(p[i]))throw RangeError('Nonfinite point frame');
 const elevation=(from,to)=>{for(let i=from;i<to;i++)if(!Number.isFinite(p[i])||p[i]<min||p[i]>max)throw RangeError('Elevation outside declared envelope');};
 elevation(16,d);elevation(d+40,p.length);
 return Object.freeze({kind:'single-point-v3/parent-v1',width:w,height:h,hasFine,pointWidth:width,pointHeight:height,
  descriptorOffset:d,floatCount:p.length});
}
