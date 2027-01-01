import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
const publisher=path.resolve('scripts/publish.mjs');
function fixture(){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'riftbound-publisher-'));
 fs.mkdirSync(path.join(dir,'content/articles'),{recursive:true});
 fs.mkdirSync(path.join(dir,'content/editions'),{recursive:true});
 fs.writeFileSync(path.join(dir,'content/roadmap.json'),JSON.stringify(['The Adeptus Astartes']));
 fs.writeFileSync(path.join(dir,'content/articles/launch.json'),JSON.stringify({id:'launch',title:'Chapter 001 — The Wolves of Fenris',category:'THE 40K CHRONICLES',date:'2000-01-01',body:['existing content']}));
 return dir;
}
test('complete six-category edition, correct API schema, and no duplicate publication',()=>{
 const dir=fixture();
 try {
  const mock=path.join(dir,'mock.mjs');
  fs.writeFileSync(path.join(dir,'content/articles/000-culture.json'),JSON.stringify({id:'old-culture',title:'Archive sentinel: accessible game communities',category:'GAMING CULTURE',date:'2000-01-01'}));
  for(let i=0;i<31;i++)fs.writeFileSync(path.join(dir,'content/articles/unrelated-'+i+'.json'),JSON.stringify({id:'unrelated-'+i,title:'Unrelated PC archive '+i,category:'PC & TECH',date:'2000-01-01'}));
  const archiveCount=fs.readdirSync(path.join(dir,'content/articles')).length;
  fs.writeFileSync(mock,`let article=Number(process.env.RESUME_ARTICLE||0),duplicateReturned=false;globalThis.fetch=async(url,options)=>{
   const input=JSON.parse(options.body);
   if(url.endsWith('/responses')){
    if(process.env.FAIL_AFTER && article>=Number(process.env.FAIL_AFTER))return {ok:false,status:401,json:async()=>({error:{code:'invalid_api_key'}})};
    if(input.tools){
     if(input.tool_choice!=='required'||!input.include.includes('web_search_call.action.sources'))throw Error('Research must search');
     if(article===1&&(!input.input.includes('Archive sentinel: accessible game communities')||!input.input.includes('Before researching, select one specific subject')))throw Error('Research must choose a distinct angle against the full category archive');
     return {ok:true,json:async()=>({id:'research-'+article,status:'completed',output:[{type:'web_search_call',action:{sources:[{url:'https://example.com/one'},{url:'https://example.com/two'}]}}]})};
    }
    if(!input.previous_response_id||input.max_output_tokens!==11000||input.text.max_output_tokens)throw Error('Draft must retain verified research and valid schema');
    const lore=article===0;
    const duplicate=article===3&&!duplicateReturned;
    const title=duplicate?'Feature 1':lore?'Chapter 002 — The Adeptus Astartes':'Feature '+article;
    const paragraph=Array(lore?390:190).fill('editorial').join(' ');
    const body=Array.from({length:6},(_,i)=>['## Section '+i,paragraph]).flat();
    if(duplicate)duplicateReturned=true;else article++;
    return {ok:true,json:async()=>({status:'completed',output:[{type:'web_search_call',action:{sources:[{url:'https://example.com/one'}]}},{content:[{type:'output_text',text:JSON.stringify({title,dek:'A distinct editorial feature.',body,sources:[{title:'Source one',url:'https://example.com/one'},{title:'Source two',url:'https://example.com/two'}],visualBrief:'A distinct gothic world.'}),annotations:[]}]}]})};
   }
   if(input.model!=='gpt-image-2.5-flare'||input.size!=='1536x1024'||input.quality!=='medium')throw Error('Cover request must use the supported image model and approved quality');
   if(article===1){
    if(!input.prompt.includes('Exact article topic: The Adeptus Astartes')||!input.prompt.includes('recognizable canonical armour'))throw Error('Lore cover must retain its researched 40K identity');
    if(input.prompt.includes('without text, watermarks, franchise logos'))throw Error('Generic cover restriction leaked into lore');
   }else if(!input.prompt.startsWith('Original cinematic editorial artwork for an independent science-fiction/fantasy gaming magazine.'))throw Error('Gaming cover instructions changed');
   return {ok:true,json:async()=>({data:[{b64_json:Buffer.alloc(21000).toString('base64')}]})};
  };`);
  const args=['--import',mock,publisher];
  const interrupted=spawnSync(process.execPath,args,{cwd:dir,env:{...process.env,OPENAI_API_KEY:'test-credential',FAIL_AFTER:'3'},encoding:'utf8'});
  assert.notEqual(interrupted.status,0);
  assert.equal(fs.readdirSync(path.join(dir,'content/editions')).length,0,'A later failure cannot publish a partial edition');
  assert.equal(fs.readdirSync(path.join(dir,'content/articles')).length,archiveCount,'The published article archive remains unchanged');
  const first=spawnSync(process.execPath,args,{cwd:dir,env:{...process.env,OPENAI_API_KEY:'test-credential',RESUME_ARTICLE:'3'},encoding:'utf8'});
  assert.equal(first.status,0,first.stderr);
  assert.equal((first.stdout.match(/RECOVERED/g)||[]).length,3,'All three validated articles and covers survive recovery');
  assert.match(first.stdout,/Duplicate prior headline/,'A duplicate candidate is rejected and replaced within the bounded drafting loop');
  const issues=fs.readdirSync(path.join(dir,'content/editions'));
  assert.equal(issues.length,1);
  const issue=JSON.parse(fs.readFileSync(path.join(dir,'content/editions',issues[0])));
  assert.equal(issue.articles.length,6);
  assert.deepEqual(issue.articles.map(id=>JSON.parse(fs.readFileSync(path.join(dir,'content/articles',id+'.json'))).category),['THE 40K CHRONICLES','GAMING CULTURE','PC & TECH','MMORPG','RPG','CONSOLE & CO-OP']);
  const second=spawnSync(process.execPath,args,{cwd:dir,env:{...process.env,OPENAI_API_KEY:''},encoding:'utf8'});
  assert.equal(second.status,0,second.stderr);assert.match(second.stdout,/ALREADY_PUBLISHED/);
 }finally{fs.rmSync(dir,{recursive:true,force:true})}
});
test('invalid API credentials publish no partial articles or issue',()=>{
 const dir=fixture();
 try {
  const mock=path.join(dir,'reject.mjs');
  fs.writeFileSync(mock,`globalThis.fetch=async()=>({ok:false,status:401,json:async()=>({error:{code:'invalid_api_key'}})});`);
  const result=spawnSync(process.execPath,['--import',mock,publisher],{cwd:dir,env:{...process.env,OPENAI_API_KEY:'invalid-test-credential'},encoding:'utf8'});
  assert.notEqual(result.status,0);assert.match(result.stderr,/HTTP 401/);
  assert.equal(fs.readdirSync(path.join(dir,'content/editions')).length,0);
  assert.equal(fs.readdirSync(path.join(dir,'content/articles')).length,1);
 }finally{fs.rmSync(dir,{recursive:true,force:true})}
});

