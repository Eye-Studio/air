// Diagnostic captured-frame instrumentation. Never imported by the game renderer.
export const CHARACTER_QUERY_CHANNELS = Object.freeze([
  'bvhQueries','bvhNodeVisits','bvhLeafTests','bvhAcceptedHits',
  'bvhEarlyStops','shadowBooleanCalls','shadowDistanceCalls',
]);
const ENTRY='@compute @workgroup_size(8, 8)\nfn specularMain(@builtin(global_invocation_id) gid: vec3u) {';
const PINS={specularLighting:[75830,3568148428],specularSolarLighting:[92735,2782957533]};
const fnv=source=>{let h=2166136261;for(let i=0;i<source.length;i++)h=Math.imul(h^source.charCodeAt(i),16777619)>>>0;return h;};
export function instrumentCharacterSpecularQueries(source,{width,height,stageId}={}) {
  if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<1||height<1||width*height>2**21)throw Error('Bounded full-target extent required');
  const pin=PINS[stageId];
  if(typeof source!=='string'||!pin||source.length!==pin[0]||fnv(source)!==pin[1])throw Error('Actual frame186 character lighting source required');
  if(source.split(ENTRY).length!==2||source.match(/@compute\b/g)?.length!==1||/@group\s*\(\s*3\s*\)/.test(source)||/\bairQuery/.test(source))throw Error('Original counter-free entry required');
  const start=name=>{
    const found=[...source.matchAll(new RegExp(`\\bfn ${name}\\([^{}]*\\)\\s*(?:->\\s*[^{}]+)?\\{`,'g'))];
    if(found.length!==1)throw Error('Unique captured function required: '+name);
    return found[0].index+found[0][0].length;
  };
  const insertions=[{at:start('characterBvhQuery'),text:'\n  airQueryIncrement(0u);'},
    {at:start('characterShadowBlocked'),text:'\n  airQueryIncrement(5u);'},
    {at:start('characterShadowHitDistance'),text:'\n  airQueryIncrement(6u);'}];
  const a=start('characterBvhQuery'),b=source.indexOf('\nfn characterBvhHit(',a),body=source.slice(a,b);
  if(b<0)throw Error('BVH query closure missing');
  for(const [needle,channel] of [
    ['if (node >= nodes) { break; }',1],['if (tri >= 0) {',2],
    ['if (hit.x > 0.0 && hit.x < best) {',3],
  ]) {
    if(body.split(needle).length!==2)throw Error('BVH count site drift');
    insertions.push({at:a+body.indexOf(needle)+needle.length,text:`\n      airQueryIncrement(${channel}u);`});
  }
  const stop='if (stopOnHit) { return hit.x; }';
  if(body.split(stop).length!==2)throw Error('BVH early-stop site drift');
  // Inject inside the original branch; do not count nearest-hit updates as stops.
  insertions.push({at:a+body.indexOf(stop)+'if (stopOnHit) {'.length,text:' airQueryIncrement(4u);'});
  let code=source;
  for(const {at,text}of insertions.sort((a,b)=>b.at-a.at))code=code.slice(0,at)+text+code.slice(at);
  code=code.replace(ENTRY,'fn airQueryOriginalMain(gid: vec3u) {');
  code=`struct AirQueryRecord { words: array<u32, 8>, }
@group(3) @binding(0) var<storage, read_write> airQueryRecords: array<AirQueryRecord>;
var<private> airQueryCounts: array<u32, 7>;
fn airQueryIncrement(channel: u32) {
  if (airQueryCounts[channel] != 0xffffffffu) { airQueryCounts[channel] += 1u; }
}
`+code+`
@compute @workgroup_size(8, 8)
fn specularMain(@builtin(global_invocation_id) gid: vec3u) {
  airQueryCounts = array<u32, 7>(0u,0u,0u,0u,0u,0u,0u);
  let pixel = glassTilePixel(gid);
  let dims = textureDimensions(gbufHit0);
  if (gid.z != 0u || gid.x >= glassTile.extent.x || gid.y >= glassTile.extent.y
    || u32(pixel.x) >= dims.x || u32(pixel.y) >= dims.y
    || u32(pixel.x) >= ${width}u || u32(pixel.y) >= ${height}u) { return; }
  airQueryOriginalMain(gid);
  let index = u32(pixel.y) * ${width}u + u32(pixel.x);
  airQueryRecords[index].words = array<u32,8>(0x41515259u,
    airQueryCounts[0],airQueryCounts[1],airQueryCounts[2],airQueryCounts[3],
    airQueryCounts[4],airQueryCounts[5],airQueryCounts[6]);
}
`;
  return {code,wordsPerPixel:8,channels:[...CHARACTER_QUERY_CHANNELS]};
}
