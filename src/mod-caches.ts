/** Read-only projections of the JSON caches that the SkyBlockAPI and SkyOcean
 * client mods keep in the local Minecraft config directory. The mods write them
 * on game events and menu visits, so every value is dated evidence and never
 * verified current state. Mirrored by rust/src/mod_caches.rs. */
import {constants} from 'node:fs';
import {lstat,open,readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {itemDetails} from './item-details.js';
import {petProgress} from './progression.js';
import {AppError,at,numericMap,object,type JsonObject,type SectionName} from './types.js';

const MAX_BYTES=16*1024*1024,MAX_AGE=365*86400_000,MAX_FUTURE=60_000,MAX_TIME=253_402_300_799_999;
const PROFILE=/^[A-Za-z][A-Za-z ]{0,31}$/;
const DASHED=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const UUID=/^(?:[a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i;
const EMBEDDED_UUID=/[a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}/i;
const KEY=/^[A-Za-z0-9_:.+'&()\/,! -]{1,96}$/;
const IDENTIFIER=/^[A-Za-z0-9_:.+;\/-]{1,96}$/;
const FOOTER=/^(?:a )?(COMMON|UNCOMMON|RARE|EPIC|LEGENDARY|MYTHIC|DIVINE|SPECIAL|VERY SPECIAL)(?: DUNGEON)?(?: ([A-Z ]{1,32}?))?(?: a)?$/;

export const MOD_CACHE_WARNINGS=[
 'Local mod cache observations are disk snapshots written on game events or menu visits. Their observedAt is the cache file modification time, individual entries can be older, and none is verified current state.',
 'Cached cookie, God Potion, forge and election times are as recorded, never counted down. Missing cache files, profiles or fields do not mean zero, locked or empty storage.'
];
export interface CacheIdentity {uuid:string;name:string|null;profile:string}
export interface CacheRow {key:string;source:string;cacheFile:string;scope:string;mtime:number;values:JsonObject}
export interface CacheRejection {key:string;source:string;cacheFile:string}
export type ModCaches={reason:string}|{identity:CacheIdentity;rows:CacheRow[];rejected:CacheRejection[]};
/** The cache files to read: those of a section, the small ones behind a profile
 * overview without item containers, or none at all. */
export type CacheScope=SectionName|'overview'|'none';
const OVERVIEW=new Set(['effects','currency','community_center','profiles','hotm','powder','forge','hotf','whisper','skill','slayer','election']);
interface Request {player:string;profile?:string;scope?:Exclude<CacheScope,'none'>;live:boolean;now:number;identity?:CacheIdentity}
interface Context {profile:string;mtime:number}

// Safe scalars. Absent or invalid values are null, never zero.
const isObject=(v:unknown):v is JsonObject=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const num=(v:unknown):number|null=>typeof v==='number'&&Math.abs(v)<=Number.MAX_SAFE_INTEGER?v:null;
const int=(v:unknown):number|null=>Number.isInteger(num(v))?v as number:null;
const bool=(v:unknown):boolean|null=>typeof v==='boolean'?v:null;
const flag=(v:unknown):boolean|null=>typeof v==='boolean'?v:v===1?true:v===0?false:null;
const time=(v:unknown):number|null=>{const n=int(v);return n!==null&&n>0&&n<=MAX_TIME?n:null;};
const iso=(ms:number|null):string|null=>ms===null?null:new Date(ms).toISOString();
const clean=(v:string,max:number):string=>[...v.replace(/§[0-9a-fk-or]/gi,'').replace(/[\u0000-\u001f\u007f-\u009f]/g,'')].slice(0,max).join('');
const str=(v:unknown,max=96):string|null=>{if(typeof v!=='string')return null;const s=clean(v,max);return s===''||EMBEDDED_UUID.test(s)?null:s;};
const ident=(v:unknown):string|null=>typeof v==='string'&&IDENTIFIER.test(v)&&!EMBEDDED_UUID.test(v)?v:null;
const safeKey=(k:string):boolean=>KEY.test(k)&&!EMBEDDED_UUID.test(k);
/** The mods write a one-element list as its bare element. */
const list=(v:unknown):unknown[]|null=>Array.isArray(v)?v:isObject(v)?Object.keys(v).length?[v]:[]:null;
function mapOf(v:unknown,project:(x:unknown)=>unknown):JsonObject|null {
 if(!isObject(v))return null;
 return Object.fromEntries(Object.entries(v).filter(([k])=>safeKey(k)).slice(0,512).map(([k,x])=>[k,project(x)] as const).filter(([,x])=>x!==null));
}

function flatten(v:unknown,depth=0):string {
 if(depth>16)return '';
 if(typeof v==='string')return v;
 if(Array.isArray(v))return v.map(x=>flatten(x,depth+1)).join('');
 if(!isObject(v))return '';
 return (typeof v.text==='string'?v.text:typeof v['']==='string'?v['']:'')+flatten(v.extra,depth+1);
}
/** Text of a component, which older versions store as JSON text. */
function component(v:unknown):string {
 if(typeof v==='string'&&/^[{"]/.test(v))try{const parsed:unknown=JSON.parse(v);if(typeof parsed==='string'||isObject(parsed))return flatten(parsed);}catch{/* plain text */}
 return flatten(v);
}
function pet(raw:unknown):JsonObject|null {
 let v=raw;
 if(typeof raw==='string'){if(raw.length>8192)return null;try{v=JSON.parse(raw);}catch{return null;}}
 if(!isObject(v))return null;
 const experience=num(v.exp),type=ident(v.type),tier=ident(v.tier);
 return {type,tier,experience,heldItem:ident(v.heldItem),candiesUsed:int(v.candyUsed),skin:ident(v.skin),progression:petProgress(type,tier,experience)};
}
/** Allowlisted facts of a data-component item stack; null for an empty slot.
 * Lore, skull profiles, timestamps and owner fields never leave this function. */
export function projectStack(stack:unknown):JsonObject|null {
 if(!isObject(stack))return null;
 const components=object(stack.components),data=object(components['minecraft:custom_data']);
 const minecraftId=ident(stack.id),id=ident(data.id)??minecraftId,count=stack.count===undefined?1:int(stack.count);
 if(id===null||id==='minecraft:air'||count===0)return null;
 const rawLore=components['minecraft:lore'],lore=(Array.isArray(rawLore)?rawLore:[]).map(line=>clean(component(line),512).trim());
 let footer:RegExpMatchArray|null=null;
 for(let i=lore.length-1;i>=0&&!footer;i--)footer=lore[i]!.match(FOOTER);
 // Only the inputs of the wanted details, so nothing else can be reported.
 const details=itemDetails(Object.fromEntries(Object.entries(data).filter(([k,v])=>num(v)!==null||k==='uuid'||k==='gems')),lore);
 const donated=flag(data.donated_museum),bound=flag(data.soulbound);
 return {id,minecraftId,count,name:str(component(components['minecraft:custom_name'])),
  reforge:typeof data.modifier==='string'&&/^[A-Za-z0-9_]{1,64}$/.test(data.modifier)?ident(data.modifier):null,
  enchantments:numericMap(data.enchantments,128),rarityUpgrade:num(data.rarity_upgrades),dungeonUpgradeLevel:num(data.upgrade_level)??num(data.dungeon_item_level),
  gems:details.gems,upgrades:details.upgrades,soulbound:donated===true||bound===true?true:donated??bound,
  instanceId:details.instanceId??null,rarity:footer?.[1]??null,loreCategory:footer?.[2]?.trim()||null,storedWeapon:details.storedWeapon,
  ...(id==='PET'?{pet:pet(data.petInfo)}:{})};
}
const stacks=(v:unknown,place:(slot:number)=>JsonObject):JsonObject[]=>(list(v)??[]).flatMap((stack,slot)=>{const item=projectStack(stack);return item?[{...item,...place(slot)}]:[];});
const slotMap=(v:unknown):JsonObject|null=>mapOf(v,projectStack);

function tree(v:JsonObject):JsonObject {
 return {tier:int(v.tier),maxTokens:int(v.maxTokens),currentLoadoutName:str(v.currentLoadoutName),
  loadouts:list(v.loadouts)?.filter(isObject).map(l=>({name:str(l.name),tokensSpent:int(l.tokensSpent),perks:mapOf(l.perks,p=>isObject(p)?{level:int(p.level),unlocked:bool(p.unlocked),disabled:bool(p.disabled)}:null)}))??null};
}
function balances(v:JsonObject):JsonObject {
 const total=mapOf(v.total,num),loadouts=list(v.loadouts)?.filter(isObject).map(l=>({name:str(l.name),currencySpent:mapOf(l.currencySpent,num)}))??null;
 const available:JsonObject={};
 loadouts?.forEach((l,i)=>{
  const name=l.name!==null&&safeKey(l.name)&&!Object.hasOwn(available,l.name)?l.name:'loadout_'+(i+1);
  // An unreported amount spent stays unknown, unless there is nothing to spend.
  available[name]=Object.fromEntries(Object.entries(total??{}).map(([currency,amount])=>{
   const spent=l.currencySpent&&Object.hasOwn(l.currencySpent,currency)?l.currencySpent[currency] as number:amount===0?0:null;
   return [currency,spent===null?null:Math.max(0,(amount as number)-spent)];
  }));
 });
 return {currentLoadoutName:str(v.currentLoadoutName),loadouts,total,availableByLoadout:total&&loadouts?available:null};
}
const tunings=(v:unknown):JsonObject[]|null=>list(v)?.filter(isObject).map(t=>({stat:ident(t.stat),value:num(t.value)}))??null;
const pick=(v:JsonObject,keys:string[]):JsonObject=>Object.fromEntries(keys.map(k=>[k,num(v[k])]));
const position=(v:unknown):unknown=>Array.isArray(v)&&v.length===3&&v.every(n=>int(n)!==null)?v:null;
const official=(v:unknown):JsonObject|null=>isObject(v)?{id:ident(v.id),perks:list(v.perks)?.map(ident).filter(p=>p!==null)??null}:null;

interface Cache {mod:'skyblockapi'|'skyocean';name:string;scope:'member'|'account'|'public';sections:string[];project:(v:JsonObject,c:Context)=>JsonObject|null}
const api=(name:string,sections:string[],project:Cache['project'],scope:Cache['scope']='member'):Cache=>({mod:'skyblockapi',name,scope,sections,project});
/** SkyOcean data can be a list, so its projections receive `{data}`. */
const ocean=(name:string,sections:string[],project:(v:unknown)=>JsonObject|null):Cache=>({mod:'skyocean',name,scope:'member',sections,project:v=>project(v.data)});
const FILES:Record<string,string>={crystals:'crystal_data',attributes:'attribute_data'};
const CACHES:Cache[]=[
 api('effects',['stats'],(v,{mtime})=>{
  const raw=num(v.boosterCookieExpireTime),expiry=time(v.boosterCookieExpireTime),potion=int(v.godPotionDuration),duration=potion!==null&&potion>=0?potion:null;
  // Zero and negative times are sentinels for no cookie.
  return {boosterCookieActiveAtObservation:expiry!==null?expiry>mtime:raw!==null&&raw<=0?false:null,boosterCookieExpireTimeMs:expiry,boosterCookieExpireAt:iso(expiry),
   boosterCookieRemainingSecondsAtObservation:expiry===null?null:Math.max(0,Math.floor((expiry-mtime)/1000)),godPotionDurationMs:duration,godPotionRemainingSecondsAtObservation:duration===null?null:Math.floor(duration/1000)};
 }),
 api('currency',['currencies'],v=>({purse:num(v.purse),purseType:ident(v.purseType),...pick(v,['personalBank','coopBank','motes','bits','gems','brass','sowdust','northStars','soulflow','kernels'])})),
 api('community_center',['currencies','profile_upgrades'],(v,{profile})=>({rank:ident(v.rank),gems:num(v.gems),bitsAvailable:num(own(v.bitsAvailable,profile))}),'account'),
 api('profiles',['stats'],(v,{profile})=>({profileType:ident(own(v.profileType,profile)),sbLevel:num(own(v.sbLevel,profile)),sbLevelProgress:num(own(v.sbLevelProgress,profile)),coop:bool(own(v.coop,profile))}),'account'),
 api('hotm',['mining'],v=>({...tree(v),rotatingPerks:mapOf(v.rotatingPerks,p=>isObject(p)?{buff:ident(p.buff),detectionDate:ident(p.detectionDate)}:null)})),
 api('powder',['mining'],balances),
 api('forge',['mining','dailies'],v=>({entries:Object.entries(v).filter(([slot])=>/^[0-9]{1,3}$/.test(slot)).sort(([a],[b])=>Number(a)-Number(b)).map(([slot,raw])=>{const job=object(raw),expiry=time(job.expiryTime);return {slot:Number(slot),skyBlockId:ident(job.skyBlockId),expiryTimeMs:expiry,expiryAt:iso(expiry)};})})),
 api('crystals',['mining'],v=>({crystals:mapOf(v.crystals,ident)})),
 api('hotf',['foraging'],tree),
 api('whisper',['foraging'],balances),
 api('attributes',['hunting'],v=>({entries:Object.entries(v).filter(([id,x])=>ident(id)!==null&&isObject(x)).map(([id,raw])=>{const x=raw as JsonObject;return {id,shardId:id.match(/^attribute:([A-Za-z][0-9]{1,4})$/)?.[1]?.toUpperCase()??null,owned:num(x.owned),syphoned:num(x.syphoned),rarity:ident(x.rarity),lastUpdated:time(x.lastUpdated)};})})),
 api('maxwell',['accessories'],v=>{
  const items=isObject(v.accessories)?Object.entries(v.accessories).flatMap(([family,stack])=>{const item=safeKey(family)?projectStack(stack):null;return item?[{...item,family}]:[];}):null;
  return {power:ident(v.power),accessoryPower:num(v.accessory_power),unlockedPowers:list(v.unlocked_power)?.map(ident).filter(p=>p!==null)??null,tunings:tunings(v.tunings),
   tuningTemplates:list(v.tuning_templates)?.filter(isObject).map(t=>({index:int(t.index),locked:bool(t.locked),tunings:tunings(t.tunings)}))??null,accessoryCount:items?.length??null,items};
 }),
 api('personal_compactor',['accessories','equipment'],v=>({sackThreshold:mapOf(v.sack_threshold,x=>bool(x)??num(x)),items:mapOf(v.items,m=>mapOf(m,bool))})),
 api('equipment',['equipment','storage','rift'],v=>({slots:slotMap(v.slots),riftSlots:slotMap(v.riftSlots)})),
 api('loadout',['equipment','storage'],v=>{
  const items:JsonObject[]=[],counts:JsonObject={};
  for(const loadoutKind of ['armor','equipment']){
   const sets=list(object(v[loadoutKind]).slots);let filled=0;
   for(const set of (sets??[]).filter(isObject)){const setId=int(set.id),found=stacks(set.slots,slot=>({loadoutKind,setId,slot}));if(found.length)filled++;items.push(...found);}
   counts[loadoutKind+'SetCount']=sets?filled:null;
  }
  return {armorCurrentSlot:int(object(v.armor).currentSlot),equipmentCurrentSlot:int(object(v.equipment).currentSlot),...counts,items};
 }),
 api('player_storage',['equipment','storage','rift'],v=>{
  const normal=object(v.normal),groups=[['normal','enderchest',list(normal.enderchests)],['normal','backpack',list(normal.backpacks)],['rift','enderchest',list(v.rift)]] as const;
  const items:JsonObject[]=[],containers:JsonObject[]=[];
  for(const [realm,containerType,pages] of groups)for(const page of (pages??[]).filter(isObject)){
   const containerIndex=int(page.index),found=stacks(page.items,slot=>({realm,containerType,containerIndex,slot}));
   items.push(...found);containers.push({realm,containerType,containerIndex,itemCount:found.length,lastUpdated:time(page.lastUpdate)});
  }
  return {enderchestPageCount:groups[0][2]?.length??null,backpackCount:groups[1][2]?.length??null,riftEnderchestPageCount:groups[2][2]?.length??null,containers,items};
 }),
 api('sacks',['equipment','storage'],v=>{
  const tracked=list(v.items)?.filter(isObject)??null,owned=list(v.ownedSacks)?stacks(v.ownedSacks,()=>({})):null;
  const entries=tracked?.map(x=>({id:ident(x.id),amount:num(x.amount),lastUpdated:time(x.lastUpdated)})).filter(x=>x.id!==null&&x.amount!==null&&x.amount>0)??null;
  return {totalTrackedItems:tracked?.length??null,nonZeroItemCount:entries?.length??null,entries,ownedSackCount:owned?.length??null,ownedSacks:owned};
 }),
 api('quiver',['equipment'],v=>({current:ident(v.current),arrows:mapOf(v.arrows,num)})),
 api('museum',['museum','storage'],v=>{
  const items:JsonObject[]=[],categoryCounts:JsonObject={},categoryEntryCounts:JsonObject={};
  // An entry without an item is listed by the museum but not itemized.
  for(const [category,raw] of Object.entries(object(v.categories)).filter(([k])=>safeKey(k)).slice(0,64)){
   const before=items.length,entries=Object.entries(object(raw)).filter(([k])=>safeKey(k));
   for(const [museumKey,entry] of entries)for(const stack of [at(entry,'item'),...list(at(entry,'items'))??[]]){const item=projectStack(stack);if(item)items.push({...item,category,museumKey});}
   categoryCounts[category]=items.length-before;categoryEntryCounts[category]=entries.length;
  }
  return {milestone:int(v.milestone),categoryCounts,categoryEntryCounts,items};
 }),
 api('skill',['skills'],v=>({exp:mapOf(v.exp,num)})),
 api('slayer',['slayers'],v=>({slayers:mapOf(v.slayers,s=>isObject(s)?{xp:num(s.xp),meterXp:num(s.meterXp)}:null)})),
 api('plots',['garden'],v=>({entries:(list(v.data===undefined?v:v.data)??[]).filter(isObject).map(p=>({id:int(p.id),name:str(p.name),pestCount:num(object(p.pest).pest),pestInaccurate:bool(object(p.pest).inaccurate),isGreenhouse:bool(p.isGreenhouse),locked:bool(p.locked)}))})),
 api('trophy_fish',['fishing'],v=>({data:mapOf(v.data,f=>isObject(f)?mapOf(f,num):num(f))})),
 api('election',['events'],v=>{const next=time(v.next_mayor_time);return {mayor:official(v.mayor),minister:official(v.minister),nextMayorTimeMs:next,nextMayorAt:iso(next)};},'public'),
 ocean('chests',['storage','equipment'],v=>{
  const all=list(v);if(!all)return null;
  const positions=new Set(all.map(s=>position(at(s,'pos'))).filter(p=>p!==null).map(p=>JSON.stringify(p)));
  const items=all.flatMap(s=>{const item=projectStack(at(s,'item_stack'));return item?[{...item,slot:int(at(s,'slot')),pos:position(at(s,'pos')),pos2:position(at(s,'pos2'))}]:[];});
  return {totalSlotsObserved:all.length,nonEmptyItemCount:items.length,chestCount:positions.size,items};
 }),
 ocean('inventory',['equipment','storage','rift'],v=>{
  if(!isObject(v))return null;
  const items:JsonObject[]=[];
  for(const realm of ['NORMAL','RIFT'])for(const container of ['inventory','armour']){
   const held=at(v,realm,container);
   // Armour is keyed by its slot name.
   if(isObject(held)&&held.id===undefined){for(const [slot,stack] of Object.entries(held)){const item=safeKey(slot)?projectStack(stack):null;if(item)items.push({...item,realm:realm.toLowerCase(),container,slot});}}
   else items.push(...stacks(held,slot=>({realm:realm.toLowerCase(),container,slot})));
  }
  return {items};
 }),
 ocean('sack_of_sacks',['equipment','storage'],v=>list(v)?{items:stacks(v,slot=>({slot}))}:null),
 ocean('galatea_items',['hunting','equipment','foraging'],v=>isObject(v)?{items:list(v.toolkitItems)?stacks(v.toolkitItems,slot=>({slot})):null}:null),
 ocean('minions',['minions'],v=>{const all=list(v);return all?{entries:all.filter(isObject).map(m=>({partId:ident(m.partId),maxUnlock:int(m.maxUnlock)}))}:null;})
];

/** The key of a profile map that names `profile`, in its stored casing. */
function profileKey(names:string[],profile:string):string|null {
 if(names.includes(profile))return profile;
 const matches=names.filter(k=>PROFILE.test(k)&&k.toLowerCase()===profile.toLowerCase());
 return matches.length===1?matches[0]!:null;
}
function own(v:unknown,profile:string):unknown {const o=object(v),key=profileKey(Object.keys(o),profile);return key===null?undefined:o[key];}
const entry=(v:unknown,key:string):unknown=>isObject(v)&&Object.hasOwn(v,key)?v[key]:undefined;
async function realDirectory(path:string):Promise<boolean> {try{const s=await lstat(path);return s.isDirectory()&&!s.isSymbolicLink();}catch{return false;}}
type Read={data:unknown;mtime:number}|'missing'|'rejected';
async function readCache(path:string,envelope:string,now:number):Promise<Read> {
 let file;
 try{
  const link=await lstat(path,{bigint:true});if(!link.isFile())return 'rejected';
  file=await open(path,constants.O_RDONLY|(constants.O_NOFOLLOW??0)|(constants.O_NONBLOCK??0));
  const stat=await file.stat({bigint:true}),mtime=Number(stat.mtimeNs/1_000_000n);
  // Windows has no O_NOFOLLOW; the opened file must be the inspected one.
  if(!stat.isFile()||process.platform==='win32'&&stat.ino!==link.ino||stat.size>BigInt(MAX_BYTES)||mtime<0||mtime>now+MAX_FUTURE||now-mtime>MAX_AGE)return 'rejected';
  const blob=Buffer.alloc(Number(stat.size)+1);let length=0;
  while(length<blob.length){const {bytesRead}=await file.read(blob,length,blob.length-length,length);if(!bytesRead)break;length+=bytesRead;}
  if(length>Number(stat.size))return 'rejected';
  const parsed:unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(blob.subarray(0,length))),data=entry(parsed,envelope);
  return data===undefined?'rejected':{data,mtime};
 }catch(error){return (error as NodeJS.ErrnoException).code==='ENOENT'?'missing':'rejected';}finally{await file?.close();}
}
/** The configured directory without trailing separators, as lstat follows a link
 * that is written with one. Filesystem roots stay as they are. */
function withoutTrailingSeparators(root:string):string {const path=root.replace(/[\\/]+$/,'');return path===''||process.platform==='win32'&&path.endsWith(':')?root:path;}
function inScope(cache:Cache,scope:Request['scope']):boolean {
 if(scope==='overview')return cache.mod==='skyblockapi'&&OVERVIEW.has(cache.name);
 return scope===undefined||scope==='api_fields'||scope==='systems'||cache.sections.includes(scope);
}
/** Dated cache rows of one owner and profile, reading only files of `scope`. */
export async function loadModCaches(configured:string,request:Request):Promise<ModCaches> {
 const {now,scope}=request,root=withoutTrailingSeparators(configured);
 if(!root||!await realDirectory(root))return {reason:'mod_cache_directory_unavailable'};
 const apiDir=join(root,'skyblockapi'),apiReady=await realDirectory(apiDir);
 const oceanData=join(root,'skyocean','data'),oceanReady=await realDirectory(join(root,'skyocean'))&&await realDirectory(oceanData);
 const reads=new Map<string,Promise<Read>>();
 const readApi=(name:string):Promise<Read>=>{
  if(!apiReady)return Promise.resolve('missing');
  let read=reads.get(name);if(!read)reads.set(name,read=readCache(join(apiDir,name+'.json'),'@skyblockapi:data',now));
  return read;
 };
 const players=async():Promise<JsonObject>=>{const read=await readApi('player_cache');return typeof read==='string'?{}:object(at(read.data,'players'));};
 const playerName=(v:unknown):string|null=>{const name=at(v,'name');return typeof name==='string'&&/^[A-Za-z0-9_]{1,16}$/.test(name)?name:null;};
 // Other players of player_cache.json are compared here and never returned.
 let candidates:string[];
 const plain=request.identity?.uuid??(UUID.test(request.player)?request.player.toLowerCase().replaceAll('-',''):null);
 if(plain!==null)candidates=[plain.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/,'$1-$2-$3-$4-$5')];
 else candidates=Object.entries(await players()).filter(([k,v])=>DASHED.test(k)&&playerName(v)?.toLowerCase()===request.player.toLowerCase()).map(([k])=>k);
 const profileRead=candidates.length?await readApi('profiles'):'missing';
 const owners:{id:string;oceanDir:string|null;directories:string[];names:string[]}[]=[];
 for(const id of candidates){
  const names=typeof profileRead==='string'?[]:Object.keys(object(at(entry(profileRead.data,id),'profileType'))).filter(k=>PROFILE.test(k));
  const oceanDir=oceanReady&&await realDirectory(join(oceanData,id))?join(oceanData,id):null;
  let directories:string[]=[];
  if(oceanDir)try{directories=(await readdir(oceanDir,{withFileTypes:true})).filter(d=>d.isDirectory()&&PROFILE.test(d.name)).map(d=>d.name).sort();}catch{/* unreadable directory */}
  for(const name of directories)if(!names.some(k=>k.toLowerCase()===name.toLowerCase()))names.push(name);
  owners.push({id,oceanDir,directories,names});
 }
 const matching=owners.length>1?owners.filter(o=>o.names.length):owners,owner=matching[0];
 if(matching.length!==1||!owner)return {reason:'no_matching_player_and_profile'};
 const requested=request.identity?.profile??request.profile;
 if(requested===undefined&&owner.names.length>1)throw new AppError('PROFILE_REQUIRED','Choose an exact profile name from your collected game data.');
 const profile=requested===undefined?owner.names[0]:profileKey(owner.names,requested)??requested;
 if(profile===undefined||!PROFILE.test(profile))return {reason:'no_matching_player_and_profile'};
 let known=owner.names.includes(profile);
 const directory=profileKey(owner.directories,profile),oceanProfile=owner.oceanDir&&directory!==null&&await realDirectory(join(owner.oceanDir,directory))?join(owner.oceanDir,directory):null;
 const rows:CacheRow[]=[],rejected:CacheRejection[]=[];
 for(const cache of CACHES){
  if(!inScope(cache,scope))continue;
  if(cache.mod==='skyocean'&&!oceanProfile)continue;
  const file=(FILES[cache.name]??cache.name)+'.json',row={key:cache.mod+':'+cache.name,source:cache.mod+'_cache',cacheFile:cache.mod+'/'+file};
  const read=cache.mod==='skyocean'?await readCache(join(oceanProfile!,file),'@skyocean:data',now):await readApi(file.slice(0,-5));
  if(read==='missing')continue;
  if(read==='rejected'){rejected.push(row);continue;}
  let value:unknown;
  if(cache.mod==='skyocean')value={data:read.data};
  else if(cache.scope==='public')value=read.data;
  else if(cache.scope==='account'){value=entry(read.data,owner.id);if(Object.values(object(value)).some(m=>own(m,profile)!==undefined))known=true;}
  else{value=own(entry(read.data,owner.id),profile);if(value!==undefined&&value!==null)known=true;if(Array.isArray(value))value={data:value};}
  if(!isObject(value))continue;
  // Live requests only need to know that dated evidence exists.
  const values=request.live?{}:cache.project(value,{profile,mtime:read.mtime});
  if(values)rows.push({...row,scope:cache.scope,mtime:read.mtime,values});
 }
 if(!known)return {reason:'no_matching_player_and_profile'};
 return {identity:{uuid:owner.id.replaceAll('-',''),name:request.identity?.name??playerName(entry(await players(),owner.id)),profile},rows,rejected};
}
/** Field-map input without unknown values, which must not read as API nulls. */
export function knownValues(v:unknown):unknown {
 if(Array.isArray(v))return v.map(knownValues);
 if(!isObject(v))return v;
 return Object.fromEntries(Object.entries(v).filter(([k,x])=>x!==null&&!(['enchantments','upgrades','gems'].includes(k)&&isObject(x)&&!Object.keys(x).length)).map(([k,x])=>[k,knownValues(x)]));
}
