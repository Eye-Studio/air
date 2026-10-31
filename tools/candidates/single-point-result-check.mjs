export function checkSinglePointResults(original,specialized,control,count){
 if(!Number.isSafeInteger(count)||count<1)throw Error('Invalid fixture count');
 const scratch=new ArrayBuffer(4),u=new Uint32Array(scratch),f=new Float32Array(scratch);
 const float=word=>{u[0]=word;return f[0];};
 for(const report of [original,specialized,control]){
  if(report.status!=='PASS'||!Array.isArray(report.errors)||report.errors.length
   ||report.completionRecords!==count||!Array.isArray(report.words)||report.words.length!==count*16)
   throw Error('Incomplete or invalid GPU report');
  for(let i=0;i<count;i++){
   const at=i*16;
   for(let j=0;j<16;j++)if(!Number.isInteger(report.words[at+j])||report.words[at+j]<0||report.words[at+j]>0xffffffff)throw Error('Invalid output word');
   for(let j=0;j<12;j++)if(!Number.isFinite(float(report.words[at+j])))throw Error('Nonfinite GPU result');
   if(float(report.words[at+11])!==1||report.words[at+12]!==i
    ||report.words[at+13]!==0||report.words[at+14]!==0||report.words[at+15]!==0x73747031)
    throw Error('Header/index/completion mismatch');
  }
 }
 let controlDifferences=0,heightControlDifferences=0,hits=0;
 for(let i=0;i<original.words.length;i++){
  if(original.words[i]!==specialized.words[i])throw Error(`Geometry mismatch at word ${i}`);
  if(original.words[i]!==control.words[i]){controlDifferences++;if(i%16===0)heightControlDifferences++;}
  if(i%16===7&&float(original.words[i])>0)hits++;
 }
 if(!hits||!heightControlDifferences)throw Error('Non-discriminating geometry fixture/control');
 return {status:'PASS',count,comparedWords:count*16,geometryDifferences:0,controlDifferences,heightControlDifferences,positiveRoots:hits};
}
