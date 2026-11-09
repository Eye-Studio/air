import {createStaticByteLoader} from './static-byte-loader.mjs';

// One budget for models AND textures, not a separate128MiB cache per subsystem.
const bytes=createStaticByteLoader({baseURL:globalThis.document?.baseURI??globalThis.location?.href});
const types={png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp',svg:'image/svg+xml',gif:'image/gif'};
export const browserStaticAssets=Object.freeze({
 load:(url,options)=>bytes.load(url,options),
 async loadBlob(url,options){
  const data=await bytes.load(url,options);options?.signal?.throwIfAborted();
  const extension=String(url).split(/[?#]/)[0].split('.').at(-1).toLowerCase();
  return new Blob([data],{type:types[extension]??'application/octet-stream'});
 },
});
