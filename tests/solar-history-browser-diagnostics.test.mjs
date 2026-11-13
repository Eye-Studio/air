import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
test('local trial diagnostics stay bound to their renderer and have scoped teardown',()=>{
 const source=readFileSync(new URL('../env/browser/app.js',import.meta.url),'utf8');
 const start=source.indexOf('  if(solarHistoryRequested){'),end=source.indexOf('  if (progressiveCore)',start);
 assert.ok(start>0&&end>start);
 const scope={},session={status:()=>({ready:true})};
 const window={EngineSolarHistorySession:{create:()=>session}};
 const rhi={getAtmosphereSolarHistorySubmissionStatus:()=>({pending:false}),getAtmosphereSolarHistoryCounters:()=>({committed:12,reused:1})};
 const make=new Function('rhi','window','scope','solarRendererSessions',
  `let solarHistorySession=null;const solarHistoryRequested=true;${source.slice(start,end)}return ()=>{rhi=null;};`);
 const swap=make(rhi,window,scope,new WeakMap());swap();
 assert.equal(window.__airSolarHistoryTrialQA.scope,scope);
 assert.deepEqual(window.__airSolarHistoryTrialQA.getStatus(),{session:{ready:true},submission:{pending:false},counters:{committed:12,reused:1}});
 assert.match(source,/if \(window\.__airSolarHistoryTrialQA\?\.scope === scope\) delete window\.__airSolarHistoryTrialQA/);
});
