import net from 'node:net';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

function port(value,zero=false){if(!Number.isInteger(value)||value<(zero?0:1)||value>65535)throw RangeError('Invalid TCP port');return value;}
function loopback(host){
  const text=net.isIP(host)===6?new URL('http://['+host+']/').hostname.slice(1,-1):host.toLowerCase();
  return text==='localhost'||text==='::1'||text.startsWith('127.')||/^::ffff:(?:127\.|7f[0-9a-f]{2}:)/.test(text);
}

/** TLS-transparent byte relay. No HTTP/TLS interpretation or certificate policy. */
export function createLocalLoopbackAlias({upstreamHost,upstreamPort,port:listenPort=4173,
  hosts=['127.0.0.1','::1'],maxConnections=128,idleTimeoutMs=30000,connectTimeoutMs=5000,
  // Tests can target an ephemeral loopback fixture only by supplying a connector.
  connect=options=>net.createConnection(options)}={}){
  if(typeof upstreamHost!=='string'||!net.isIP(upstreamHost)||loopback(upstreamHost)
    ||upstreamHost==='0.0.0.0'||(net.isIP(upstreamHost)===6&&new URL('http://['+upstreamHost+']/').hostname==='[::]'))throw TypeError('Non-loopback explicit upstream IP required');
  port(upstreamPort);port(listenPort,true);
  if(!Array.isArray(hosts)||!hosts.length||new Set(hosts).size!==hosts.length
    ||hosts.some(host=>host!=='127.0.0.1'&&host!=='::1'))throw TypeError('Only explicit loopback listeners allowed');
  for(const value of [maxConnections,idleTimeoutMs,connectTimeoutMs])
    if(!Number.isSafeInteger(value)||value<1||value>2147483647)throw RangeError('Positive bounded limits required');
  if(typeof connect!=='function')throw TypeError('TCP connector required');
  const bindHosts=[...hosts],listeners=[],pairs=new Set();
  let state='idle',startPromise,closePromise,actualPort=listenPort,lastError=null;
  function accept(client){
    if(state!=='listening'||pairs.size>=maxConnections){client.destroy();return;}
    client.pause();
    const pair={client,upstream:null,timer:null};pairs.add(pair);
    const cleanup=()=>{clearTimeout(pair.timer);pairs.delete(pair);client.destroy();pair.upstream?.destroy();};
    client.on('error',cleanup);client.on('close',cleanup);client.setTimeout(idleTimeoutMs,cleanup);
    try{
      const upstream=pair.upstream=connect({host:upstreamHost,port:upstreamPort,allowHalfOpen:true});
      upstream.on('error',cleanup);upstream.on('close',cleanup);upstream.setTimeout(idleTimeoutMs,cleanup);
      pair.timer=setTimeout(cleanup,connectTimeoutMs);
      upstream.once('connect',()=>{
        clearTimeout(pair.timer);
        if(client.destroyed||!pairs.has(pair)){cleanup();return;}
        client.pipe(upstream);upstream.pipe(client);client.resume();
      });
    }catch{cleanup();}
  }
  async function stopListeners(){
    for(const pair of pairs){clearTimeout(pair.timer);pair.client.destroy();pair.upstream?.destroy();}
    pairs.clear();
    await Promise.all(listeners.map(server=>new Promise(resolveClose=>server.close(()=>resolveClose()))));
  }
  return {
    start(){
      if(state!=='idle')throw Error('Relay starts exactly once');state='starting';
      startPromise=(async()=>{
        try{
          for(const host of bindHosts){
            if(state!=='starting')throw Error('Relay startup cancelled');
            const server=net.createServer({allowHalfOpen:true},accept);listeners.push(server);
            server.on('error',error=>{lastError=error.message;if(state==='listening')void this.close();});
            await new Promise((resolveListen,reject)=>{
              server.once('error',reject);server.listen({host,port:actualPort,ipv6Only:host==='::1'},()=>{
                server.removeListener('error',reject);actualPort=server.address().port;resolveListen();
              });
            });
          }
          if(state!=='starting')throw Error('Relay startup cancelled');
          state='listening';return this.status();
        }catch(error){lastError=error.message;state='failed';await stopListeners();throw error;}
      })();return startPromise;
    },
    close(){
      if(closePromise)return closePromise;
      state='closing';
      closePromise=(async()=>{await startPromise?.catch(()=>{});await stopListeners();state='closed';})();
      return closePromise;
    },
    status(){return {state,connections:pairs.size,port:actualPort,lastError,
      addresses:listeners.filter(s=>s.listening).map(s=>({...s.address()}))};},
  };
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const [upstreamHost,rawPort,...extra]=process.argv.slice(2);
  if(!upstreamHost||!rawPort||extra.length)throw Error('Usage: node tools/local-loopback-alias.mjs UPSTREAM_IP PORT');
  const number=Number(rawPort);
  const relay=createLocalLoopbackAlias({upstreamHost,upstreamPort:number,port:number});
  for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>void relay.close());
  console.log(JSON.stringify(await relay.start()));
}
