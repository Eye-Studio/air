const fail=(ok,message)=>{if(!ok)throw TypeError('Exact terrain root key: '+message);};
const object=v=>v!==null&&typeof v==='object';
const owned=(a,type)=>Object.prototype.toString.call(a)==='[object '+type+']'
  &&Object.prototype.toString.call(a.buffer)==='[object ArrayBuffer]';
const integer=(n,min,max)=>Number.isSafeInteger(n)&&!Object.is(n,-0)&&n>=min&&n<=max;
const sameBytes=(a,b)=>a.length===b.length&&a.every((n,i)=>n===b[i]);

/** Key-only CPU snapshots. Supply an audited source-derived projection.
 * view is a persistent view-slot object, not a newly allocated frame input.
 * Source/bank/view object identity is opaque: it does not authenticate mutable
 * bindings or current physical resources. No pixel arrays/resources are owned.
 * measure validates and estimates bounded key bytes before an owner's budget
 * admission. capture revalidates, copies privately, and freezes scalar metadata.
 */
export function createExactTerrainRootKeyCapture({projection}={}){
  fail(projection&&typeof projection.pack==='function'&&integer(projection.wordCount,4,256)
    &&Array.isArray(projection.words)&&projection.words.length>0,'source-derived projection required');
  const words=Array.from(projection.words),wordCount=projection.wordCount,pack=projection.pack.bind(projection),snapshots=new WeakMap();
  fail(words.every((n,i)=>integer(n,0,wordCount-1)&&(i===0||words[i-1]<n)),'ordered unique projection words');
  function measure(context){
    fail(context&&object(context.source)&&object(context.shaderBank)&&object(context.view),'opaque source/bank/view identities');
    fail(integer(context.sourceGeneration,1,Number.MAX_SAFE_INTEGER),'exact source generation');
    const {width,height,viewport,eye,uniforms,sourceFrames}=context;
    fail(integer(width,1,4096)&&integer(height,1,4096)&&integer(eye,0,3),'dimensions and eye');
    fail(Array.isArray(viewport)&&viewport.length===4&&Array.from(viewport).every(n=>Number.isSafeInteger(n)&&!Object.is(n,-0))
      &&viewport[0]>=0&&viewport[1]>=0&&viewport[2]>0&&viewport[3]>0
      &&viewport[0]+viewport[2]<=width&&viewport[1]+viewport[3]<=height,'exact viewport');
    fail(owned(uniforms,'Float32Array')&&uniforms.length===wordCount&&uniforms.every(Number.isFinite),'finite exact F32 frame, no coercion');
    fail(owned(sourceFrames,'Float32Array')&&integer(sourceFrames.length,1,256)&&sourceFrames.every(Number.isFinite),'finite physical source-frame words');
    for(const [name,limit]of [['sourceKey',4096],['rayKey',4096],['samplePhase',256]])
      fail(owned(context[name],'Uint8Array')&&integer(context[name].length,1,limit),'bounded owned '+name);
    return Object.freeze({count:viewport[2]*viewport[3],bytes:36+words.length*4+sourceFrames.byteLength
      +context.sourceKey.length+context.rayKey.length+context.samplePhase.length});
  }
  return Object.freeze({
    projection:Object.freeze({words:Object.freeze(words.slice()),wordCount}),
    measure,
    capture(context){
      const {count,bytes}=measure(context),selected=pack(context.uniforms),raw=new Uint32Array(context.uniforms.buffer,context.uniforms.byteOffset,wordCount);
      fail(owned(selected,'Uint32Array')&&selected.length===words.length
        &&selected.every((n,i)=>n===raw[words[i]]),'projection must preserve exact selected F32 bits');
      const key=Object.freeze({source:context.source,shaderBank:context.shaderBank,view:context.view,sourceGeneration:context.sourceGeneration,
        width:context.width,height:context.height,eye:context.eye,viewport:Object.freeze(context.viewport.slice()),count,bytes});
      snapshots.set(key,{frame:Uint32Array.from(selected),
        sourceFrames:new Uint8Array(new Uint8Array(context.sourceFrames.buffer,context.sourceFrames.byteOffset,context.sourceFrames.byteLength)),
        sourceKey:Uint8Array.from(context.sourceKey),rayKey:Uint8Array.from(context.rayKey),samplePhase:Uint8Array.from(context.samplePhase)});
      return key;
    },
    equals(a,b){
      if(!object(a)||!object(b)||!snapshots.has(a)||!snapshots.has(b))return false;
      const x=snapshots.get(a),y=snapshots.get(b);
      return ['source','shaderBank','view','sourceGeneration','width','height','eye'].every(k=>a[k]===b[k])
        &&sameBytes(a.viewport,b.viewport)&&['frame','sourceFrames','sourceKey','rayKey','samplePhase'].every(k=>sameBytes(x[k],y[k]));
    },
    // Copy for a future small GPU metadata upload; never exposes private storage.
    projectedWords(key){fail(object(key)&&snapshots.has(key),'known captured key');return Uint32Array.from(snapshots.get(key).frame);}
  });
}
