import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {RequestCache} from '../src/cache.js';
import {DemoUpstream,DEMO_UUID} from '../src/demo.js';
import {ProfileService} from '../src/service.js';
import {ClientObservations} from '../src/client-observations.js';
import {nextCheck} from '../src/poll-schedule.js';
import {referenceDayStart,commissionResetAssessment} from '../src/commission-reset.js';
import {at,type JsonObject} from '../src/types.js';
const owner='synthetic_demo:'+DEMO_UUID,t=Date.parse('2026-10-12T04:59:58Z');
test('UTC reset reference crosses at 05:00 without host timezone or DST inference',()=>{
 assert.equal(nextCheck({kind:'hotm_reset_reference'},t),t+2000);
 assert.equal(referenceDayStart(t+2000),t+2000);assert.equal(nextCheck({kind:'hotm_reset_reference'},t+2000),t+2000+86400000);
 for(const timeUtc of ['24:00','05:60','5:00'])assert.throws(()=>nextCheck({kind:'daily_utc',timeUtc},t));
 for(const stamp of ['not-a-date','2099-01-01T00:00:00Z'])assert.throws(()=>nextCheck({kind:'once',at:stamp},t));
 const prediction=commissionResetAssessment({},t+2000);assert.equal(prediction.actualRemainingBonuses,null);assert.equal(prediction.bonusReplenishmentObserved,false);assert.equal(at(prediction,'reference','serverVerified'),false);
});
test('scheduled checks persist independently of expiring snapshots and isolate owner/profile',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'bc-schedule-')),db=join(dir,'cache.sqlite');let now=t;
 let cache=new RequestCache(db,()=>now);
 try{cache.pollSchedules.set(owner,'strawberry','bank','currencies',{kind:'daily_utc',timeUtc:'05:00'});cache.close();cache=new RequestCache(db,()=>now);assert.equal(cache.pollSchedules.list(owner,'strawberry').length,1);assert.equal(cache.pollSchedules.due(owner).length,0);now+=2000;assert.equal(cache.pollSchedules.due(owner).length,1);assert.equal(cache.pollSchedules.due(owner,'apple').length,0);assert.equal(cache.pollSchedules.due('synthetic_demo:'+'a'.repeat(32)).length,0);
  const row=cache.pollSchedules.due(owner)[0]!;assert.equal(cache.pollSchedules.complete(row,now-1),false);assert.equal(cache.pollSchedules.complete(row,now),true);assert.equal(cache.pollSchedules.complete(row,now),false);assert.equal(cache.pollSchedules.due(owner).length,0);
 }finally{cache.close();await rm(dir,{recursive:true,force:true});}
});
test('configuration and cached/live collector reads make no scheduled network request',async()=>{
 let now=t,calls=0;const up=new DemoUpstream(),original=up.profiles.bind(up);up.profiles=async uuid=>{calls++;return original(uuid);};const cache=new RequestCache(':memory:',()=>now),service=new ProfileService(up,cache,()=>now);
 try{await service.pollSchedule(DEMO_UUID,'Strawberry','set','bank','currencies',{kind:'once',at:new Date(now).toISOString()});assert.equal(calls,0);
  await service.query('DemoPlayer','Strawberry','currencies',{mode:'snapshot'});assert.equal(calls,1);await service.pollSchedule(DEMO_UUID,'Strawberry','set','skills','skills',{kind:'once',at:new Date(now+1000).toISOString()});now+=1000;
  const cached=await service.query('DemoPlayer','Strawberry','currencies',{mode:'cached'});assert.deepEqual(cached.scheduledChecks,[]);assert.equal(calls,1);await service.clientContext(DEMO_UUID,'Strawberry','dailies',true);assert.equal(calls,1);assert.equal(cache.pollSchedules.due(owner).length,1);
  await assert.rejects(service.query('DemoPlayer','Strawberry','currencies',{mode:'live'}),/live collector/);assert.equal(calls,1);
 }finally{cache.close();}
});
test('due sections share one post-due profile call and include results in a bank request',async()=>{
 let now=t,calls=0;const up=new DemoUpstream(),original=up.profiles.bind(up);up.profiles=async uuid=>{calls++;return original(uuid);};const cache=new RequestCache(':memory:',()=>now),service=new ProfileService(up,cache,()=>now);
 try{await service.query('DemoPlayer','Strawberry','currencies',{mode:'snapshot'});for(const [id,target] of [['skill','skills'],['daily','dailies']] as const)await service.pollSchedule(DEMO_UUID,'Strawberry','set',id,target,{kind:'once',at:new Date(now+1000).toISOString()});now+=1000;
  const response=await service.query('DemoPlayer','Strawberry','currencies',{mode:'snapshot'});assert.equal(calls,2);assert.equal((response.scheduledChecks as JsonObject[]).length,2);assert.ok((response.scheduledChecks as JsonObject[]).every(x=>x.pending===false&&x.additionalApiRequests===0));assert.equal(cache.pollSchedules.due(owner).length,0);
  const again=await service.query('DemoPlayer','Strawberry','currencies',{mode:'snapshot'});assert.deepEqual(again.scheduledChecks,[]);assert.equal(calls,2);
 }finally{cache.close();}
});
test('failed or stale refresh never consumes due API checks',async()=>{
 let now=t;const up=new DemoUpstream(),cache=new RequestCache(':memory:',()=>now),service=new ProfileService(up,cache,()=>now);
 try{await service.query('DemoPlayer','Strawberry','currencies',{mode:'snapshot'});await service.pollSchedule(DEMO_UUID,'Strawberry','set','bank','currencies',{kind:'once',at:new Date(now+1000).toISOString()});now+=1000;
  up.profiles=async()=>{throw new Error('failure');};await assert.rejects(service.query('DemoPlayer','Strawberry','currencies',{mode:'snapshot'}));assert.equal(cache.pollSchedules.due(owner).length,1);
 }finally{cache.close();}
});
function record(now:number,withCount=false):JsonObject{
 const day=referenceDayStart(now);return {schemaVersion:1,collectorVersion:'0.3.5',exportedAt:now,activeProfile:DEMO_UUID+':strawberry',observedNow:withCount?['commissionTracking','commissions']:['commissionTracking'],profiles:[{uuid:DEMO_UUID,playerName:'DemoPlayer',profileName:'Strawberry',observations:{commissionTracking:{observedAt:now,readFrom:'collector_ledger',values:{ledgerCreatedAt:now-86400000,persistentObservedClaims:3,persistentObservedBonusClaims:2,observationGaps:1,restoredFromDisk:true,persistenceAvailable:true,completeDailyCount:false,referenceDayStart:day,observedBonusClaimsInReferenceDay:0,referenceResetUtcHour:5,referenceResetServerVerified:false,expectedNextResetAt:day+86400000,lastObservedRemaining:0,lastRemainingObservedAt:day-1000,referenceResetPassedSinceObservation:true,private:'discard'}},...(withCount?{commissions:{observedAt:now,readFrom:'opened_menu',values:{dailyBonusAvailable:false,remainingBonusCommissions:0,availabilityEvidence:'validated_current_reward_previews',observedClaimTransitions:3,observedBonusClaimTransitions:2,claimCountScope:'observed_menu_transitions_since_ledger_creation'}}}:{})}}]};
}
test('HotM due check stays pending without current count, then attaches to a bank snapshot',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'bc-hotm-')),path=join(dir,'latest.json');let now=t,calls=0;const up=new DemoUpstream(),original=up.profiles.bind(up);up.profiles=async uuid=>{calls++;return original(uuid);};const cache=new RequestCache(':memory:',()=>now),service=new ProfileService(up,cache,()=>now,new ClientObservations(path,()=>now));
 try{await service.query('DemoPlayer','Strawberry','currencies',{mode:'snapshot'});await service.pollSchedule(DEMO_UUID,'Strawberry','set','hotm','hotm_bonus_commissions',{kind:'hotm_reset_reference'});now+=2000;await writeFile(path,JSON.stringify(record(now)),{mode:0o600});
  const pending=await service.query('DemoPlayer','Strawberry','currencies',{mode:'snapshot'}),checks=pending.scheduledChecks as JsonObject[];assert.equal(checks[0]!.pending,true);assert.equal(at(checks[0],'resetAssessment','actualRemainingBonuses'),null);assert.equal(cache.pollSchedules.due(owner).length,1);assert.equal(calls,1,'pending client-only check must not force extra profile calls');
  now+=1000;await writeFile(path,JSON.stringify(record(now,true)));const done=await service.query('DemoPlayer','Strawberry','currencies',{mode:'snapshot'}),completed=(done.scheduledChecks as JsonObject[])[0]!;assert.equal(completed.pending,false);assert.equal(at(completed,'activity','remainingCharges'),0);assert.equal(at(completed,'activity','usedCharges'),null);assert.equal(calls,1);assert.equal(cache.pollSchedules.due(owner).length,0);
 }finally{cache.close();await rm(dir,{recursive:true,force:true});}
});
test('ledger is pollable but is never labelled a currently verified game count',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'bc-ledger-')),path=join(dir,'latest.json');let now=t+2000;
 try{await writeFile(path,JSON.stringify(record(now)),{mode:0o600});const client=new ClientObservations(path,()=>now),r=await client.query(DEMO_UUID,'Strawberry','dailies',{live:true});assert.equal(at(r,'observations','commissionTracking','currentTrackerVerified'),true);assert.equal(at(r,'observations','commissionTracking','currentStateVerified'),false);assert.equal(at(r,'observations','commissionTracking','values','persistentObservedClaims'),3);assert.equal(at(r,'observations','commissionTracking','values','private'),undefined);assert.equal(commissionResetAssessment(r,now).actualRemainingBonuses,null);
  const invalid=record(now);(at(invalid,'profiles') as JsonObject[])[0]!.observations={commissionTracking:{observedAt:now,readFrom:'collector_ledger',values:{...at(record(now),'profiles','0','observations','commissionTracking','values') as JsonObject,ledgerCreatedAt:now+1000}}};await writeFile(path,JSON.stringify(invalid));assert.equal(at(await client.query(DEMO_UUID,'Strawberry','dailies'),'observations','commissionTracking'),undefined);
  await writeFile(path,JSON.stringify(record(now,true)));now+=2*86400000;const old=await client.query(DEMO_UUID,'Strawberry','dailies');assert.equal(at(old,'observations','commissionTracking','status'),'stale');assert.equal(at(old,'observations','commissionTracking','values','persistentObservedClaims'),3);assert.equal(at(old,'observations','commissions'),undefined);assert.equal(commissionResetAssessment(old,now).actualRemainingBonuses,null);
 }finally{await rm(dir,{recursive:true,force:true});}
});
test('schedule capacity and removal are bounded; configuration never resolves network identities',async()=>{
 const cache=new RequestCache(':memory:',()=>t),up=new DemoUpstream();up.resolve=async()=>{throw new Error('must not resolve');};const service=new ProfileService(up,cache,()=>t);
 try{await assert.rejects(service.pollSchedule('NewPlayer','Strawberry','list'),/player UUID/);for(let i=0;i<16;i++)await service.pollSchedule(DEMO_UUID,'Strawberry','set','c'+i,'currencies',{kind:'daily_utc',timeUtc:'05:00'});await assert.rejects(service.pollSchedule(DEMO_UUID,'Strawberry','set','overflow','currencies',{kind:'daily_utc',timeUtc:'05:00'}),/Remove an existing/);assert.equal(at(await service.pollSchedule(DEMO_UUID,'Strawberry','remove','c0'),'changed','removed'),true);assert.equal(at(await service.pollSchedule(DEMO_UUID,'Strawberry','remove','c0'),'changed','removed'),false);
 }finally{cache.close();}
});
