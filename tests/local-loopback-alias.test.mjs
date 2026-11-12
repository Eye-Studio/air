import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import {once} from 'node:events';
import {createLocalLoopbackAlias as create} from '../tools/local-loopback-alias.mjs';

async function listen(server){server.listen(0,'127.0.0.1');await once(server,'listening');return server.address().port;}
const close=server=>new Promise(resolve=>server.close(resolve));
function fixture(port,extra={}){return create({upstreamHost:'192.0.2.1',upstreamPort:port,port:0,hosts:['127.0.0.1'],
  connect:options=>net.createConnection({...options,host:'127.0.0.1'}),...extra});}

test('opaque protocol bytes roundtrip, shutdown closes both sides',async()=>{
  const peers=new Set(),server=net.createServer(socket=>{peers.add(socket);socket.on('close',()=>peers.delete(socket));socket.pipe(socket);});
  const upstreamPort=await listen(server),relay=fixture(upstreamPort);
  try{
    const status=await relay.start();assert.equal(status.addresses[0].address,'127.0.0.1');
    const client=net.createConnection(status.port,'127.0.0.1');await once(client,'connect');
    const bytes=Buffer.from([22,3,3,0,9,0,255,13,10,128,1,2,3,4]);
    const received=[];const done=new Promise(resolve=>client.on('data',part=>{received.push(part);if(Buffer.concat(received).length===bytes.length)resolve();}));
    client.write(bytes);await done;assert.deepEqual(Buffer.concat(received),bytes);
    const ended=once(client,'close');await relay.close();await ended;
    assert.equal(relay.status().connections,0);assert.equal(relay.status().state,'closed');
  }finally{await relay.close();for(const peer of peers)peer.destroy();await close(server);}
});

test('refused upstream closes client and releases connection',async()=>{
  const server=net.createServer(),unused=await listen(server);await close(server);
  const relay=fixture(unused);
  try{const status=await relay.start(),client=net.createConnection(status.port,'127.0.0.1');
    client.on('error',()=>{});await once(client,'close');assert.equal(relay.status().connections,0);
  }finally{await relay.close();}
});

test('invalid public binds and recursive upstreams reject',()=>{
  for(const upstreamHost of ['127.0.0.1','127.2.3.4','::1','0:0:0:0:0:0:0:1','::ffff:127.0.0.1','::ffff:7f00:1','localhost','0.0.0.0','::','0:0:0:0:0:0:0:0'])
    assert.throws(()=>create({upstreamHost,upstreamPort:4173}));
  assert.throws(()=>create({upstreamHost:'192.168.2.80',upstreamPort:4173,hosts:['0.0.0.0']}));
});

test('TCP half-close preserves delayed upstream response',async()=>{
  const server=net.createServer({allowHalfOpen:true},socket=>{
    const chunks=[];socket.on('data',b=>chunks.push(b));socket.on('end',()=>socket.end(Buffer.concat(chunks)));
  });
  const relay=fixture(await listen(server));
  try{
    const {port}=await relay.start(),client=net.createConnection(port,'127.0.0.1');
    const received=[];client.on('data',b=>received.push(b));const ended=once(client,'close');
    client.end(Buffer.from('opaque half close'));await ended;
    assert.equal(Buffer.concat(received).toString(),'opaque half close');
  }finally{await relay.close();await close(server);}
});

test('partial startup failure and repeated shutdown release listeners',async()=>{
  const blocker=net.createServer(),port=await listen(blocker);
  const relay=create({upstreamHost:'192.0.2.1',upstreamPort:4173,port,hosts:['::1','127.0.0.1']});
  try{await assert.rejects(relay.start());assert.equal(relay.status().addresses.length,0);
    await Promise.all([relay.close(),relay.close()]);assert.equal(relay.status().state,'closed');
  }finally{await relay.close();await close(blocker);}
});
