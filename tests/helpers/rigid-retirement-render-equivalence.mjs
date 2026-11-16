import assert from 'node:assert/strict';
const normalize=source=>source.replaceAll('\r\n','\n');
function once(source,before,after){
  assert.equal(source.split(before).length,2,'Unique reviewed retirement anchor required');
  return source.replace(before,after);
}
function between(source,start,end){
  assert.equal(source.split(start).length,2,'Unique render start required');
  assert.equal(source.split(end).length,2,'Unique render end required');
  const a=source.indexOf(start),b=source.indexOf(end);
  assert.ok(b>a,'Ordered render anchors required');return source.slice(a,b);
}

// Historical GPU evidence remains historical. Compare actual setup/draw source,
// excluding only the independently unit-tested mesh-retirement lifecycle.
export function assertRigidRetirementRenderEquivalent(historical,current){
  historical=normalize(historical);current=normalize(current);
  const map='  const meshes=new Map(),',upload='    upload(mesh,colorView,sampler){',
    encode='    encode(encoder,handle,',dispose='    dispose(){';
  for(const source of [historical,current]) assert.equal(source.split(map).length,2,'Unique mesh ownership boundary required');
  assert.equal(current.slice(0,current.indexOf(map)),historical.slice(0,historical.indexOf(map)),
    'Pipeline/shader/layout setup changed independently of retirement');
  assert.equal(between(current,upload,encode),between(historical,upload,encode),'Upload body changed');
  assert.equal(between(current,encode,dispose),between(historical,encode,dispose),'Encode body changed');
  let lifecycle=between(current,map,upload);
  lifecycle=once(lifecycle,'const meshes=new Map(),retired=new Set(),slots=[];', 'const meshes=new Map(),slots=[];');
  lifecycle=once(lifecycle,'  const releaseRetired=mesh=>{if(retired.delete(mesh))mesh.buffers.forEach(b=>b.destroy());};\n','');
  lifecycle=once(lifecycle,`    // Detach synchronously; this API is NOT a GPU fence. Before release(), the
    // caller MUST fence submitted users and discard every unsubmitted user,
    // including previously borrowed shadowGeometry buffers. Never submit those
    // discarded commands later. Material views/samplers remain caller-owned.
    // Pass disposal also owns unreleased retirees and needs the caller's fence.
    retire(handle){
      alive();const mesh=meshes.get(handle);if(!mesh)throw Error('Unknown rigid Pro mesh');
      meshes.delete(handle);retired.add(mesh);
      return Object.freeze({release(){releaseRetired(mesh);}});
    },
`,'');
  assert.equal(lifecycle,between(historical,map,upload),'Unexpected non-retirement handle behavior changed');
}

export function terrainPrimaryRenderSourceWithoutRetirement(source){
  source=normalize(source);
  source=once(source,"  if(![anchor,...axes].every(v=>v.every(Number.isFinite)))throw TypeError('Finite terrain primary frame required');\n",'');
  const body=between(source,'    signal?.throwIfAborted();\n    const layer = createStaticWorldLayer(', '  } catch(error) {');
  source=once(source,body,body.split('\n').map(line=>line.startsWith('  ')?line.slice(2):line).join('\n'));
  source=once(source,`  const handle = await rhi.uploadPrimaryMesh({ ...patch.mesh, uvs }, { colorURL, repeatTexture, planetMaterial: true });
  try {
`, `  const handle = await rhi.uploadPrimaryMesh({ ...patch.mesh, uvs }, { colorURL, repeatTexture, planetMaterial: true });
`);
  return once(source,`  } catch(error) {
    try {
      if(typeof rhi.releasePrimaryMesh!=='function')throw Error('RHI primary mesh retirement unavailable');
      await rhi.releasePrimaryMesh(handle);
    } catch(retirementError) {
      throw new AggregateError([error,retirementError],'Terrain primary setup failed before mesh retirement');
    }
    throw error;
  }
`,'');
}
