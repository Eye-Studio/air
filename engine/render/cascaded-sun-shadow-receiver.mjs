import { packStaticSunShadowReceiver, disabledSunShadowReceiver } from './static-sun-shadow-receiver.mjs';

export function disabledCascadedSunShadowReceiver() {
  const packet=new Float32Array(56);
  packet.set(disabledSunShadowReceiver());
  for(let i=0;i<4;i++)packet[36+i*5]=1;
  packet[54]=1;packet[55]=8;
  return packet;
}

function sameProjectionFrame(far,near) {
  if(!(near?.matrix instanceof Float32Array)||near.matrix.length!==16||!near.matrix.every(Number.isFinite)
    ||typeof near.enabled!=='boolean')throw TypeError('Finite near shadow frame required');
  for(const m of [far.matrix,near.matrix])
    if(m[3]!==0||m[7]!==0||m[11]!==0||m[15]!==1)throw RangeError('Affine directional shadow matrices required');
  for(const i of [2,6,10,14])if(far.matrix[i]!==near.matrix[i])
    throw RangeError('Near shadow must preserve full far caster Z exactly');
  for(let row=0;row<3;row++){
    const a=[far.matrix[row],far.matrix[4+row],far.matrix[8+row]];
    const b=[near.matrix[row],near.matrix[4+row],near.matrix[8+row]];
    const al=Math.hypot(...a),bl=Math.hypot(...b);
    if(!(al>0&&bl>0)||a.some((v,i)=>Math.abs(v/al-b[i]/bl)>1e-6))
      throw RangeError('Far and near require the same fixed mesh light basis');
  }
}

/** Optional 224B packet: existing 144B prefix, near matrix, near vec4 params.
 * shadow and nearShadow MUST describe the SAME fixed mesh origin/axes and Sun.
 * The shared inputToLocal is packed by the existing F64-subtraction API. Z and
 * basis checks cannot prove origin provenance; caller must not rebase near alone.
 * Null near uses identity+disabled; binding2 still needs a valid inert depth view.
 * Map absence/horizon must be reflected in snapshot enabled flags. No resources
 * are allocated here, and no existing 144B API/layout/default is changed. */
export function packCascadedSunShadowReceiver({shadow,nearShadow=null,anchor,axes,inputOrigin,
  inputOffset=[0,0,0],inputBasis=[[1,0,0],[0,1,0],[0,0,1]],enabled=true,biasMeters=.02,
  nearEnabled=true,nearBiasMeters=biasMeters,pcfBorderTexels=nearShadow?.pcfBorderTexels??1,blendTexels=8}={}) {
  const far=packStaticSunShadowReceiver({shadow,anchor,axes,inputOrigin,inputOffset,inputBasis,enabled,biasMeters});
  if(typeof nearEnabled!=='boolean')throw TypeError('Boolean near enabled required');
  if(!Number.isFinite(nearBiasMeters)||nearBiasMeters<0||nearBiasMeters>1)
    throw RangeError('Near shadow bias must be metres in [0,1]');
  const resolution=nearShadow?.resolution??1024;
  if(!Number.isInteger(resolution)||resolution<16||resolution>1024)
    throw RangeError('Near shadow resolution must be 16..1024');
  if(nearShadow?.pcfBorderTexels!==undefined&&(!Number.isFinite(nearShadow.pcfBorderTexels)
    ||nearShadow.pcfBorderTexels<1||nearShadow.pcfBorderTexels>resolution/8))
    throw RangeError('Finite fitted near PCF border required');
  if(!Number.isFinite(pcfBorderTexels)||pcfBorderTexels<1||pcfBorderTexels>resolution/8
    ||(nearShadow?.pcfBorderTexels!==undefined&&pcfBorderTexels<nearShadow.pcfBorderTexels))
    throw RangeError('Near receiver border must cover the fitted PCF footprint');
  if(!Number.isFinite(blendTexels)||blendTexels<1||blendTexels>1024)
    throw RangeError('Near shadow blend must be 1..1024 texels');
  const packet=disabledCascadedSunShadowReceiver();packet.set(far);
  if(nearShadow!==null){sameProjectionFrame(shadow,nearShadow);packet.set(nearShadow.matrix,36);}
  packet[52]=far[32]&&nearEnabled&&nearShadow?.enabled?1:0;
  packet[53]=nearBiasMeters;packet[54]=pcfBorderTexels;packet[55]=blendTexels;
  return packet;
}
