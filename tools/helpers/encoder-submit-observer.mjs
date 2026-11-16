/** QA observation only. Records successful queue.submit for command buffers
 * produced by observed encoders; never submits, retries or owns GPU objects. */
export function createEncoderSubmitObserver(){
  const finished=new WeakMap(),submitted=new WeakSet(),devices=new WeakMap();
  const marker=Symbol('QA encoder submission identity');
  return Object.freeze({
    wasSubmitted:encoder=>submitted.has(encoder?.[marker]),
    wrap(device){
      if(devices.has(device))return devices.get(device);
      const queue=new Proxy(device.queue,{get(target,key){
        if(key==='submit')return buffers=>{
          const list=Array.from(buffers),result=target.submit(list);
          for(const buffer of list){const token=finished.get(buffer);if(token)submitted.add(token);}
          return result;
        };
        const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;
      }});
      const proxy=new Proxy(device,{get(target,key){
        if(key==='queue')return queue;
        if(key==='createCommandEncoder')return descriptor=>{
          const original=target.createCommandEncoder(descriptor);
          const token={};
          const encoder=new Proxy(original,{get(object,name){
            if(name===marker)return token;
            if(name==='finish')return options=>{const buffer=object.finish(options);finished.set(buffer,token);return buffer;};
            const value=Reflect.get(object,name,object);return typeof value==='function'?value.bind(object):value;
          }});return encoder;
        };
        const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;
      }});devices.set(device,proxy);return proxy;
    }
  });
}
