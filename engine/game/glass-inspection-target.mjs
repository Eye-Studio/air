/** Bounded GPU inspection sizes; padded rows follow WebGPU readback alignment. */
export function glassInspectionTarget(value){
  if(value!=null&&typeof value!=='string'&&typeof value!=='number')throw TypeError('inspection size must be numeric');
  const size=value==null?96:Number(value);
  if(![96,192,384].includes(size))throw RangeError('inspection size must be 96, 192 or 384');
  const bytesPerRow=Math.ceil(size*4/256)*256;
  return Object.freeze({width:size,height:size,bytesPerRow,byteLength:bytesPerRow*size});
}
