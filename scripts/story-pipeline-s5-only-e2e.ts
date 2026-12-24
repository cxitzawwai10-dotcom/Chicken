import { mkdir, readFile, writeFile } from 'node:fs/promises';
import process from 'node:process';
import { buildStage5SceneInputs, generateStage5ChapterShots, type Stage5ChapterShots } from '../src/core/stage5ShotPromptEngine.ts';
import type { Stage2Outline } from '../src/core/stage2OutlineEngine.ts';
import type { Stage3ChapterBeatsResult } from '../src/core/stage3ChapterBeatsEngine.ts';
import type { Stage4ChapterBlueprint } from '../src/core/stage4ChapterBlueprintEngine.ts';
const SOURCE_RUN_ID='51533654067', OUTPUT='artifacts/story-pipeline-s5-only-output.json';
const MODEL=process.env.STORY_PIPELINE_MODEL?.trim()||'gpt-6-luna';
const calls={stage1:0,stage2:0,stage3:0,stage4:0,stage5:0};
const obj=(v:unknown):v is Record<string,any>=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const str=(v:unknown):v is string=>typeof v==='string'&&!!v.trim();
function arr(v:unknown,label:string,empty=false):string[]{if(!Array.isArray(v)||(!empty&&!v.length)||v.some(x=>!str(x)))throw new Error(label+' missing/invalid');return v.map(x=>x.trim());}
function uniq(v:string[],label:string){if(new Set(v).size!==v.length)throw new Error(label+' duplicate IDs');}
function validate2(v:unknown):Stage2Outline{
 if(!obj(v)||!str(v.ending_direction)||!str(v.visual_style))throw new Error('Stage 2 outline missing/invalid');
 arr(v.world_rule,'Stage 2 world_rule');
 if(!Array.isArray(v.characters)||!v.characters.length||!Array.isArray(v.locations)||!v.locations.length)throw new Error('Stage 2 characters/locations missing');
 const cs=v.characters.map((x:any,i:number)=>{if(!obj(x)||!['id','name','role','visual_lock','voice_tone'].every(k=>str(x[k]))||!/^CHR_\\d{2,}$/.test(x.id))throw new Error('Stage 2 character['+i+'] invalid');return x.id;});
 const ls=v.locations.map((x:any,i:number)=>{if(!obj(x)||!['id','name','visual_lock'].every(k=>str(x[k]))||!/^LOC_\\d{2,}$/.test(x.id))throw new Error('Stage 2 location['+i+'] invalid');return x.id;});
 uniq(cs,'Stage 2 Character IDs');uniq(ls,'Stage 2 Location IDs');
 if(!Array.isArray(v.chapters)||!v.chapters.some((x:any)=>x?.ch===1))throw new Error('Stage 2 Chapter 1 missing');
 v.chapters.forEach((x:any,i:number)=>{if(!obj(x)||!Number.isInteger(x.ch)||x.ch<1||!str(x.title)||!str(x.summary)||!str(x.turn)||!str(x.loc)||!Array.isArray(x.chars)||x.chars.some((n:unknown)=>!str(n)))throw new Error('Stage 2 chapter['+i+'] invalid');});
 return v as Stage2Outline;
}
function validate3(v:unknown,s:Stage2Outline):Stage3ChapterBeatsResult{
 if(!obj(v)||v.chapterNumber!==1||!Array.isArray(v.beats)||!v.beats.length)throw new Error('Stage 3 Chapter 1 beats missing/invalid');
 const cs=new Set(s.characters.map(x=>x.id)),ls=new Set(s.locations.map(x=>x.id)),ids:string[]=[];
 v.beats.forEach((b:any,i:number)=>{if(!obj(b)||!['beatId','locationId','visualAction','soundCue','dialogueOrConflict'].every(k=>str(b[k]))||!/^CH1_B\\d{2}$/.test(b.beatId)||!ls.has(b.locationId))throw new Error('Stage 3 beat['+i+'] invalid');if(arr(b.characterIds,'Stage 3 characterIds',true).some(id=>!cs.has(id)))throw new Error('Stage 3 beat '+b.beatId+' unknown character');ids.push(b.beatId);});
 uniq(ids,'Stage 3 beat IDs');return v as Stage3ChapterBeatsResult;
}
function validate4(v:unknown,s:Stage2Outline,b:Stage3ChapterBeatsResult):Stage4ChapterBlueprint{
 if(!obj(v)||v.chapterNumber!==1||!str(v.state_in)||!str(v.state_out)||!Array.isArray(v.scenes)||!v.scenes.length)throw new Error('Stage 4 Chapter 1 blueprint missing/invalid');
 const cs=new Set(s.characters.map(x=>x.id)),ls=new Set(s.locations.map(x=>x.id)),bs=new Set(b.beats.map(x=>x.beatId)),ids:string[]=[],covered=new Set<string>();
 v.scenes.forEach((x:any,i:number)=>{if(!obj(x)||!str(x.id)||!str(x.locationId)||!str(x.action)||!ls.has(x.locationId))throw new Error('Stage 4 scene['+i+'] invalid');const cast=arr(x.characterIds,'Stage 4 characterIds',true);if(cast.some(id=>!cs.has(id)))throw new Error('Stage 4 scene '+x.id+' unknown character');arr(x.props,'Stage 4 props',true);arr(x.sourceBeatIds,'Stage 4 sourceBeatIds').forEach(id=>{if(!bs.has(id))throw new Error('Stage 4 scene '+x.id+' unknown beat '+id);covered.add(id);});if(!Array.isArray(x.dialogue))throw new Error('Stage 4 dialogue invalid');x.dialogue.forEach((d:any,j:number)=>{if(!obj(d)||!str(d.speakerId)||!str(d.line)||!str(d.tone)||!cs.has(d.speakerId)||!cast.includes(d.speakerId))throw new Error('Stage 4 scene '+x.id+' dialogue['+j+'] invalid');});ids.push(x.id);});
 uniq(ids,'Stage 4 scene IDs');const missing=[...bs].filter(id=>!covered.has(id));if(missing.length)throw new Error('Stage 4 omitted Stage 3 beats: '+missing.join(', '));return v as Stage4ChapterBlueprint;
}
function endpoint(base:string){const u=new URL(base);if(!['https:','http:'].includes(u.protocol))throw new Error('FREEMODEL_BASE_URL must use HTTP(S)');let p=u.pathname.replace(/\\/+$/,'');if(!p.endsWith('/chat/completions')){if(!p)p='/v1';p+='/chat/completions';}u.pathname=p;return u.toString();}
function redact(s:string,k:string){return(k?s.split(k).join('[REDACTED]'):s).replace(/Bearer\\s+[^\\s,;]+/gi,'Bearer [REDACTED]').slice(0,500);}
function sanitize(v:unknown,k:string):unknown{if(typeof v==='string')return redact(v,k);if(Array.isArray(v))return v.map(x=>sanitize(x,k));if(obj(v)){const o:Record<string,unknown>={};for(const[a,b]of Object.entries(v))if(!/(?:api.?key|authorization|headers?|cookie|token|secret|password|credential|private.?key|session|jwt)/i.test(a))o[a]=sanitize(b,k);return o;}return v;}
async function main(){
 const started=Date.now(),startedAt=new Date(started).toISOString();
 const input=process.argv[2]?.trim()||process.env.STORY_PIPELINE_S1_S5_INPUT?.trim()||'artifacts/seed/story-pipeline-s1-s5-outputs.json';
 const key=process.env.FREEMODEL_API_KEY?.trim()||'';let status:'PASS'|'FAIL'='FAIL',error:string|null=null,sceneCount=0,output:Stage5ChapterShots|null=null;
 try{
  const data:unknown=JSON.parse(await readFile(input,'utf8'));if(!obj(data))throw new Error('Saved artifact must be a JSON object');
  const s2=validate2(data.stage2?.outline),s3=validate3(data.stage3?.chapter1Beats,s2),s4=validate4(data.stage4?.chapter1Blueprint,s2,s3);
  const joined=buildStage5SceneInputs(s2,s3,s4);sceneCount=joined.scenes.length;if(!sceneCount)throw new Error('Stage 5 join produced no scenes');
  if(!key)throw new Error('FREEMODEL_API_KEY is not configured');const url=endpoint((process.env.FREEMODEL_BASE_URL||'https://freemodel.in/v1').trim());
  output=await generateStage5ChapterShots(joined,async prompt=>{
   calls.stage5++;const r=await fetch(url,{method:'POST',headers:{authorization:'Bearer '+key,'content-type':'application/json'},body:JSON.stringify({model:MODEL,max_tokens:16384,messages:[{role:'user',content:prompt}]}),signal:AbortSignal.timeout(180000)});
   if(!r.ok)throw new Error('Provider HTTP '+r.status+' during Stage 5');const p:any=await r.json();if(p?.choices?.[0]?.finish_reason==='length')throw new Error('Provider output truncated during Stage 5');
   const c=p?.choices?.[0]?.message?.content,t=typeof c==='string'?c:Array.isArray(c)?c.map((x:any)=>typeof x?.text==='string'?x.text:'').join(''):'';if(!t.trim())throw new Error('Provider returned empty content during Stage 5');return t;
  });
  if(!calls.stage5||!output.shots.length)throw new Error('Stage 5 completed without calls or shots');status='PASS';
 }catch(e){error=redact(String((e as Error)?.message??e),key);}
 finally{
  const summary={status,sourceRunId:SOURCE_RUN_ID,inputPath:input,model:MODEL,providerCallsByStage:{...calls},totalProviderCalls:Object.values(calls).reduce((a,b)=>a+b,0),sceneCount,shotCount:output?.shots.length??0,error,startedAt,completedAt:new Date().toISOString(),elapsedMs:Date.now()-started};
  await mkdir('artifacts',{recursive:true});await writeFile(OUTPUT,JSON.stringify(sanitize({summary,stage5:output?{chapter1Shots:output.shots,warnings:output.warnings}:null},key),null,2)+'\\n','utf8');
  console.log('[STORY_PIPELINE_S5_ONLY_PROVIDER_CALLS] '+JSON.stringify(summary.providerCallsByStage));console.log('[STORY_PIPELINE_S5_ONLY_RESULT] '+JSON.stringify(summary));console.log('[STORY_PIPELINE_S5_ONLY_OUTPUT] '+OUTPUT);
 }
 if(status!=='PASS')process.exitCode=1;
}
if(import.meta.main)void main();
