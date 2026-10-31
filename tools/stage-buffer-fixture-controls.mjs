import {mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
const [destination,...extra]=process.argv.slice(2);
if(!destination||extra.length)throw Error('Expected fixture directory');
const dir=resolve(destination);await mkdir(dir,{recursive:true});
const fixtures=[];
for(const omitted of [false,true]){
 const code=`@group(0) @binding(0) var<storage,read_write> result:array<vec4u>;
@compute @workgroup_size(32) fn fixtureControl(@builtin(global_invocation_id) id:vec3u){
 if(id.x>=arrayLength(&result)){return;}
 ${omitted?'if(result[id.x].w!=0u){return;}':''}
 result[id.x]=vec4u(id.x,2u,3u,0x12345678u);
}`;
 const fixture={schema:1,entryPoint:'fixtureControl',code,buffers:[{id:'result',size:64,kind:'storage'}],
  groups:[[{binding:0,buffer:'result'}]],dispatch:[1,1,1],output:'result',outputBytes:64,
  completion:{strideWords:4,offsetWords:3,value:0x12345678}};
 await writeFile(join(dir,omitted?'omitted.json':'positive.json'),JSON.stringify(fixture));
 fixtures.push(fixture);
}
await writeFile(join(dir,'paired-omitted.json'),JSON.stringify({...fixtures[0],comparisonCode:fixtures[1].code}));