test('research retries only an exhausted output limit, once, and never drafts from incomplete data',()=>{
 for(const [reason,expected] of [['max_output_tokens',[4000,6000]],['content_filter',[4000]],['unspecified',[4000]]]){
  const dir=fixture();
  try{
   const mock=path.join(dir,'research-limit.mjs');
   fs.writeFileSync(mock,`import fs from 'node:fs';
    globalThis.fetch=async(url,{body})=>{
     const req=JSON.parse(body);
     if(!req.tools)throw Error('Unexpected draft');
     fs.appendFileSync('limits',req.max_output_tokens+'\\n');
     return {ok:true,json:async()=>({id:'incomplete-id',status:'incomplete',
      incomplete_details:process.env.TEST_REASON==='unspecified'?null:{reason:process.env.TEST_REASON},
      usage:{output_tokens:1234,output_tokens_details:{reasoning_tokens:987}}})};
    };`);
   const r=spawnSync(process.execPath,['--import',mock,publisher],{cwd:dir,env:{...process.env,OPENAI_API_KEY:'test-only',TEST_REASON:reason},encoding:'utf8'});
   assert.notEqual(r.status,0);
   assert.deepEqual(fs.readFileSync(path.join(dir,'limits'),'utf8').trim().split('\n').map(Number),expected);
   assert.ok(r.stderr.includes('"reason":"'+reason+'"'),r.stderr);
   assert.match(r.stderr,/"reasoning":987/);
   assert.equal(fs.readdirSync(path.join(dir,'content/editions')).length,0);
  }finally{fs.rmSync(dir,{recursive:true,force:true})}
 }
});

test('short chronicle restarts from verified research; respects source and retry limits',()=>{
 for(const scenario of ['recover','too-short','wrong-source']){
  const dir=fixture();
  try{
   const mock=path.join(dir,'short-draft.mjs');
   fs.writeFileSync(mock,`import fs from 'node:fs';
    let drafts=0;
    globalThis.fetch=async(url,{body})=>{
     const req=JSON.parse(body);
     const ok=data=>({ok:true,json:async()=>({status:'completed',...data})});
     const sources=[{title:'One',url:'https://example.com/1'},{title:'Two',url:'https://example.com/2'}];
     if(req.tools)return ok({id:'verified',output:[{type:'web_search_call',action:{sources}}]});
     if(!url.endsWith('/responses'))throw Error('COVER_STAGE_REACHED');
     fs.appendFileSync('attempts',req.previous_response_id+'\\n');
     if(req.max_output_tokens!==11000||!req.input.includes(sources[1].url))throw Error('Draft constraints lost');
     const short=drafts++===0||process.env.CASE==='too-short';
     const paragraph=Array(85).fill('test').join(' ');
     const a={title:'Chapter 002 — The Adeptus Astartes',dek:'Test',visualBrief:'Test',sources,
      body:short?[Array(262).fill('short').join(' ')]:Array.from({length:10},(_,i)=>['## Section '+i,paragraph,paragraph,paragraph]).flat()};
     if(process.env.CASE==='wrong-source'&&!short)a.sources[1].url='https://example.com/not-researched';
     return ok({id:'draft-'+drafts,output:[{content:[{type:'output_text',text:JSON.stringify(a)}]}]});
    };`);
   const r=spawnSync(process.execPath,['--import',mock,publisher],{cwd:dir,
    env:{...process.env,OPENAI_API_KEY:'test-only',CASE:scenario},encoding:'utf8'});
   const attempts=fs.readFileSync(path.join(dir,'attempts'),'utf8').trim().split('\n');
   assert.match(r.stdout,/Body length was 262/);
   assert.deepEqual(attempts.slice(0,2),['verified','verified']);
   assert.equal(attempts.length,scenario==='recover'?2:3);
   if(scenario==='recover')assert.match(r.stderr,/COVER_STAGE_REACHED/);
   else {
    assert.match(r.stderr,/failed bounded editorial validation/);
    if(scenario==='wrong-source')assert.match(r.stderr,/Unretrieved URL/);
    else assert.equal(attempts[2],'verified');
   }
   assert.equal(fs.readdirSync(path.join(dir,'content/editions')).length,0);
  }finally{fs.rmSync(dir,{recursive:true,force:true})}
 }
});
