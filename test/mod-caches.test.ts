import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {mkdir,mkdtemp,rename,rm,symlink,truncate,utimes,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {ClientObservations,type ClientSection} from '../src/client-observations.js';
import {projectStack} from '../src/mod-caches.js';
import {RequestCache} from '../src/cache.js';
import {DemoUpstream,DEMO_UUID} from '../src/demo.js';
import {ProfileService} from '../src/service.js';
import {AppError,at,type JsonObject,type SectionName} from '../src/types.js';

interface Query {player:string;profile?:string;section?:ClientSection;live?:boolean;offset?:number;limit?:number;result:JsonObject}
const fixture=JSON.parse(readFileSync('fixtures/contracts/mod-caches.json','utf8')) as {now:number;files:{path:string;ageMs:number;content:unknown}[];queries:Query[]};
const now=fixture.now,uuid='11111111222243338444555555555555',other='99999999-8888-4777-8666-555555555555',dashed='11111111-2222-4333-8444-555555555555',ocean=`skyocean/data/${dashed}/Apple/`;
async function put(root:string,path:string,content:unknown,ageMs=60_000){const file=join(root,path);await mkdir(dirname(file),{recursive:true});await writeFile(file,typeof content==='string'?content:JSON.stringify(content));const time=new Date(now-ageMs);await utimes(file,time,time);}
async function caches(run:(root:string,reader:ClientObservations)=>Promise<void>,only?:(path:string)=>boolean){
 const root=await mkdtemp(join(tmpdir(),'blockcontext-mods-'));
 try{for(const f of fixture.files)if(!only||only(f.path))await put(root,f.path,f.content,f.ageMs);await run(root,new ClientObservations(undefined,()=>now,root));}finally{await rm(root,{recursive:true,force:true});}
}
const observation=(r:JsonObject,key:string,...path:string[])=>at(r,'observations',key,...path);

test('every synthetic mod cache query matches the shared Rust contract',async()=>caches(async(root,reader)=>{
 for(const q of fixture.queries){
  const result=await reader.query(q.player,q.profile,q.section,{live:q.live,offset:q.offset,limit:q.limit});
  assert.deepEqual(JSON.parse(JSON.stringify(result)),q.result);
  const text=JSON.stringify(result);
  for(const secret of ['PRIVATE','OtherPlayer',other,other.replaceAll('-',''),dashed,'abcdef01-','textures',root,JSON.stringify(root).slice(1,-1),tmpdir()])assert.ok(!text.includes(secret),secret);
 }
 assert.equal(Object.keys(fixture.queries[0]!.result.observations as JsonObject).length,27);
}));
test('dated cache facts keep timers, sentinels and unknown amounts honest',async()=>caches(async(_,reader)=>{
 const apple=await reader.query('DemoPlayer','Apple',undefined,{limit:100}),pear=await reader.query('DemoPlayer','Pear','stats');
 assert.equal(apple.status,'partial');assert.equal(apple.reasonCode,'local_mod_cache_observations');assert.equal(apple.apiRequests,0);assert.deepEqual(apple.player,{uuid,name:'DemoPlayer'});
 // Expires in one hour and was written one hour ago: two hours at observation.
 const effects=observation(apple,'skyblockapi:effects') as JsonObject;
 assert.equal(at(effects,'values','boosterCookieRemainingSecondsAtObservation'),7200);assert.equal(at(effects,'values','godPotionRemainingSecondsAtObservation'),43200);
 assert.equal(effects.observedAt,new Date(now-3600_000).toISOString());assert.equal(effects.ageSeconds,3600);assert.equal(effects.status,'stale');assert.equal(effects.currentStateVerified,false);
 const values=observation(pear,'skyblockapi:effects','values') as JsonObject;
 assert.equal(values.boosterCookieActiveAtObservation,false);for(const key of ['boosterCookieExpireTimeMs','boosterCookieExpireAt','boosterCookieRemainingSecondsAtObservation'])assert.equal(values[key],null);
 assert.equal(observation(apple,'skyblockapi:hotm','status'),'available');assert.equal((observation(apple,'skyblockapi:hotm','values','loadouts') as unknown[]).length,1);assert.equal((observation(apple,'skyblockapi:hotf','values','loadouts') as unknown[]).length,2);
 assert.deepEqual(observation(apple,'skyblockapi:powder','values','availableByLoadout'),{One:{MITHRIL:22689,GEMSTONE:null,GLACITE:0},loadout_2:{MITHRIL:0,GEMSTONE:null,GLACITE:0}});
 assert.deepEqual(observation(apple,'skyblockapi:maxwell','values','tunings'),[{stat:'INTELLIGENCE',value:54}]);
 assert.equal(observation(apple,'skyblockapi:currency','values','bits'),null);assert.equal(observation(apple,'skyblockapi:currency','ageSeconds'),0);
 // Older than a year, or from the future.
 for(const key of ['skyblockapi:quiver','skyblockapi:slayer']){assert.equal(observation(apple,key),undefined);assert.equal(at(apple,'unavailableObservations',key,'reasonCode'),'local_mod_cache_unreadable_or_out_of_range');}
}));
test('item stacks expose hashed identities and allowlisted facts only',()=>{
 const raw='ABCDEF01-0000-4000-8000-00000000000a',item=projectStack({id:'minecraft:paper',components:{'minecraft:custom_name':'{"text":"§aNamed","extra":[" Item"]}','minecraft:lore':['§9RARE SWORD'],'minecraft:custom_data':{id:'TEST',uuid:raw,soulbound:1,owner:'PRIVATE',petInfo:'PRIVATE',hot_potato_count:3}}})!;
 assert.equal(item.instanceId,createHash('sha256').update(raw.toLowerCase().replaceAll('-','')).digest('hex'));
 assert.equal(item.count,1);assert.equal(item.name,'Named Item');assert.equal(item.rarity,'RARE');assert.equal(item.loreCategory,'SWORD');assert.equal(item.soulbound,true);assert.deepEqual(item.upgrades,{hot_potato_count:3});
 assert.ok(!JSON.stringify(item).includes('PRIVATE'));
 // Byte order marks around a line are trimmed.
 const marked=projectStack({id:'minecraft:paper',components:{'minecraft:lore':['\ufeff §9RARE SWORD \ufeff']}})!;assert.deepEqual([marked.rarity,marked.loreCategory],['RARE','SWORD']);
 for(const empty of [{},null,{count:3},{id:'minecraft:air'},{id:'minecraft:stone',count:0}])assert.equal(projectStack(empty),null);
 assert.equal(projectStack({id:'minecraft:stone'})!.soulbound,null);
});
test('chest contents omit empty slots and paginate consistently',async()=>caches(async(_,reader)=>{
 const r=await reader.query('DemoPlayer','Apple','storage',{offset:1,limit:1}),chests=observation(r,'skyocean:chests','values') as JsonObject;
 assert.deepEqual([chests.totalSlotsObserved,chests.nonEmptyItemCount,chests.chestCount],[5,3,2]);
 assert.deepEqual(at(r,'pagination','skyocean:chests.items'),{offset:1,limit:1,total:3,returned:1,hasMore:true});
 const pet=(chests.items as JsonObject[])[0]!;assert.equal(pet.id,'PET');assert.equal(pet.slot,2);assert.equal(at(pet,'pet','type'),'TIGER');assert.equal(at(pet,'pet','progression','status'),'available');
 assert.equal((r.fields as unknown[]).length,1);assert.ok(Number(at(r,'pagination','fields','total'))>50);
 const all=await reader.query('DemoPlayer','Apple','storage'),axe=(observation(all,'skyocean:chests','values','items') as JsonObject[])[2]!;
 assert.equal(at(axe,'storedWeapon','displayName'),'Hyper Cleaver');assert.equal(at(axe,'storedWeapon','stars'),3);
}));
test('live reads never return cache values as current state',async()=>caches(async(_,reader)=>{
 const r=await reader.query('DemoPlayer','Apple',undefined,{live:true});
 assert.deepEqual(r.observations,{});assert.deepEqual(r.fields,[]);assert.equal(r.status,'unavailable');assert.equal(r.reasonCode,'local_mod_cache_not_live_verified');assert.equal(r.mode,'live');
 const row=at(r,'unavailableObservations','skyblockapi:hotm') as JsonObject;assert.equal(row.reasonCode,'local_mod_cache_not_live_verified');assert.equal(row.cacheFile,'skyblockapi/hotm.json');assert.equal(row.values,undefined);
}));
test('section reads leave unrelated, friend and guild files unread',async()=>caches(async(root,reader)=>{
 // Any read of these invalid files would be reported as a rejection.
 for(const path of ['skyblockapi/museum.json','skyblockapi/friends.json','skyblockapi/guild.json',ocean+'chests.json'])await put(root,path,'{invalid');
 const mining=await reader.query('DemoPlayer','Apple','mining');
 assert.deepEqual(Object.keys(mining.observations as JsonObject),['skyblockapi:hotm','skyblockapi:powder','skyblockapi:forge','skyblockapi:crystals']);assert.deepEqual(mining.unavailableObservations,{});
 const all=await reader.query('DemoPlayer','Apple');assert.ok(!/friend|guild/i.test(JSON.stringify(all)));
 for(const key of ['skyblockapi:museum','skyocean:chests'])assert.equal(at(all,'unavailableObservations',key,'reasonCode'),'local_mod_cache_unreadable_or_out_of_range');
}));
test('profiles resolve strictly and unsafe names never reach the filesystem',async()=>caches(async(root,reader)=>{
 const code=(expected:string)=>(e:unknown)=>e instanceof AppError&&e.code===expected;
 await assert.rejects(reader.query('DemoPlayer'),code('PROFILE_REQUIRED'));
 for(const profile of ['../Apple','..','Apple/../Pear','C:\\Apple','Apple.'])await assert.rejects(reader.query('DemoPlayer',profile),code('INVALID_PROFILE'));
 await put(root,'skyblockapi/profiles.json',{'@skyblockapi:data':{}});
 // Only the SkyOcean directory names a profile now.
 const only=await reader.query('DemoPlayer',undefined,'mining');assert.deepEqual(only.profile,{name:'Apple'});assert.equal(observation(only,'skyblockapi:hotm','values','tier'),6);
 // A profile known only from a cache file itself.
 assert.equal((await reader.query('DemoPlayer','Pear','mining')).status,'partial');assert.equal((await reader.query('DemoPlayer','Pear','currencies')).status,'partial');assert.equal((await reader.query('DemoPlayer','Mango','currencies')).reasonCode,'no_matching_player_and_profile');
 assert.equal((await new ClientObservations(undefined,()=>now,join(root,'absent')).query('DemoPlayer','Apple')).reasonCode,'mod_cache_directory_unavailable');
 assert.equal((await new ClientObservations(undefined,()=>now).query('DemoPlayer','Apple')).reasonCode,'collector_not_configured');
}));
test('links, oversized files and non-files are rejected',async t=>caches(async(root,reader)=>{
 const real=join(root,'outside');await mkdir(real);
 await rename(join(root,ocean),join(real,'Apple'));await symlink(join(real,'Apple'),join(root,ocean).replace(/[\\/]$/,''),'junction');
 await rm(join(root,'skyblockapi/hotm.json'));await mkdir(join(root,'skyblockapi/hotm.json'));
 await truncate(join(root,'skyblockapi/powder.json'),16*1024*1024+1);const recent=new Date(now-1000);await utimes(join(root,'skyblockapi/powder.json'),recent,recent);
 let linked=true;const forge=join(root,'skyblockapi/forge.json');await rename(forge,join(real,'forge.json'));
 try{await symlink(join(real,'forge.json'),forge,'file');}catch(error){if((error as NodeJS.ErrnoException).code!=='EPERM')throw error;linked=false;t.diagnostic('File symlinks need a Windows privilege; only directory junctions were checked.');}
 const r=await reader.query('DemoPlayer','Apple');assert.ok(!Object.keys(r.observations as JsonObject).some(k=>k.startsWith('skyocean:')));
 for(const key of ['skyblockapi:hotm','skyblockapi:powder',...(linked?['skyblockapi:forge']:[])]){assert.equal(observation(r,key),undefined);assert.equal(at(r,'unavailableObservations',key,'reasonCode'),'local_mod_cache_unreadable_or_out_of_range');}
 const link=join(root,'linked-config');await symlink(root,link,'junction');
 const reason=async(path:string)=>(await new ClientObservations(undefined,()=>now,path).query('DemoPlayer','Apple')).reasonCode;
 // A trailing separator must not make the link a directory of its own.
 for(const suffix of ['','/','//','\\','/\\']){assert.equal(await reason(link+suffix),'mod_cache_directory_unavailable',suffix);assert.equal(await reason(root+suffix),'local_mod_cache_observations',suffix);}
 // A filesystem root stays a directory, here without any caches.
 assert.equal(await reason('/'),'no_matching_player_and_profile');
 await rename(join(root,'skyblockapi'),join(real,'skyblockapi'));await symlink(join(real,'skyblockapi'),join(root,'skyblockapi'),'junction');assert.equal((await reader.query(uuid,'Apple')).status,'unavailable');
}));
test('collector observations are merged with caches and always win',async()=>caches(async(root)=>{
 const path=join(root,'collector.json'),snapshot={schemaVersion:1,collectorVersion:'0.3.6',exportedAt:now,activeProfile:uuid+':apple',observedNow:['cookie'],profiles:[{uuid,playerName:'DemoPlayer',profileName:'Apple',observations:{cookie:{observedAt:now,readFrom:'tab_display',values:{active:true,remainingSecondsAtObservation:3600}},'skyblockapi:effects':{observedAt:now,readFrom:'tab_display',values:{active:false}}}}]};
 const write=()=>writeFile(path,JSON.stringify(snapshot),{mode:0o600});await write();
 const reader=new ClientObservations(path,()=>now,root),r=await reader.query('DemoPlayer',undefined,'stats');
 assert.deepEqual(Object.keys(r.observations as JsonObject),['cookie','skyblockapi:effects','skyblockapi:profiles']);assert.equal(r.reasonCode,'owner_visible_observations');assert.equal(r.collectorVersion,'0.3.6');
 assert.equal(observation(r,'cookie','source'),'client_observation');assert.equal(observation(r,'cookie','currentStateVerified'),true);
 // The collector's own rows are exactly those it reports without caches.
 const own=await new ClientObservations(path,()=>now).query('DemoPlayer',undefined,'stats');assert.deepEqual(Object.keys(own.observations as JsonObject),['cookie']);assert.deepEqual(observation(r,'cookie'),observation(own,'cookie'));
 assert.deepEqual((r.fields as unknown[]).slice(0,(own.fields as unknown[]).length),own.fields);
 assert.equal(observation(r,'skyblockapi:effects','source'),'skyblockapi_cache');
 const sources=new Set((r.fields as JsonObject[]).map(f=>f.source));assert.deepEqual([...sources],['client_observation','skyblockapi_cache']);
 const live=await reader.query('DemoPlayer',undefined,'stats',{live:true});assert.deepEqual(Object.keys(live.observations as JsonObject),['cookie']);assert.equal(at(live,'unavailableObservations','skyblockapi:effects','reasonCode'),'local_mod_cache_not_live_verified');
 // A disconnected collector still names the active profile, without values.
 snapshot.exportedAt=now-60_000;await write();const old=await reader.query('DemoPlayer',undefined,'stats',{live:true});
 assert.equal(old.reasonCode,'collector_not_connected_or_export_too_old');assert.equal(old.exportedAt,new Date(now-60_000).toISOString());assert.ok(at(old,'unavailableObservations','skyblockapi:effects'));
 // Caches stand alone when the collector snapshot is unusable.
 await writeFile(path,'invalid');const alone=await reader.query('DemoPlayer','Apple','stats');assert.equal(alone.reasonCode,'local_mod_cache_observations');assert.equal(alone.collectorReasonCode,'missing_or_invalid_private_snapshot');
 assert.equal((await reader.query('Nobody','Apple')).reasonCode,'missing_or_invalid_private_snapshot');
}));
test('malformed player caches never fail a read',async()=>caches(async(root,reader)=>{
 for(const content of [{'@skyblockapi:data':[]},{'@skyblockapi:data':'x'},{'@skyblockapi:data':5},{'@skyblockapi:data':null},'"x"','5']){
  await put(root,'skyblockapi/player_cache.json',content);
  assert.equal((await reader.query('DemoPlayer','Apple','stats')).reasonCode,'no_matching_player_and_profile');
  const r=await reader.query(uuid,'Apple','stats');assert.equal(r.reasonCode,'local_mod_cache_observations');assert.deepEqual(r.player,{uuid,name:null});
 }
}));
test('a large observation leaves mapped fields for later ones',async()=>caches(async(root,reader)=>{
 await put(root,ocean+'chests.json',{'@skyocean:data':Array.from({length:3000},(_,i)=>({item_stack:{id:'minecraft:stone',count:1},slot:i,pos:[i,2,3]}))});
 const r=await reader.query('DemoPlayer','Apple','storage'),coverage=r.fieldCoverage as Record<string,JsonObject>,chests=coverage['skyocean:chests']!;
 assert.deepEqual([chests.returned,chests.truncated,chests.completeGameFieldEnumeration],[2000,true,false]);
 for(const key of ['skyocean:inventory','skyocean:sack_of_sacks']){assert.ok(Number(coverage[key]!.returned)>0,key);assert.equal(coverage[key]!.truncated,false,key);}
 assert.equal(at(r,'pagination','fields','total'),Object.values(coverage).reduce((n,c)=>n+Number(c.returned),0));
}));

/** The demo service with the invented caches as those of its own profile. */
async function demo(run:(service:ProfileService,scopes:unknown[])=>Promise<void>,collector?:JsonObject){
 const dir=await mkdtemp(join(tmpdir(),'blockcontext-mods-')),config=join(dir,'config'),path=join(dir,'collector.json'),cache=new RequestCache(),scopes:unknown[]=[];
 const own=(s:string)=>s.replaceAll(dashed,DEMO_UUID.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/,'$1-$2-$3-$4-$5')).replaceAll('Apple','Strawberry');
 class Recorded extends ClientObservations {override query(...args:Parameters<ClientObservations['query']>){scopes.push(args[3]?.modCaches);return super.query(...args);}}
 try{
  for(const f of fixture.files){const file=join(config,own(f.path));await mkdir(dirname(file),{recursive:true});await writeFile(file,own(JSON.stringify(f.content)));}
  if(collector)await writeFile(path,JSON.stringify(collector),{mode:0o600});
  await run(new ProfileService(new DemoUpstream(),cache,Date.now,new Recorded(collector?path:undefined,Date.now,config)),scopes);
 }finally{cache.close();await rm(dir,{recursive:true,force:true});}
}
test('service sections read only the caches they report',async()=>demo(async(service,scopes)=>{
 const overview=at(await service.query('DemoPlayer','Strawberry'),'summary','clientObservations') as JsonObject;
 assert.deepEqual(Object.keys(overview.observations as JsonObject),['effects','currency','community_center','profiles','hotm','powder','forge','hotf','whisper','skill','slayer','election'].map(name=>'skyblockapi:'+name));assert.deepEqual(overview.unavailableObservations,{});
 const section=async(name:SectionName)=>at(await service.query('DemoPlayer','Strawberry',name),'result','data','clientObservations') as JsonObject;
 assert.deepEqual(Object.keys((await section('dailies')).observations as JsonObject),['skyblockapi:forge']);
 const storage=await section('storage');assert.ok(observation(storage,'skyocean:chests'));assert.ok(observation(storage,'skyblockapi:player_storage'));
 // Neither of its two reads loads a cache.
 scopes.length=0;const contract=await section('data_contract');assert.equal(contract.reasonCode,'collector_not_configured');assert.deepEqual(contract.observations,{});assert.deepEqual(scopes,['none','none']);
 // A direct read still returns every matching cache.
 const direct=await service.clientContext('DemoPlayer','Strawberry');assert.ok(observation(direct,'skyocean:chests'));assert.ok(observation(direct,'skyblockapi:effects'));
}));
test('poll schedules never read mod caches',async()=>demo(async(service,scopes)=>{
 await assert.rejects(service.pollSchedule('DemoPlayer','Strawberry','list'),(e:unknown)=>e instanceof AppError&&e.code==='SCHEDULE_IDENTITY_REQUIRED');assert.deepEqual(scopes,['none']);
}));
test('service dailies keep every collector observation',async()=>{
 const t=Date.now(),values={facts:[{slot:10,displayName:'Daily',fields:[{label:'Remaining Charges',value:2,maximum:null,unit:null}]}],observedSlots:54,completeSystem:false};
 await demo(async service=>{
  const data=at(await service.query('DemoPlayer','Strawberry','dailies'),'result','data') as JsonObject;
  assert.deepEqual(Object.keys(at(data,'clientObservations','observations') as JsonObject),['mining','skyblockapi:forge']);
  assert.equal((data.currentObservedActivities as JsonObject[])[0]?.activityId,'mining.remaining_charges');
 },{schemaVersion:1,collectorVersion:'0.3.6',exportedAt:t,activeProfile:DEMO_UUID+':strawberry',observedNow:['mining'],profiles:[{uuid:DEMO_UUID,playerName:'DemoPlayer',profileName:'Strawberry',observations:{mining:{observedAt:t,readFrom:'opened_menu',values}}}]});
});
