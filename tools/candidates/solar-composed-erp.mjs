import {applyBlendERPDirectionalSource} from './blend-erp-directional.mjs';
import {applySolarParentERPSource} from './solar-parent-erp.mjs';

// Tools-only composition: published blend algebra with the separately checked
// all-direction parent envelope. No unconditional admission, changed field,
// solver tolerances or default renderer installation. Empirical f32 margins
// still require actual root/image/cost gates; source composition is not proof.
export function applySolarComposedERPSource(source,range){
 const blend=applyBlendERPDirectionalSource(source,range);
 const parent=applySolarParentERPSource(source,range);
 const target=range(blend,'parentERPDirectionalTrace'),replacement=range(parent,'parentERPDirectionalTrace');
 if(!target||!replacement||blend.slice(target.start,target.end)!==target.text
  ||parent.slice(replacement.start,replacement.end)!==replacement.text)throw Error('Solar composed helper range drift');
 return blend.slice(0,target.start)+replacement.text+blend.slice(target.end);
}
