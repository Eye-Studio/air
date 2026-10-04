import http from 'node:http';
import {mkdir,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {decodeGlassOpticalSnapshot} from '../engine/water/optical-snapshot.mjs';

const directory=fileURLToPath(new URL('../.air-agents/optical-snapshots/',import.meta.url));
await mkdir(directory,{recursive:true});
const origins=new Set(['http://127.0.0.1:4176']);
const server=http.createServer(async(req,res)=>{
  if(req.url!=='/optical-snapshot'||!origins.has(req.headers.origin)){res.writeHead(403);res.end();return;}
  res.setHeader('Access-Control-Allow-Origin',req.headers.origin);
  res.setHeader('Vary','Origin');res.setHeader('Cache-Control','no-store');
  if(req.method==='OPTIONS'){
    res.setHeader('Access-Control-Allow-Methods','POST');
    res.setHeader('Access-Control-Allow-Headers','Content-Type');res.writeHead(204);res.end();return;
  }
  if(req.method!=='POST'){res.writeHead(405);res.end();return;}
  try{
    const chunks=[];let size=0;
    for await(const chunk of req){size+=chunk.length;if(size>66*1024*1024)throw Error('snapshot upload exceeds bound');chunks.push(chunk);}
    const bytes=Buffer.concat(chunks);const {header}=decodeGlassOpticalSnapshot(bytes);
    const shaderHash=createHash('sha256').update(header.shader).digest('hex');
    if(shaderHash!==header.shaderHash)throw Error('snapshot shader hash mismatch');
    const hash=createHash('sha256').update(bytes).digest('hex'),filename=`${hash}.bin`;
    try{await writeFile(`${directory}/${filename}`,bytes,{flag:'wx'});}catch(error){if(error.code!=='EEXIST')throw error;}
    res.setHeader('Content-Type','application/json');res.end(JSON.stringify({hash,filename,bytes:size,frame:header.frame}));
    console.log(JSON.stringify({saved:filename,bytes:size,frame:header.frame}));
  }catch(error){res.writeHead(400,{'Content-Type':'application/json'});res.end(JSON.stringify({error:error.message}));}
});
server.requestTimeout=30000;server.headersTimeout=10000;
server.listen(4177,'127.0.0.1',()=>console.log('Optical snapshot receiver on127.0.0.1:4177'));
