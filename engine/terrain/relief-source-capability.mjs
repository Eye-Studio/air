/** Packet schema admission, not a renderer generation/publication owner.
 * Call against owned bytes; this descriptor does not make a mutable array safe
 * for a later upload. Bounds/Lipschitz certification still belongs to the
 * verified world-data producer. Fine/point upgrades need another shader cohort.
 */
export function assertOverviewReliefPacket(packet) {
  if (!(packet instanceof Float32Array) || packet.length < 20
      || typeof SharedArrayBuffer !== 'undefined' && packet.buffer instanceof SharedArrayBuffer) {
    throw TypeError('Owned Float32Array overview packet required');
  }
  if (packet[0] !== 1 || packet[1] !== 1) throw RangeError('Overview-v1 enabled packet required');
  const width = packet[2], height = packet[3];
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 2 || width > 4320
      || height < 2 || height > 2160 || width !== height * 2 || packet.length !== 16 + width * height) {
    throw RangeError('Overview packet extent');
  }
  const [minimum, maximum, bound, north, south] = packet.subarray(4, 9);
  if (![minimum, maximum, bound, north, south].every(Number.isFinite)
      || minimum < -12000 || maximum > 10000 || maximum < minimum
      || bound < 1 || bound > 10000 || north < minimum || north > maximum || south < minimum || south > maximum) {
    throw RangeError('Overview packet bounds');
  }
  for (let i = 9; i < 16; i++) if (packet[i] !== 0) throw RangeError('Overview packet cannot contain fine/point metadata');
  for (let i = 16; i < packet.length; i++) {
    if (!Number.isFinite(packet[i]) || packet[i] < minimum || packet[i] > maximum) {
      throw RangeError('Overview packet elevation envelope');
    }
  }
  return Object.freeze({ kind: 'overview-v1/no-fine/no-point', width, height, floatCount: packet.length });
}

/** Schema admission only; caller owns upload bytes and atomic publication. */
export function assertSinglePointReliefPacket(p) {
  if (!(p instanceof Float32Array)||p.length<65
      ||typeof SharedArrayBuffer!=='undefined'&&p.buffer instanceof SharedArrayBuffer) throw TypeError('Owned single-point Float32Array required');
  if(p[0]!==3||p[1]!==1) throw RangeError('Enabled v3 single-point packet required');
  const w=p[2],h=p[3],integer=(n,min,max)=>Number.isInteger(n)&&n>=min&&n<=max;
  if(!integer(w,2,4320)||!integer(h,2,2160)) throw RangeError('Global grid dimensions');
  const need=16+w*h,d=p[15];
  if(!integer(d,need,p.length-40)) throw RangeError('Single point descriptor offset');
  const min=p[4],max=p[5],bound=p[6];
  if(![min,max,bound,p[7],p[8]].every(Number.isFinite)||min< -12000||max>10000||max<min
      ||bound<1||bound>10000||p[7]<min||p[7]>max||p[8]<min||p[8]>max) throw RangeError('Global elevation envelope');
  const hasFine=p[9]!==0;
  if(hasFine){
    if(p[9]!==need||p[10]!==602||!integer(p[11],0,71)||!integer(p[12],1,33)
        ||p[13]!==.5||p[14]!==10800||d!==need+602*602) throw RangeError('Single primary fine layer');
  }else{
    if(d!==need) throw RangeError('Unexpected parent payload');
    for(let i=9;i<15;i++) if(p[i]!==0) throw RangeError('Absent fine metadata');
  }
  const width=p[d+11],height=p[d+15];
  if(!integer(width,3,1025)||!integer(height,3,1025)||p.length!==d+40+width*height
      ||p[d]!==1||p[d+1]!==0||p[d+2]!==d+40||!Number.isFinite(p[d+3])||p[d+3]<1||p[d+3]>bound
      ||p[d+32]!==1||p[d+33]!==3855||!Number.isFinite(p[d+36])||p[d+36]<=0) throw RangeError('Single point descriptor/payload contract');
  for(const at of [34,35,37,38,39]) if(p[d+at]!==0) throw RangeError('Camera/summary/reserved metadata unsupported');
  for(let i=d+4;i<d+34;i++) if(!Number.isFinite(p[i])) throw RangeError('Nonfinite point frame');
  const elevation=(from,to)=>{for(let i=from;i<to;i++) if(!Number.isFinite(p[i])||p[i]<min||p[i]>max) throw RangeError('Elevation outside declared envelope');};
  elevation(16,d);elevation(d+40,p.length);
  return Object.freeze({kind:'single-point-v3/parent-v1',width:w,height:h,hasFine,pointWidth:width,pointHeight:height,descriptorOffset:d,floatCount:p.length});
}

