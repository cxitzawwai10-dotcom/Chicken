import { readFile } from 'node:fs/promises';
const API='https://api.github.com', owner='cxitzawwai10-dotcom', repo='Chicken';
export function replaceBlock(doc,name,body){
 const re=new RegExp('<!-- AUTO-'+name+':START -->[\\\\s\\\\S]*?<!-- AUTO-'+name+':END -->');
 const block='<!-- AUTO-'+name+':START -->\\n'+body+'\\n<!-- AUTO-'+name+':END -->';
 return re.test(doc)?doc.replace(re,block):doc.trimEnd()+'\\n\\n'+block+'\\n';
}
const clean=v=>String(v??'unknown').replace(/[|\\r\\n]/g,' ').trim()||'unknown';
export function statusBlock(commits,now=new Date().toISOString()){
 const first=commits[0];
 return '**Automatically maintained status — do not edit this block.**\\n- Main HEAD: '+first.sha+'\\n- Updated (UTC): '+now+'\\n- Latest commit: '+clean(first.commit.message.split('\\n')[0])+'\\n\\nLast 5 commits on main:\\n'+commits.slice(0,5).map(c=>'- '+c.sha.slice(0,7)+' — '+clean(c.commit.message.split('\\n')[0])).join('\\n');
}
export function updateE2EBlock(doc,run,summary){
 const body=doc.match(/<!-- AUTO-E2E:START -->([\\s\\S]*?)<!-- AUTO-E2E:END -->/)?.[1]||'';
 const prior=body.split('\\n').filter(x=>/^\\| \\[#/.test(x)&&!x.includes('/actions/runs/'+run.id+')'));
 const result=summary?.status==='success'||run.conclusion==='success'?'PASS':summary?.status==='failed'||run.conclusion==='failure'?'FAIL':'unknown';
 const tokens=Number.isFinite(summary?.totalInputTokens)&&Number.isFinite(summary?.totalOutputTokens)?summary.totalInputTokens+summary.totalOutputTokens:'unknown';
 const url=run.html_url||'unknown';
 const row='| [#'+clean(run.run_number)+']('+url+') | '+clean(run.created_at?.slice(0,10))+' | '+clean(summary?.model)+' | '+result+' | '+clean(summary?.failedStage)+' | '+tokens+' | '+clean(summary?.exactError).slice(0,180)+' | [Run]('+url+') |';
 const lines=['**Automatically maintained E2E history — missing artifact fields are recorded as unknown.**','','| Run # | UTC date | Model | Result | Failed Stage | Total Tokens | Raw error (truncated) | Workflow |','|---|---|---|---|---|---:|---|---|',row,...prior].slice(0,5+4);
 return replaceBlock(doc,'E2E',lines.join('\\n'));
}
async function api(path,opts={}){
 const res=await fetch(API+'/repos/'+owner+'/'+repo+'/'+path,{...opts,headers:{Accept:'application/vnd.github+json',Authorization:'Bearer '+process.env.GITHUB_TOKEN,'X-GitHub-Api-Version':'2022-11-28',...(opts.headers||{})}});
 if(!res.ok)throw new Error('GitHub API '+res.status+': '+await res.text());
 return res.status===204?null:res.json();
}
async function save(doc){
 for(let i=0;i<5;i++){
  const current=await api('contents/PROGRESS.md?ref=main');
  try{
   await api('contents/PROGRESS.md',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({message:'chore(progress): update auto markers [skip ci]',content:Buffer.from(doc).toString('base64'),sha:current.sha,branch:'main'})});
   return;
  }catch(e){if(!/GitHub API (409|422)/.test(e.message)||i===4)throw e;}
 }
}
async function main(){
 const args=process.argv.slice(2);
 if(args.includes('--dry-run')){
  const mode=args[args.indexOf('--mode')+1], file=args[args.indexOf('--file')+1]||'PROGRESS.md';
  const doc=await readFile(file,'utf8'), event=JSON.parse(await readFile(args[args.indexOf('--event')+1],'utf8'));
  process.stdout.write(mode==='e2e'?updateE2EBlock(doc,event.workflow_run,event.summary||null):replaceBlock(doc,'STATUS',statusBlock(event.commits)));
  return;
 }
 const event=JSON.parse(await readFile(process.env.GITHUB_EVENT_PATH,'utf8'));
 const current=await api('contents/PROGRESS.md?ref=main');
 let doc=Buffer.from(current.content,'base64').toString('utf8');
 if(process.env.UPDATE_MODE==='status')doc=replaceBlock(doc,'STATUS',statusBlock(await api('commits?sha=main&per_page=5')));
 else{
  let summary=null;
  try{summary=JSON.parse(await readFile('.e2e-artifact/e2e-summary.json','utf8'));}catch{}
  doc=updateE2EBlock(doc,event.workflow_run,summary);
 }
 await save(doc);
}
main().catch(e=>{console.error(e);process.exitCode=1;});
