const names=['field','components','status'];
const format='air-glass-optical-snapshot-v1';
function validate(header){
  if(header?.format!==format||!Number.isSafeInteger(header.frame)||header.frame<0
    ||!Array.isArray(header.resolution)||header.resolution.length!==2
    ||!header.resolution.every(n=>[96,192,384].includes(n))
    ||!Array.isArray(header.camera)||header.camera.length!==20||!header.camera.every(Number.isFinite)
    ||typeof header.shader!=='string'||!header.shader.length
    ||!/^[a-f0-9]{64}$/.test(header.shaderHash))throw Error('invalid optical snapshot metadata');
  for(const name of names){
    const size=header.sizes?.[name];
    if(!Number.isSafeInteger(size)||size%16!==0||size>64*1024*1024
      ||size<(name==='field'?128:name==='components'?8194*16:32))throw Error('invalid optical snapshot buffer size');
  }
}
export function encodeGlassOpticalSnapshot(metadata,buffers){
  const header={...metadata,format,sizes:Object.fromEntries(names.map(name=>[name,buffers[name]?.byteLength]))};
  validate(header);
  if(names.some(name=>!(buffers[name] instanceof Uint8Array)))throw TypeError('snapshot requires byte buffers');
  const json=new TextEncoder().encode(JSON.stringify(header));
  if(json.length>2*1024*1024)throw Error('optical snapshot header exceeds bound');
  const result=new Uint8Array(4+json.length+names.reduce((n,name)=>n+header.sizes[name],0));
  new DataView(result.buffer).setUint32(0,json.length,true);result.set(json,4);
  let offset=4+json.length;for(const name of names){result.set(buffers[name],offset);offset+=header.sizes[name];}
  return result;
}
/** Validates the binary envelope only; it does not authenticate or execute WGSL. */
export function decodeGlassOpticalSnapshot(bytes){
  if(!(bytes instanceof Uint8Array)||bytes.length<4)throw TypeError('invalid optical snapshot bytes');
  const size=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength).getUint32(0,true);
  if(size>2*1024*1024||4+size>bytes.length)throw Error('invalid optical snapshot header size');
  const header=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(4,4+size)));validate(header);
  if(4+size+names.reduce((n,name)=>n+header.sizes[name],0)!==bytes.length)throw Error('optical snapshot payload length mismatch');
  const buffers={};let offset=4+size;
  for(const name of names){buffers[name]=bytes.subarray(offset,offset+header.sizes[name]);offset+=header.sizes[name];}
  return {header,buffers};
}
