/** Diagnostic only: integral of the bilinear graph, not clipped optical volume.
 * Shared edge nodes are checked but cells are integrated once per unique tile.
 */
export function measureSparseFilmGraph(words) {
  if(!(words instanceof Uint32Array)||words.length<32)throw TypeError('packed sparse film field');
  const floats=new Float32Array(words.buffer,words.byteOffset,words.length);
  const tiles=words[1],nodes=words[2],cells=words[6],tileCapacity=words[10],nodeCapacity=words[7];
  const pitch=floats[4],axis=cells+1,perTile=axis*axis,base=32+tileCapacity*4;
  if(words[0]!==4||cells<2||cells>16||tileCapacity<1||tiles>tileCapacity
    ||nodeCapacity<1||nodes!==tiles*perTile||nodes>nodeCapacity
    ||words.length!==base+nodeCapacity*4||!Number.isFinite(pitch)||pitch<2**-126) {
    throw RangeError('sparse film graph header');
  }
  const coordinates=new Int32Array(words.buffer,words.byteOffset,words.length),seenTiles=new Set(),seenNodes=new Map();
  let volumeM3=0,duplicateNodes=0;
  for(let tile=0;tile<tiles;tile++){
    const directory=32+tile*4,x=coordinates[directory],z=coordinates[directory+2],offset=words[directory+3];
    const key=`${x},${z}`;
    if(words[directory+1]!==0||seenTiles.has(key)||offset!==tile*perTile)throw RangeError('sparse film graph directory');
    seenTiles.add(key);
    for(let n=0;n<perTile;n++){
      const i=base+(offset+n)*4,px=x*cells+n%axis,pz=z*cells+Math.floor(n/axis);
      if(!Number.isFinite(floats[i])||floats[i]<0||!Number.isFinite(floats[i+1])||!Number.isFinite(floats[i+2])||words[i+3]!==0) {
        throw RangeError('sparse film graph node');
      }
      const nodeKey=`${px},${pz}`,prior=seenNodes.get(nodeKey);
      if(prior!==undefined){
        if(!words.subarray(i,i+4).every((value,j)=>value===words[prior+j]))throw RangeError('incoherent duplicate film node');
        duplicateNodes++;
      }else seenNodes.set(nodeKey,i);
    }
    for(let row=0;row<cells;row++)for(let col=0;col<cells;col++){
      const a=base+(offset+row*axis+col)*4,b=a+axis*4;
      const dx=Math.fround(pitch*(x*cells+col+1))-Math.fround(pitch*(x*cells+col));
      const dz=Math.fround(pitch*(z*cells+row+1))-Math.fround(pitch*(z*cells+row));
      if(!Number.isFinite(dx)||!Number.isFinite(dz)||dx<=0||dz<=0)throw RangeError('collapsed film graph lattice');
      // Integral of a bilinear cell is its area times the four-corner mean.
      volumeM3+=dx*dz*(floats[a]+floats[a+4]+floats[b]+floats[b+4])*.25;
    }
  }
  return Object.freeze({volumeM3,uniqueNodes:seenNodes.size,duplicateNodes,
    scope:'Unclipped bilinear graph integral; not optical volume conservation'});
}
