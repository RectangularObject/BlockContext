import test from 'node:test';
import assert from 'node:assert/strict';
import {Client} from '@modelcontextprotocol/client';
import {StdioClientTransport} from '@modelcontextprotocol/client/stdio';
import {fileURLToPath} from 'node:url';
import {mkdtemp,rm,writeFile,chmod,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {at} from '../src/types.js';

async function start(env:Record<string,string>,args:string[]=[]) {
  const transport=new StdioClientTransport({command:process.execPath,args:[...args,fileURLToPath(new URL('../src/main.js',import.meta.url))],env,stderr:'pipe',cwd:tmpdir()});
  let errors='';transport.stderr!.on('data',chunk=>{errors+=String(chunk);});
  const client=new Client({name:'independent-stdio-client',version:'1.0'});
  await client.connect(transport);
  return {client,transport,errors:()=>errors};
}
test('standard stdio transport discovers all tools, returns structured data and shuts down cleanly',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'blockcontext-stdio-'));
  const app=await start({BLOCKCONTEXT_TRANSPORT:'stdio',BLOCKCONTEXT_MODE:'demo',BLOCKCONTEXT_DB:join(dir,'cache.sqlite'),BLOCKCONTEXT_LOG_PATH:join(dir,'usage.jsonl')});const pid=app.transport.pid!;
  try {
    const tools=await app.client.listTools();assert.equal(tools.tools.length,8);assert.ok(tools.tools.filter(t=>t.name!=='skyblock_poll_schedule').every(t=>t.annotations?.readOnlyHint));
    const result=await app.client.callTool({name:'skyblock_profile_context',arguments:{player:'DemoPlayer',profile:'Strawberry'}});assert.ok(!result.isError);assert.equal(at(result.structuredContent,'metadata','source'),'synthetic_demo');
    const auction=await app.client.callTool({name:'skyblock_auction_quote',arguments:{item:'SWORD'}});assert.ok(!auction.isError);assert.equal(at(auction.structuredContent,'coverage','status'),'complete');assert.equal(at(auction.structuredContent,'lowestBinCoins'),null);
    const config=await app.client.callTool({name:'skyblock_poll_schedule',arguments:{player:'0123456789abcdef0123456789abcdef',profile:'Apple',operation:'set',id:'hotm',target:'hotm_bonus_commissions',cadence:{kind:'hotm_reset_reference'}}});assert.ok(!config.isError);assert.equal(at(config.structuredContent,'apiRequests'),0);assert.equal(at(config.structuredContent,'backgroundPolling'),false);
    assert.ok(!app.errors().includes('Error:'));
    const logs=await readFile(join(dir,'usage.jsonl'),'utf8');
    assert.equal(logs.trim().split('\n').map(s=>JSON.parse(s)).filter(r=>r.event==='tool').length,3);
    assert.ok(!logs.includes('DemoPlayer')); assert.ok(!logs.includes('Strawberry')); 
  }finally{await app.client.close();await rm(dir,{recursive:true,force:true});}
  assert.throws(()=>process.kill(pid,0));
});
test('stdio loads a private env file by absolute path independently of client working directory',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'blockcontext-env-')),path=join(dir,'private.env');
  await writeFile(path,`BLOCKCONTEXT_MODE=demo\nBLOCKCONTEXT_TRANSPORT=stdio\nBLOCKCONTEXT_DB=${join(dir,'cache.sqlite')}\n`,{mode:0o600});await chmod(path,0o600);
  const app=await start({},[`--env-file=${path}`]);
  try{assert.equal((await app.client.listTools()).tools.length,8);assert.equal(at((await app.client.callTool({name:'skyblock_profile_context',arguments:{player:'DemoPlayer',profile:'Strawberry'}})).structuredContent,'metadata','source'),'synthetic_demo');}
  finally{await app.client.close();await rm(dir,{recursive:true,force:true});}
});