/** Exact logical v3/v4 parent1 packet admission, not ownership transfer or a
 * Lipschitz proof. Caller must own stable upload bytes and publish atomically.
 * GPU binding padding is deliberately NOT part of this CPU logical packet.
 */
export function assertPointPairReliefPacket(p) {
  if (!(p instanceof Float32Array)
      || typeof SharedArrayBuffer !== 'undefined' && p.buffer instanceof SharedArrayBuffer) {
    throw TypeError('Owned point-pair Float32Array required');
  }
  if (p[0] === 3) {
    const single = assertSinglePointReliefPacket(p);
    return Object.freeze({ ...single, kind: 'point-pair-v3-v4/parent-v1', version: 3,
      pointCount: 1, cameraDescriptorOffset: null });
  }
  if (p.length < 16 || p[0] !== 4 || p[1] !== 1) throw RangeError('Enabled v3/v4 point-pair packet required');
  const integer = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
  for (let i = 0; i < 16; i++) if (!Number.isFinite(p[i])) throw RangeError('Nonfinite point-pair header');
  const width = p[2], height = p[3], minimum = p[4], maximum = p[5], bound = p[6];
  if (!integer(width, 2, 4320) || !integer(height, 2, 2160)) throw RangeError('Global grid dimensions');
  if (minimum < -12000 || maximum > 10000 || maximum < minimum || bound < 1 || bound > 10000
      || p[7] < minimum || p[7] > maximum || p[8] < minimum || p[8] > maximum) {
    throw RangeError('Global elevation envelope');
  }
  const need = 16 + width * height, d = p[15], hasFine = p[9] !== 0;
  if (!integer(d, need, p.length - 40)) throw RangeError('Actor descriptor offset');
  if (hasFine) {
    if (p[9] !== need || p[10] !== 602 || !integer(p[11], 0, 71) || !integer(p[12], 1, 33)
        || p[13] !== .5 || p[14] !== 10800 || d !== need + 602 * 602) {
      throw RangeError('Single primary fine layer');
    }
  } else {
    if (d !== need) throw RangeError('Unexpected parent payload');
    for (let i = 9; i < 15; i++) if (p[i] !== 0) throw RangeError('Absent fine metadata');
  }
  function elevations(from, to, lo, hi) {
    for (let i = from; i < to; i++) if (!Number.isFinite(p[i]) || p[i] < lo || p[i] > hi) {
      throw RangeError('Elevation outside declared envelope');
    }
  }
  function descriptor(offset) {
    if (!integer(offset, need, p.length - 40)) throw RangeError('Point descriptor offset');
    for (let i = offset; i < offset + 40; i++) if (!Number.isFinite(p[i])) throw RangeError('Nonfinite point descriptor');
    const w = p[offset + 11], h = p[offset + 15], parentBound = p[offset + 3];
    if (!integer(w, 3, 1025) || !integer(h, 3, 1025)
        || p[offset] !== 1 || p[offset + 1] !== 0 || p[offset + 2] !== offset + 40
        || parentBound < 1 || parentBound > bound || p[offset + 32] !== 1 || p[offset + 33] !== 3855
        || p[offset + 34] !== 0 || p[offset + 35] !== 0 || p[offset + 36] <= 0) {
      throw RangeError('Point descriptor/payload contract');
    }
    const end = offset + 40 + w * h, lo = p[offset + 26], hi = p[offset + 27];
    if (end > p.length || lo < minimum || hi > maximum || hi < lo) throw RangeError('Point payload extent/envelope');
    elevations(offset + 40, end, lo, hi);
    return { width: w, height: h, end, parentBound };
  }
  const actor = descriptor(d), c = p[d + 37];
  if (c !== actor.end || !integer(p[d + 38], 1, 64) || p[d + 39] < actor.parentBound || p[d + 39] > bound) {
    throw RangeError('Actor/camera link, moat or combined bound');
  }
  const camera = descriptor(c);
  if (camera.end !== p.length || camera.parentBound !== actor.parentBound
      || p[c + 37] !== 0 || p[c + 38] !== 0 || p[c + 39] !== 0) {
    throw RangeError('Camera link/reserved metadata or exact logical length');
  }
  elevations(16, d, minimum, maximum);
  return Object.freeze({ kind: 'point-pair-v3-v4/parent-v1', version: 4, pointCount: 2,
    width, height, hasFine, pointWidth: actor.width, pointHeight: actor.height,
    cameraPointWidth: camera.width, cameraPointHeight: camera.height,
    descriptorOffset: d, cameraDescriptorOffset: c, floatCount: p.length });
}

