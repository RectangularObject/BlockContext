import {definitions} from './system-definitions.js';
import {at,number,object,type JsonObject} from './types.js';

const thresholds=object(at(definitions,'shards','attribute_levelling'));
function snakeCase(name:unknown):string {return String(name??'').toLowerCase().replace(/['’]/g,'').replace(/[^a-z0-9]+/g,'_').replace(/^_+|_+$/g,'');}
/** Shard definitions by every lowercase name a stack key can use. Where two
 * shards share a name, the more specific kind of name wins. */
const shards=(()=>{
 const index=new Map<string,JsonObject>(),rows=at(definitions,'shards','attributes') as JsonObject[];
 const names:((row:JsonObject)=>string)[]=[
  row=>/^ATTRIBUTE_SHARD_(.+);\d+$/.exec(String(row.internalName))?.[1]?.toLowerCase()??'',
  row=>String(row.shardId??'').toLowerCase(),
  row=>String(row.bazaarName??'').toLowerCase(),
  row=>String(row.bazaarName??'').toLowerCase().replace(/^shard_/,''),
  row=>snakeCase(row.abilityName),
  row=>snakeCase(row.displayName)
 ];
 for(const name of names)for(const row of rows){const key=name(row);if(key&&!index.has(key))index.set(key,row);}
 return index;
})();
/** Attribute levels from syphoned shard counts, or null when stacks are not exposed. */
export function attributeLevels(stacks:unknown):JsonObject|null {
 if(stacks===null||typeof stacks!=='object'||Array.isArray(stacks))return null;
 const all=Object.entries(object(stacks));
 const entries=all.slice(0,1024).filter(([key,count])=>/^[A-Za-z0-9_:-]{1,96}$/.test(key)&&Number.isInteger(count)&&Number(count)>=0).map(([key,value])=>{
  const count=Number(value),shard=shards.get(key.toLowerCase()),steps=thresholds[String(shard?.rarity)];
  const identity={id:key,shardId:shard?.shardId??null,displayName:shard?.displayName??null,abilityName:shard?.abilityName??null,bazaarName:shard?.bazaarName??null,rarity:shard?.rarity??null,syphoned:count};
  if(!Array.isArray(steps))return {...identity,level:null,maxLevel:10,atCap:null,intoCurrentLevel:null,toNextLevel:null,toMaxLevel:null,status:'unknown'};
  let level=0,base=0,next:number|null=null;
  for(const step of steps.map(v=>number(v)??0)){if(count>=base+step){base+=step;level++;}else{next=base+step;break;}}
  const total=steps.reduce<number>((n,v)=>n+(number(v)??0),0);
  return {...identity,level,maxLevel:10,atCap:next===null,intoCurrentLevel:next===null?0:count-base,toNextLevel:next===null?null:next-count,toMaxLevel:Math.max(0,total-count),status:'known'};
 });
 const resolved=entries.filter(e=>e.status==='known').length;
 return {entries,coverage:{totalStacks:all.length,resolved,unresolved:all.length-resolved},source:'derived_from_member_attributes_stacks_and_pinned_shard_thresholds',note:'Derived from syphoned shard stack counts; toggle state and effective combat stat totals are not verified.'};
}
