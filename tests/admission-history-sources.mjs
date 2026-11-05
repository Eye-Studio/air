export const POST_CONTROL_SHA256 = '653ca3873010a5ebe2680e4486294265210dcf9305ff9592b993887bd025c4bd';
export const COMPOSE_CONTROL_SHA256 = '11162a6192f47d13926a38bdaba8851ddf237bed641f85ae2fad44dd61df8931';
const guard = 'if (post.fgMode > 1.5 && post.resetAccum < 0.5) {';
const advanced = `  // Generated presentation does not repair real-frame correspondence.
  if(all(id.xy==vec2u(0u))) {
    if(admission.rejected!=0u) {admission.previousRejected=1u;}
    else if(admission.generatedBits==0u) {admission.previousRejected=0u;}
  }`;
function replaceOnce(source, from, to) {
  if (typeof source !== 'string' || source.split(from).length !== 2) throw Error('Recovery control source drift');
  return source.replace(from, to);
}
export function admissionHistoryControls(post, compose) {
  return {
    post: replaceOnce(post, guard, 'if (post.fgMode > 1.5) {'),
    compose: replaceOnce(replaceOnce(compose,
      'struct Admission {rejected:u32,previousRejected:u32,generatedBits:u32,reserved:u32}',
      'struct Admission {rejected:u32,previousRejected:u32}'), advanced,
      '  if(all(id.xy==vec2u(0u))) {admission.previousRejected=admission.rejected;}'),
  };
}
