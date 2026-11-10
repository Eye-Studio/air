import {execFileSync} from 'node:child_process';

const revision=process.argv[2];
if(process.argv.length!==3||!(/^[a-f0-9]{40}$/).test(revision??''))throw Error('Supply one exact Git revision');
// Use the configured Git credential without logging or persisting it.
const credential=execFileSync('git',['credential','fill'],{input:'protocol=https\nhost=github.com\n\n',encoding:'utf8',
  env:{...process.env,GIT_TERMINAL_PROMPT:'0',GCM_INTERACTIVE:'never'}});
const token=credential.split('\n').find(line=>line.startsWith('password='))?.slice(9);
if(!token)throw Error('No stored GitHub credential');
async function get(path){
  const response=await fetch('https://api.github.com/repos/Eye-Studio/air/'+path,{headers:{
    Authorization:'Bearer '+token,Accept:'application/vnd.github+json'},signal:AbortSignal.timeout(30000)});
  if(!response.ok)throw Error('GitHub status '+response.status);
  return response.json();
}
const listing=await get('actions/workflows/deploy.yml/runs?per_page=10&head_sha='+revision);
const run=listing.workflow_runs.find(item=>item.head_sha===revision);
if(!run)console.log(JSON.stringify({found:false,revision}));
else{
  const jobs=await get(`actions/runs/${run.id}/jobs?per_page=100`);
  console.log(JSON.stringify({found:true,revision,id:run.id,status:run.status,conclusion:run.conclusion,url:run.html_url,
    jobs:jobs.jobs.map(job=>({id:job.id,name:job.name,status:job.status,conclusion:job.conclusion,
      steps:job.steps?.map(step=>({name:step.name,status:step.status,conclusion:step.conclusion}))}))},null,2));
}
