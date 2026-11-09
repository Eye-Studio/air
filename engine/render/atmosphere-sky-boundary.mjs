/** Clear-air single-scatter boundary estimate, shared by raster hosts.
 * This is NOT occluded hemispherical sky GI or multiple scattering. */
export function estimateAtmosphereSkyBoundary({sunDirection,up,sunIntensity=0,enableSun=false,
 enableAtmosphere=false,density=1,height=0}={}){
 const vec=v=>Array.isArray(v)?v:['x','y','z'].map(k=>v?.[k]);
 const sun=vec(sunDirection),normal=vec(up);
 if(sun.length!==3||normal.length!==3||![...sun,...normal,sunIntensity,density,height].every(Number.isFinite)
  ||sunIntensity<0||density<0||typeof enableSun!=='boolean'||typeof enableAtmosphere!=='boolean')throw TypeError('Finite atmospheric boundary inputs required');
 const sl=Math.hypot(...sun),nl=Math.hypot(...normal);if(!(sl>1e-12&&nl>1e-12))throw RangeError('Nonzero atmosphere directions required');
 const altitude=sun.reduce((s,v,i)=>s+v*normal[i]/sl/nl,0);
 const x=Math.max(0,Math.min(1,(altitude+.1)/.14)),daylight=x*x*(3-2*x);
 if(!enableSun||!enableAtmosphere||sunIntensity===0||density===0||daylight===0)return Object.freeze([0,0,0]);
 const column=8500*density*Math.exp(-Math.max(0,height)/8500)/Math.max(altitude,.04);
 // Isotropic boundary radiance: same estimate as localFogScatter's sky source.
 return Object.freeze([10.802e-6,18.558e-6,38.100e-6].map(beta=>sunIntensity*.03*(-Math.expm1(-beta*column))*daylight));
}
export const skyBoundaryLuminance=rgb=>rgb[0]*.299+rgb[1]*.587+rgb[2]*.114;
