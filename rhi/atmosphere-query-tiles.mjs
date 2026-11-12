/** Spatial admission only; declared request bounds must be qualified separately. */
export function atmosphereQueryTiles({width,height,capacity,maxRequestsPerPixel}={}) {
  for(const [name,value] of Object.entries({width,height,capacity,maxRequestsPerPixel}))
    if(!Number.isSafeInteger(value)||value<1||value>0x7fffffff)throw RangeError(`Invalid ${name}`);
  if(width>16384||height>16384||capacity>1048576||maxRequestsPerPixel>capacity)
    throw RangeError('Atmosphere tile admission exceeds bounds');
  const pixelBudget=Math.floor(capacity/maxRequestsPerPixel);
  const tileWidth=Math.min(width,pixelBudget),tileHeight=Math.min(height,Math.floor(pixelBudget/tileWidth));
  const columns=Math.ceil(width/tileWidth),rows=Math.ceil(height/tileHeight);
  return Object.freeze({count:columns*rows,headerBytes:32,recordBytes:64,
    bufferBytes:32+capacity*64,declaredMaxRequestsPerPixel:maxRequestsPerPixel,
    *[Symbol.iterator](){
      for(let y=0;y<height;y+=tileHeight)for(let x=0;x<width;x+=tileWidth){
        const w=Math.min(tileWidth,width-x),h=Math.min(tileHeight,height-y);
        yield Object.freeze({x,y,width:w,height:h,maxRequests:w*h*maxRequestsPerPixel,
          workgroups:Object.freeze([Math.ceil(w/8),Math.ceil(h/8),1])});
      }
    }});
}
