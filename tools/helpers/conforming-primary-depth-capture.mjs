import assert from 'node:assert/strict';

function copyBytes(value,required){
  const view=ArrayBuffer.isView(value),buffer=view?value.buffer:value;
  assert.equal(Object.prototype.toString.call(buffer),'[object ArrayBuffer]','Owned nonshared mapped bytes required');
  const bytes=new Uint8Array(buffer,view?value.byteOffset:0,view?value.byteLength:buffer.byteLength);
  assert.equal(bytes.byteLength,required,'Exact padded primary byte length required');
  return Buffer.from(bytes);
}

/** QA only: clone mapped bytes synchronously, never retain a mapped alias.
 * The ordinary analyzer and its returned result are passed through unchanged. */
export function createConformingPrimaryDepthCapture({width=512,height=320}={}){
  assert.ok([width,height].every(n=>Number.isInteger(n)&&n>0&&n<=4096),'Bounded primary extent required');
  const row0=Math.ceil(width*16/256)*256,row2=Math.ceil(width*8/256)*256;
  assert.ok((row0+2*row2)*height<=64*1024*1024,'Bounded primary copy bytes required');
  let host=null,original=null,replacement=null,armed=null,failure=null,closed=false;
  const snapshots=new Map();
  return Object.freeze({
    install(window){
      assert.ok(!host&&!closed,'Single open observer installation');
      const api=window?.EnginePrimaryHitStats;
      assert.equal(typeof api?.analyze,'function');assert.equal(typeof api?.getLayout,'function');
      original=api;host=window;
      replacement=Object.freeze({...api,analyze(input){
        if(!armed)return api.analyze.call(api,input);
        const role=armed;armed=null;
        try{
          assert.equal(input.width,width);assert.equal(input.height,height);
          assert.ok(input.hit1!==undefined,'Primary color/flags witness required');
          const layout=api.getLayout(width,height,{includeColor:true});
          assert.equal(layout.hit0.bytesPerRow,row0);assert.equal(layout.hit2.bytesPerRow,row2);
          assert.equal(layout.hit1.bytesPerRow,row2);
          const captured={role,width,height,hit0BytesPerRow:row0,hit2BytesPerRow:row2,
            hit0:copyBytes(input.hit0,row0*height),hit1:copyBytes(input.hit1,row2*height),
            hit2:copyBytes(input.hit2,row2*height)};
          const result=api.analyze.call(api,input);
          snapshots.set(role,Object.freeze(captured));return result;
        }catch(error){failure=error;throw error;}
      }});
      host.EnginePrimaryHitStats=replacement;
      assert.equal(host.EnginePrimaryHitStats,replacement,'Observer installation must be writable');
    },
    arm(role){
      assert.ok(host&&!closed&&!failure&&!armed,'Idle healthy installed observer required');
      assert.equal(role,snapshots.size===0?'canonical':'candidate','Exactly one ordered diagnostic pair');
      assert.ok(!snapshots.has(role),'Duplicate diagnostic role');armed=role;
    },
    take(role){
      assert.ok(!failure&&!armed&&!closed,'Completed healthy diagnostic required');
      assert.ok(snapshots.has(role),'Requested primary capture missing');return snapshots.get(role);
    },
    abort(reason=new Error('Primary diagnostic aborted')){
      // The caller must first await settlement of its GPU readback request.
      assert.ok(!closed,'Open diagnostic observer required');
      failure=reason instanceof Error?reason:new Error(String(reason));armed=null;
    },
    close(){
      if(closed)return;
      assert.ok(!armed,'Cannot close an armed primary capture');
      if(host){assert.equal(host.EnginePrimaryHitStats,replacement,'Observer ownership changed');host.EnginePrimaryHitStats=original;}
      closed=true;
    }
  });
}