/** Exact logical v1 admission, including optional primary fine data. Schema
 * validation does not transfer byte ownership or certify publication/bounds.
 */
export function assertRegionalReliefPacket(packet){
  if(!(packet instanceof Float32Array)||packet.length<24
      ||typeof SharedArrayBuffer!=='undefined'&&packet.buffer instanceof SharedArrayBuffer)
    throw TypeError('Owned regional relief packet required');
  const p=packet,w=p[2],h=p[3],need=16+w*h;
  if(p[0]!==1||p[1]!==1||!Number.isInteger(w)||!Number.isInteger(h)
      ||w<2||w>4320||h<2||h>2160||w!==2*h||p[15]!==0)
    throw RangeError('Regional v1 header');
  if(![...p.subarray(4,9)].every(Number.isFinite)||p[4]<-12000||p[5]>10000||p[5]<p[4]
      ||p[6]<1||p[6]>10000||p[7]<p[4]||p[7]>p[5]||p[8]<p[4]||p[8]>p[5])
    throw RangeError('Regional elevation bounds');
  if(p[9]===0){
    if(p.length!==need||p.subarray(9,16).some(v=>v!==0))throw RangeError('Regional overview extent');
  }else if(p[9]!==need||p[10]!==602||!Number.isInteger(p[11])||p[11]<0||p[11]>=72
      ||!Number.isInteger(p[12])||p[12]<1||p[12]>33||p[13]!==.5||p[14]!==10800
      ||p.length!==need+602*602)throw RangeError('Regional primary fine extent');
  for(let i=16;i<p.length;i++)if(!Number.isFinite(p[i])||p[i]<p[4]||p[i]>p[5])
    throw RangeError('Regional payload elevation');
  return Object.freeze({version:1,hasFine:p[9]!==0,width:w,height:h});
}

export function selectReliefSourceCapability(packet, { pointPair = false, adaptive = false } = {}) {
  if (typeof pointPair !== 'boolean' || typeof adaptive !== 'boolean' || pointPair && adaptive) {
    throw TypeError('Boolean, nonconflicting relief source capability options required');
  }
  try {
    if(packet?.[0]===1){
      if(adaptive){
        const regional=assertRegionalReliefPacket(packet);
        return regional.hasFine?'regional-v1':'overview-v1';
      }
      assertOverviewReliefPacket(packet);return 'overview-v1';
    }
    if(pointPair && (packet?.[0]===3 || packet?.[0]===4)) {
      assertPointPairReliefPacket(packet);return 'point-pair-v3-v4';
    }
    if(adaptive && packet?.[0]===4) {
      assertPointPairReliefPacket(packet);return 'point-pair-v3-v4';
    }
    if(packet?.[0]===3){assertSinglePointReliefPacket(packet);return 'single-point-v3';}
  } catch(error) {
    if(!(error instanceof TypeError||error instanceof RangeError)) throw error;
  }
  return 'full';
}
