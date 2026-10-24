function radiusValue(radius){
  if(typeof radius!=='number'||!Number.isFinite(radius)||radius!==0&&radius<512||!Number.isFinite(Math.fround(radius)))
    throw RangeError('cascade chart radius');
  return Math.fround(radius);
}
/** CPU f64 height of the fixed tangent-chart sphere, without R-root cancellation. */
export function spectralCascadeCapHeight(x,z,radius){
  radius=radiusValue(radius);
  if(![x,z].every(v=>typeof v==='number'&&Number.isFinite(v)))throw RangeError('cascade chart coordinates');
  if(radius===0)return 0;
  const ratio=(x/radius)**2+(z/radius)**2;
  if(!(ratio<1))throw RangeError('cascade chart outside cap');
  return -((x/radius)*x+(z/radius)*z)/(1+Math.sqrt(1-ratio));
}

/** Translation in a FIXED tangent basis. No rotation or reassignment of phases. */
export function createSpectralCascadeChart({origin=[0,0,0],radius=0}={}){
  radius=radiusValue(radius);
  if(!Array.isArray(origin)||origin.length!==3||!origin.every(v=>typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<=2**40))
    throw RangeError('cascade geometry origin');
  const [x,y,z]=origin;
  let cap=[0,0,1,-y];
  if(radius>0){
    const sx=x/radius,sz=z/radius,root=Math.sqrt(1-sx*sx-sz*sz);
    if(!(root>=1/16))throw RangeError('cascade chart ill-conditioned cap');
    cap=[sx,sz,root,spectralCascadeCapHeight(x,z,radius)-y];
  }
  if(Math.abs(cap[3])>4096)throw RangeError('cascade chart origin too far from water');
  const packed=cap.map(value=>{const f=Math.fround(value);return f===0?0:f;});
  return Object.freeze({origin:Object.freeze(origin.slice()),cap:Object.freeze(packed),radius});
}
