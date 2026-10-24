/** Shared normalized 2D inverse FFT. This is a surface-field primitive, not a liquid solver. */
function validateSize(size) {
  if(!Number.isSafeInteger(size)||size<2||size>1024||(size&(size-1))!==0)
    throw RangeError('water inverse FFT size must be a power of two in 2..1024');
  return Math.log2(size);
}

export function createWaterInverseFFTPlan(size) {
  const log2Size=validateSize(size),stages=[];
  for(let axis=0;axis<2;axis++)for(let span=2;span<=size;span*=2){
    stages.push(Object.freeze({axis,span,uniform:Object.freeze([size,span,axis,log2Size])}));
  }
  const complexBytes=size*size*8;
  return Object.freeze({size,log2Size,complexBytes,scratchBytes:2*complexBytes,
    dispatchX:Math.ceil(size*size/64),stages:Object.freeze(stages)});
}

function reversedIndex(value,bits) {
  let result=0;
  for(let bit=0;bit<bits;bit++){result=(result<<1)|(value&1);value>>>=1;}
  return result;
}

/** Float64 stage reference; tests compare the full transform with an independent DFT. */
export function referenceWaterInverseFFTStage(input,size,stage) {
  const bits=validateSize(size),span=stage?.span,axis=stage?.axis;
  if((axis!==0&&axis!==1)||!Number.isSafeInteger(span)||span<2||span>size||(span&(span-1))!==0)
    throw RangeError('water inverse FFT stage');
  if(!Array.isArray(stage.uniform)||stage.uniform.length!==4
    ||[size,span,axis,bits].some((value,index)=>stage.uniform[index]!==value))
    throw RangeError('water inverse FFT stage uniform');
  if(!(input instanceof Float32Array||input instanceof Float64Array)||input.length!==2*size*size)
    throw RangeError('water inverse FFT input length or type');
  for(const value of input)if(!Number.isFinite(value))throw RangeError('water inverse FFT input nonfinite');
  const output=new Float64Array(input.length),half=span/2;
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const coordinate=axis===0?x:y;
    const j=coordinate%half,block=Math.floor(coordinate/span)*span;
    let a=block+j,b=a+half;
    if(span===2){a=reversedIndex(a,bits);b=reversedIndex(b,bits);}
    const ai=2*(axis===0?y*size+a:a*size+x);
    const bi=2*(axis===0?y*size+b:b*size+x);
    const angle=2*Math.PI*j/span,c=Math.cos(angle),s=Math.sin(angle);
    const real=c*input[bi]-s*input[bi+1],imag=s*input[bi]+c*input[bi+1];
    const sign=coordinate%span<half?1:-1,index=2*(y*size+x);
    output[index]=(input[ai]+sign*real)*.5;
    output[index+1]=(input[ai+1]+sign*imag)*.5;
  }
  for(const value of output)if(!Number.isFinite(value))throw RangeError('water inverse FFT output nonfinite');
  return output;
}

// One pipeline serves every size/axis/stage. Host dispatches ordered ping-pong
// stages with distinct read/write buffers; each stage normalizes by two.
export const waterInverseFFTSource=/* wgsl */`
struct FFTParameters { size: u32, span: u32, axis: u32, log2Size: u32 }
@group(0) @binding(0) var<storage, read> fftInput: array<vec2<f32>>;
@group(0) @binding(1) var<storage, read_write> fftOutput: array<vec2<f32>>;
@group(0) @binding(2) var<uniform> fft: FFTParameters;

@compute @workgroup_size(64)
fn inverseFFTMain(@builtin(global_invocation_id) invocation: vec3<u32>) {
  let index=invocation.x;
  if(index>=fft.size*fft.size){return;}
  let x=index%fft.size;
  let y=index/fft.size;
  let coordinate=select(x,y,fft.axis==1u);
  let halfSpan=fft.span/2u;
  let j=coordinate%halfSpan;
  let blockStart=(coordinate/fft.span)*fft.span;
  var a=blockStart+j;
  var b=a+halfSpan;
  if(fft.span==2u){
    a=reverseBits(a)>>(32u-fft.log2Size);
    b=reverseBits(b)>>(32u-fft.log2Size);
  }
  let ai=select(y*fft.size+a,a*fft.size+x,fft.axis==1u);
  let bi=select(y*fft.size+b,b*fft.size+x,fft.axis==1u);
  let angle=6.283185307179586*f32(j)/f32(fft.span);
  let c=cos(angle);
  let s=sin(angle);
  let value=fftInput[bi];
  let rotated=vec2<f32>(c*value.x-s*value.y,s*value.x+c*value.y);
  let sign=select(-1.0,1.0,coordinate%fft.span<halfSpan);
  fftOutput[index]=(fftInput[ai]+sign*rotated)*0.5;
}
`;

// Independent complex fields share each ordered stage. Arithmetic and
// uniform ABI are identical to the standalone single-field primitive above.
export function createWaterInverseFFTBatchSource(fields=3){
  if(!Number.isSafeInteger(fields)||fields<1||fields>8)throw RangeError('water inverse FFT batch fields must be in 1..8');
  return waterInverseFFTSource
  .replace('  let x=index%fft.size;',`  let fieldOffset=invocation.y*fft.size*fft.size;
  if(invocation.y>=${fields}u||fieldOffset+fft.size*fft.size>arrayLength(&fftInput)
    ||fieldOffset+fft.size*fft.size>arrayLength(&fftOutput)){return;}
  let x=index%fft.size;`)
  .replaceAll('fftInput[','fftInput[fieldOffset+')
  .replace('fftOutput[index]','fftOutput[fieldOffset+index]');
}

export const waterInverseFFTBatchSource=createWaterInverseFFTBatchSource(3);
