import {admitSkyRadianceField} from '../engine/render/sky-field-admission.mjs';
import {packSkyRadianceFieldInput} from './webgpu-sky-radiance-input.mjs';

// Round domain bounds inward; nearest F32 rounding must not expand qualification.
function inward(value, lower) {
  const floats=new Float32Array([value]), bits=new Uint32Array(floats.buffer);
  if ((lower && floats[0]<value)||(!lower && floats[0]>value)) {
    if (floats[0]===0) bits[0]=lower?1:0x80000001;
    else bits[0]+=(floats[0]>0)===lower?1:-1;
  }
  return floats[0];
}

function snapshot(value, depth=0) {
  if (depth>3) throw TypeError('Sky qualification nesting exceeded');
  if (value===null || ['string','number','boolean'].includes(typeof value)) return value;
  if (!value || typeof value!=='object' || ![Object.prototype,null,Array.prototype].includes(Object.getPrototypeOf(value)))
    throw TypeError('Plain sky qualification data required');
  const properties=Object.getOwnPropertyDescriptors(value), keys=Reflect.ownKeys(properties);
  if (Array.isArray(value)) {
    const size=properties.length?.value;
    if (!Number.isInteger(size)||size>3||keys.length!==size+1) throw TypeError('Dense bounded qualification array required');
    return Object.freeze(Array.from({length:size},(_,i)=>{
      const property=properties[String(i)];
      if (!property||!Object.hasOwn(property,'value')) throw TypeError('Qualification accessors are forbidden');
      return snapshot(property.value,depth+1);
    }));
  }
  if (keys.length>16) throw TypeError('Qualification record budget exceeded');
  return Object.freeze(Object.fromEntries(keys.map(key=>{
    const property=properties[key];
    if (typeof key!=='string'||!property.enumerable||!Object.hasOwn(property,'value')) throw TypeError('Qualification data properties required');
    return [key,snapshot(property.value,depth+1)];
  })));
}

/** Qualification is trusted, tracked world/model data, not a GPU proof created
 * by this packer. Unsupported frames return null BEFORE allocating/baking.
 */
export function createAdmittedSkyInputPacker({capabilities,qualification}) {
  const caps=snapshot(capabilities), domain=snapshot(qualification);
  return (descriptor,renderOrigin,maxDistance,ready) => {
    if (ready!==true) return null;
    const admission=admitSkyRadianceField({descriptor,capabilities:caps,qualification:domain});
    if (!admission.admitted) return null;
    if (!Number.isFinite(maxDistance)||maxDistance<0) throw TypeError('Finite sky radius required');
    const data=packSkyRadianceFieldInput(descriptor,renderOrigin,Math.min(maxDistance,admission.radiusMeters),true);
    data[17]=inward(Math.min(maxDistance,admission.radiusMeters),false);
    data[3]=inward(admission.minSunUp,true); data[7]=inward(admission.maxSunUp,false);
    data[11]=descriptor.atmosphereDensity; data[15]=descriptor.atmosphereThickness;
    data[18]=inward(admission.minUpOffset,true); data[19]=inward(admission.maxUpOffset,false);
    return data;
  };
}
