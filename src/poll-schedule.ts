import type {DatabaseSync} from 'node:sqlite';
import {AppError,type JsonObject} from './types.js';
export const CHECK_TARGETS=['hotm_bonus_commissions','currencies','stats','skills','mining','dailies'] as const;
export type CheckTarget=typeof CHECK_TARGETS[number];
export type CheckCadence={kind:'daily_utc';timeUtc:string}|{kind:'once';at:string}|{kind:'hotm_reset_reference'};
type Row={owner:string;profile:string;id:string;target:CheckTarget;cadence:string;created_at:number;next_due:number;last_evaluated:number|null;last_due:number|null};
export function nextCheck(cadence:CheckCadence,now:number):number {
 if(cadence.kind==='once'){const n=Date.parse(cadence.at);if(!Number.isSafeInteger(n)||n<0||n>now+366*86_400_000)throw new AppError('INVALID_SCHEDULE','Use a bounded ISO timestamp.');return n;}
 const time=cadence.kind==='hotm_reset_reference'?'05:00':cadence.timeUtc;if(!/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(time))throw new AppError('INVALID_SCHEDULE','Use HH:MM in UTC.');
 const [h,m]=time.split(':').map(Number),today=Math.floor(now/86_400_000)*86_400_000+h!*3_600_000+m!*60_000;return today>now?today:today+86_400_000;
}
/** Operational configuration only. Evaluated by an explicit API snapshot request; no worker or timer. */
export class PollSchedules {
 constructor(private readonly db:DatabaseSync,private readonly now:()=>number){db.exec('CREATE TABLE IF NOT EXISTS deferred_poll_checks(owner TEXT NOT NULL, profile TEXT NOT NULL, id TEXT NOT NULL, target TEXT NOT NULL, cadence TEXT NOT NULL, created_at INTEGER NOT NULL, next_due INTEGER NOT NULL, last_evaluated INTEGER, last_due INTEGER, PRIMARY KEY(owner,profile,id));');}
 private valid(owner:string,profile:string,id?:string){if(!/^[a-z_]+:[a-f0-9]{32}$/.test(owner)||!(/^[a-z][a-z ]{0,31}$/.test(profile))||id!==undefined&&!/^[a-z0-9_-]{1,48}$/.test(id))throw new AppError('INVALID_SCHEDULE','Use an exact profile name and a short check ID.');}
 set(owner:string,profile:string,id:string,target:CheckTarget,cadence:CheckCadence):JsonObject{
  this.valid(owner,profile,id);if(!(CHECK_TARGETS as readonly string[]).includes(target)||cadence.kind==='hotm_reset_reference'&&target!=='hotm_bonus_commissions')throw new AppError('INVALID_SCHEDULE','Choose a supported profile-only check.');
  const n=this.now(),next=nextCheck(cadence,n),existing=this.db.prepare('SELECT id FROM deferred_poll_checks WHERE owner=? AND profile=? AND id=?').get(owner,profile,id);
  if(!existing){const local=this.db.prepare('SELECT count(*) AS n FROM deferred_poll_checks WHERE owner=? AND profile=?').get(owner,profile) as {n:number},total=this.db.prepare('SELECT count(*) AS n FROM deferred_poll_checks').get() as {n:number};if(local.n>=16||total.n>=256)throw new AppError('SCHEDULE_LIMIT','Remove an existing saved check before adding another.');}
  this.db.prepare('INSERT INTO deferred_poll_checks(owner,profile,id,target,cadence,created_at,next_due) VALUES(?,?,?,?,?,?,?) ON CONFLICT(owner,profile,id) DO UPDATE SET target=excluded.target,cadence=excluded.cadence,created_at=excluded.created_at,next_due=excluded.next_due,last_evaluated=NULL,last_due=NULL').run(owner,profile,id,target,JSON.stringify(cadence),n,next);
  return this.list(owner,profile).find(x=>x.id===id)!;
 }
 list(owner:string,profile:string):JsonObject[]{this.valid(owner,profile);return (this.db.prepare('SELECT * FROM deferred_poll_checks WHERE owner=? AND profile=? ORDER BY next_due,id').all(owner,profile) as Row[]).map(r=>({id:r.id,target:r.target,cadence:JSON.parse(r.cadence),nextDueAt:r.next_due===-1?null:new Date(r.next_due).toISOString(),due:r.next_due>=0&&r.next_due<=this.now()&&r.created_at<=this.now(),lastEvaluatedAt:r.last_evaluated===null?null:new Date(r.last_evaluated).toISOString(),lastDueAt:r.last_due===null?null:new Date(r.last_due).toISOString(),trigger:'next_explicit_profile_snapshot',backgroundPolling:false}));}
 remove(owner:string,profile:string,id:string):boolean{this.valid(owner,profile,id);return Number(this.db.prepare('DELETE FROM deferred_poll_checks WHERE owner=? AND profile=? AND id=?').run(owner,profile,id).changes)>0;}
 due(owner:string,profile?:string):Row[]{this.valid(owner,profile??'any');return (profile?this.db.prepare('SELECT * FROM deferred_poll_checks WHERE owner=? AND profile=? AND next_due>=0 AND next_due<=? AND created_at<=? ORDER BY next_due,id').all(owner,profile,this.now(),this.now()):this.db.prepare('SELECT * FROM deferred_poll_checks WHERE owner=? AND next_due>=0 AND next_due<=? AND created_at<=? ORDER BY next_due,id').all(owner,this.now(),this.now())) as Row[];}
 complete(row:Row,fetchedAt:number):boolean{
  if(!Number.isSafeInteger(fetchedAt)||fetchedAt<row.next_due||fetchedAt>this.now())return false;
  const cadence=JSON.parse(row.cadence) as CheckCadence,next=cadence.kind==='once'?-1:nextCheck(cadence,this.now());
  return Number(this.db.prepare('UPDATE deferred_poll_checks SET next_due=?,last_evaluated=?,last_due=? WHERE owner=? AND profile=? AND id=? AND next_due=? AND cadence=? AND created_at=?').run(next,this.now(),row.next_due,row.owner,row.profile,row.id,row.next_due,row.cadence,row.created_at).changes)>0;
 }
}
