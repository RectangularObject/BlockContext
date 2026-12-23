import { open, constants } from 'node:fs/promises';
import { z } from 'zod';
import { AppError, SECTIONS, type JsonObject } from './types.js';
import {mapGameFields} from './factual-fields.js';
import {petProgress} from './progression.js';
import {knownValues,loadModCaches,MOD_CACHE_WARNINGS,type CacheIdentity,type CacheScope} from './mod-caches.js';

function normalizedClientItem(i:JsonObject):JsonObject {
 const fields=(i.structuredAttributes as {fields?:JsonObject[]}|undefined)?.fields??[];
 const attributes=Object.fromEntries(fields.map(f=>[String(f.path),f.value]));
 const pet=i.id==='PET'?{
  type:attributes['petInfo.type']??null,tier:attributes['petInfo.tier']??null,experience:attributes['petInfo.exp']??null,
  heldItem:attributes['petInfo.heldItem']??null,candiesUsed:attributes['petInfo.candyUsed']??null,skin:attributes['petInfo.skin']??null,
  progression:petProgress(attributes['petInfo.type'],attributes['petInfo.tier'],attributes['petInfo.exp'])
 }:undefined;
 return {...i,name:i.displayName??null,rarityUpgrade:i.rarity_upgrades??null,dungeonUpgradeLevel:i.upgrade_level??i.dungeon_item_level??null,
  soulbound:typeof attributes.soulbound==='boolean'?attributes.soulbound:typeof attributes.donated_museum==='boolean'?attributes.donated_museum:null,
  upgrades:Object.fromEntries(Object.entries(i).filter(([k,v])=>typeof v==='number'&&!['slot','count'].includes(k))),...(pet?{pet}:{})};
}

const identifier=z.string().regex(/^[A-Z0-9_:.-]{1,96}$/);
const display=z.string().regex(/^[A-Za-z0-9 '():+./%✪★-]{1,96}$/);
const stored=z.object({status:z.literal('partial'),displayName:z.string().regex(/^[A-Za-z][A-Za-z '-]{0,95}$/),stars:z.number().int().min(1).max(15).nullable(),completeWeaponDetails:z.literal(false)});
const privateAttribute=/(?:^|_)(?:uuid|uniqueid|player_id|player_uuid|owner|owners|donator|originator|email|ip|token|secret|password|session|chat|message|history)(?:$|_)/i;
const safeAttribute=(v:string)=>v.split('.').every(k=>/^[A-Za-z0-9_:-]{1,64}$/.test(k)&&!privateAttribute.test(k)&&!/^([a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i.test(k));
const attributeValue=z.union([z.number().finite().min(-1e15).max(1e15),z.boolean(),z.string().regex(/^[A-Za-z0-9_ :.+/%,()'★✪-]{0,96}$/).refine(v=>!/^([a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i.test(v))]);
const attributes=z.object({fields:z.array(z.object({path:z.string().max(128).refine(safeAttribute),value:attributeValue,semanticStatus:z.literal('reported_attribute')})).max(128),omitted:z.number().int().nonnegative(),truncated:z.boolean(),complete:z.literal(false)});
const itemStats=z.array(z.object({label:z.string().regex(/^[A-Za-z ]{1,40}$/),value:z.number().finite().min(-1e15).max(1e15),unit:z.enum(['stat','%']),valueKind:z.literal('primary_displayed_item_stat')})).max(64);
const item=z.object({structuredAttributes:attributes.optional(),receivedAttributeKeys:z.array(z.string().refine(safeAttribute)).max(128).optional(),displayedStats:itemStats.optional(),abilityScrolls:z.array(z.string().regex(/^[A-Z_]{1,96}$/)).max(16).optional(),attributes:z.record(z.string().regex(/^[a-zA-Z0-9_:.-]{1,96}$/),z.number().int().min(0).max(100)).refine(v=>Object.keys(v).length<=64).optional(),runes:z.record(z.string().regex(/^[a-zA-Z0-9_:.-]{1,96}$/),z.number().int().min(0).max(100)).refine(v=>Object.keys(v).length<=64).optional(),gems:z.record(z.string().regex(/^[A-Z0-9_]{1,64}$/),z.union([z.string().regex(/^[A-Z0-9_]{1,32}$/),z.object({quality:z.string().regex(/^[A-Z0-9_]{1,32}$/).optional(),type:z.string().regex(/^[A-Z0-9_]{1,32}$/).optional()})])).refine(v=>Object.keys(v).length<=64).optional(),drill_part_engine:z.string().regex(/^[a-zA-Z0-9_:.-]{1,96}$/).optional(),drill_part_fuel_tank:z.string().regex(/^[a-zA-Z0-9_:.-]{1,96}$/).optional(),drill_part_upgrade_module:z.string().regex(/^[a-zA-Z0-9_:.-]{1,96}$/).optional(),skin:z.string().regex(/^[a-zA-Z0-9_:.-]{1,96}$/).optional(),art_of_peace_count:z.number().finite().min(0).max(1e15).optional(),etherwarp:z.number().finite().min(0).max(1e15).optional(),mana_disintegrator_count:z.number().finite().min(0).max(1e15).optional(),drill_fuel:z.number().finite().min(0).max(1e15).optional(),drill_fuel_capacity:z.number().finite().min(0).max(1e15).optional(),fuel:z.number().finite().min(0).max(1e15).optional(),pickonimbus_durability:z.number().finite().min(0).max(1e15).optional(),cultivating:z.number().finite().min(0).max(1e15).optional(),farmed_cultivating:z.number().finite().min(0).max(1e15).optional(),compact_blocks:z.number().finite().min(0).max(1e15).optional(),expertise_kills:z.number().finite().min(0).max(1e15).optional(),instanceId:z.string().regex(/^[a-f0-9]{64}$/).optional(),displayName:display.optional(),rarity:z.enum(['COMMON','UNCOMMON','RARE','EPIC','LEGENDARY','MYTHIC','DIVINE','SPECIAL','VERY SPECIAL']).optional(),itemType:z.string().regex(/^[A-Z ]{1,32}$/).optional(),storedWeapon:stored.optional(),slot:z.number().int().min(0).max(53),id:identifier,count:z.number().int().min(0).max(127),reforge:z.string().regex(/^[a-z0-9_]{1,64}$/).optional(),enchantments:z.record(z.string().regex(/^[a-z0-9_]{1,64}$/),z.number().int().min(1).max(100)).refine(v=>Object.keys(v).length<=128),hot_potato_count:z.number().int().min(0).max(100).optional(),rarity_upgrades:z.number().int().min(0).max(100).optional(),upgrade_level:z.number().int().min(0).max(100).optional(),dungeon_item_level:z.number().int().min(0).max(100).optional(),art_of_war_count:z.number().int().min(0).max(100).optional(),farming_for_dummies_count:z.number().int().min(0).max(100).optional(),wood_singularity_count:z.number().int().min(0).max(100).optional(),tuned_transmission:z.number().int().min(0).max(100).optional()});
const buff=z.object({active:z.boolean(),remainingSecondsAtObservation:z.number().int().min(0).max(10*365*86400).nullable()});
const observation=z.object({observedAt:z.number().int().nonnegative(),readFrom:z.enum(['tab_display','opened_menu','player_inventory','sidebar_display','action_bar','player_state','collector_ledger']),values:z.unknown()});
const change=z.object({path:z.string().regex(/^[A-Za-z0-9_: .()/\'-]{1,192}$/),previousValue:z.union([z.number().finite().min(-1e15).max(1e15),z.boolean(),z.string().regex(/^[A-Z0-9_:.-]{1,96}$/)]),value:z.union([z.number().finite().min(-1e15).max(1e15),z.boolean(),z.string().regex(/^[A-Z0-9_:.-]{1,96}$/)]),previousObservedAt:z.number().int().nonnegative(),observedAt:z.number().int().nonnegative(),kind:z.literal('observed_value_change')}).refine(c=>c.previousObservedAt<=c.observedAt&&!/(uuid|token|secret|password|email|chat|message)/i.test(c.path));
const profile=z.object({uuid:z.string().regex(/^[a-f0-9]{32}$/),playerName:z.string().regex(/^[a-zA-Z0-9_]{1,16}$/),profileName:z.string().regex(/^[A-Za-z][A-Za-z ]{0,31}$/),lastSeenAt:z.number().int().nonnegative().optional(),changes:z.array(change).max(64).optional(),observations:z.record(z.string().max(96),observation).refine(v=>Object.keys(v).length<=96)});
const snapshot=z.object({schemaVersion:z.literal(1),collectorVersion:z.enum(['0.1.0','0.1.1','0.2.0','0.2.1','0.2.2','0.3.0','0.3.1','0.3.2','0.3.3','0.3.4','0.3.5','0.3.6']),exportedAt:z.number().int().nonnegative(),activeProfile:z.string().max(70).nullable(),profiles:z.array(profile).max(8),observedNow:z.array(z.string().max(96)).max(96).optional(),exportIntervalMs:z.number().int().min(1000).max(60000).optional(),evictedObservations:z.number().int().nonnegative().optional()});
const coins=z.number().finite().min(0).max(1e15);
const bankFields=['personalBankCoins','sharedProfileBankCoins','bankCoinsUnclassified'] as const;
const ledgerTime=z.number().int().nonnegative().max(1e15),ledgerCount=z.number().int().min(0).max(1_000_000);
const commissionTracking=z.object({ledgerCreatedAt:ledgerTime,persistentObservedClaims:ledgerCount,persistentObservedBonusClaims:ledgerCount,observationGaps:ledgerCount,restoredFromDisk:z.boolean(),persistenceAvailable:z.boolean(),completeDailyCount:z.literal(false),referenceDayStart:ledgerTime,observedBonusClaimsInReferenceDay:ledgerCount,referenceResetUtcHour:z.literal(5),referenceResetServerVerified:z.literal(false),expectedNextResetAt:ledgerTime,lastObservedRemaining:z.number().int().min(0).max(100).optional(),lastRemainingObservedAt:ledgerTime.optional(),referenceResetPassedSinceObservation:z.boolean().optional(),bonusRenewalAfter:ledgerTime.optional(),bonusRenewalObservedAt:ledgerTime.optional(),referenceResetFallsInObservedWindow:z.boolean().optional(),resetObservationWindowMilliseconds:ledgerTime.optional()}).refine(v=>v.persistentObservedBonusClaims<=v.persistentObservedClaims&&v.observedBonusClaimsInReferenceDay<=v.persistentObservedBonusClaims&&v.expectedNextResetAt===v.referenceDayStart+86400000&&((v.lastObservedRemaining===undefined)===(v.lastRemainingObservedAt===undefined))&&((v.bonusRenewalAfter===undefined)===(v.bonusRenewalObservedAt===undefined))&&(v.bonusRenewalAfter===undefined||v.bonusRenewalObservedAt!>=v.bonusRenewalAfter&&v.resetObservationWindowMilliseconds===v.bonusRenewalObservedAt!-v.bonusRenewalAfter));
const observedItems=z.object({items:z.array(item).max(54),observedSlots:z.number().int().min(0).max(54),completeStorage:z.literal(false),greenhouseNextStageSecondsAtObservation:z.number().int().min(0).max(10*365*86400).optional()});
const labels=["Level", "Tier", "Experience", "HotM Experience", "HotF Experience", "Mithril Powder", "Gemstone Powder", "Glacite Powder", "Tokens of the Mountain", "Tokens of the Forest", "Mining Speed", "Mining Fortune", "Foraging Fortune", "Hunting Fortune", "Charm Chance", "Pristine", "Breaking Power", "Magical Power", "Bonus Commissions Remaining", "Daily Bonus Commissions", "Charges", "Remaining Charges", "Copper", "Brass", "Bits", "Motes", "Whispers", "Forest Whispers", "Desert Whispers", "Chocolate", "Progress", "Cost", "Next Level Cost", "Powder Cost", "Fuel", "Organic Matter", "Item Tier", "Collection", "Health", "Defense", "Strength", "Crit Damage", "Crit Chance", "Intelligence", "Speed", "Sea Creature Chance", "Fishing Speed", "Purse", "Piggy", "Bank", "Mana", "Farming Fortune", "Mining Wisdom", "Foraging Wisdom", "Combat Wisdom", "Fishing Wisdom", "Enchanting Wisdom", "Alchemy Wisdom", "Taming Wisdom", "Hunting Wisdom", "Ability Damage", "Bonus Attack Speed", "True Defense", "Vitality", "Mending", "Sweep", "Pressure Resistance", "Fossil Dust", "Soulflow", "Farming", "Mining", "Foraging", "Combat", "Fishing", "Hunting", "Enchanting", "Alchemy", "Taming", "Carpentry", "Runecrafting", "Social"] as const;
const facts=z.object({facts:z.array(z.object({slot:z.number().int().min(0).max(53),displayName:display,fields:z.array(z.object({label:z.enum(labels),value:z.number().finite().min(-1e15).max(1e15),maximum:z.number().finite().min(0).max(1e15).nullable(),unit:z.enum(['XP','coins','Powder','Whispers','Bits','Motes','%']).nullable()})).max(64)})).max(54),observedSlots:z.number().int().min(0).max(54),completeSystem:z.literal(false),items:z.array(item).max(54).optional()});
const commissions=z.object({remainingBonusCommissions:z.number().int().min(0).max(100).optional(),dailyBonusAvailable:z.boolean().optional(),nextResetSecondsAtObservation:z.number().int().min(0).max(86400).optional(),observedClaimTransitions:z.number().int().min(0).max(1_000_000).optional(),observedBonusClaimTransitions:z.number().int().min(0).max(1_000_000).optional(),claimCountScope:z.enum(['observed_menu_transitions_this_collector_run','observed_menu_transitions_since_ledger_creation']).optional(),availabilityEvidence:z.literal('validated_current_reward_previews').optional(),remainingCountEvidence:z.enum(['explicit_current_counter','explicit_counter_minus_observed_claims','validated_reward_exhaustion']).optional(),bonusRenewalObservedAt:z.number().int().nonnegative().optional(),bonusRenewalAfter:z.number().int().nonnegative().optional()}).refine(v=>Object.keys(v).length>0&&!(v.remainingBonusCommissions===0&&v.dailyBonusAvailable===true)&&!(v.dailyBonusAvailable===false&&(v.remainingBonusCommissions!==0||v.availabilityEvidence!=='validated_current_reward_previews'))&&((v.observedClaimTransitions===undefined&&v.observedBonusClaimTransitions===undefined)||(v.observedClaimTransitions!==undefined&&v.observedBonusClaimTransitions!==undefined&&v.claimCountScope!==undefined))&&!(v.observedClaimTransitions!==undefined&&v.observedBonusClaimTransitions!==undefined&&v.observedBonusClaimTransitions>v.observedClaimTransitions)&&((v.bonusRenewalObservedAt===undefined&&v.bonusRenewalAfter===undefined)||(v.bonusRenewalObservedAt!==undefined&&v.bonusRenewalAfter!==undefined&&v.bonusRenewalAfter<=v.bonusRenewalObservedAt)));
const commissionEvidence=z.object({entries:z.array(z.object({slot:z.number().int().min(0).max(53),displayName:z.string().regex(/^[A-Za-z0-9 '():+./%✪★#-]{1,96}$/),claimableMarker:z.boolean(),completedMarker:z.boolean(),dailyBonusMarker:z.boolean(),rewardPreviewValidated:z.boolean().optional(),numericEvidence:z.array(z.object({line:z.number().int().min(0).max(63),subject:z.enum(['hotm_xp','mining_xp','mithril_powder','gemstone_powder','glacite_powder','progress','completed_counter','unclassified']),numbers:z.array(z.number().finite().min(0).max(1e9)).min(1).max(4),fraction:z.boolean(),percent:z.boolean()})).max(32)}).refine(v=>v.slot>=9&&v.slot<18||v.displayName==='Commission Milestones')).max(10),completeSystem:z.literal(false),claimsVerified:z.literal(false)});
const menuSections=['mining','foraging','hunting','dailies','stats','pets','collections','accessories','quests','museum','orders','travel','fishing','bestiary','dungeons','slayers','events'] as const;
const sections=SECTIONS;
export type ClientSection=typeof sections[number];

interface Report {out:JsonObject;unavailableObservations:JsonObject;pagination:JsonObject;fieldInputs:JsonObject;identity:CacheIdentity;context:JsonObject;warnings:string[]}
/** Collected observations, or the unavailable response and any owner it matched. */
type Collected=Report|{response:JsonObject;identity?:CacheIdentity};
/** Mapped fields of all observations together, and of any single one, so that a
 * large observation leaves room for those after it. */
const MAX_FIELDS=12000,MAX_OBSERVATION_FIELDS=2000;
const changeCoverage={maximum:64,source:'passive_owner_observations',persistentHistory:false,removedItemsDoNotProveSale:true};

export class ClientObservations {
  constructor(private readonly path?: string,private readonly now=Date.now,private readonly minecraftConfigDir?:string) {}
  private async read() {
    if(!this.path)return null;
    let file;
    try {
      file=await open(this.path,constants.O_RDONLY|(constants.O_NOFOLLOW??0));const stat=await file.stat();
      if(!stat.isFile()||stat.size>1024*1024||process.platform!=='win32'&&(stat.mode&0o077)!==0)return null;
      return snapshot.parse(JSON.parse(await file.readFile('utf8')));
    }catch{return null;}finally{await file?.close();}
  }
  /** `modCaches` replaces the section as the scope of the mod caches to read. */
  async query(player:string,requestedProfile?:string,section?:ClientSection,options:{live?:boolean;maxAgeSeconds?:number;offset?:number;limit?:number;modCaches?:CacheScope}={}):Promise<JsonObject> {
    if(!/^(?:[A-Za-z0-9_]{1,16}|[a-fA-F0-9-]{32,36})$/.test(player))throw new AppError('INVALID_PLAYER','Provide a Minecraft username or UUID.');
    if(requestedProfile!==undefined&&!/^[A-Za-z][A-Za-z ]{0,31}$/.test(requestedProfile))throw new AppError('INVALID_PROFILE','Provide the exact profile name visible in the game.');
    if(section!==undefined&&!sections.includes(section))throw new AppError('INVALID_SECTION','Choose a supported factual profile section.');
    const maxAge=options.maxAgeSeconds??10,offset=options.offset??0,limit=options.limit??50;
    if(!Number.isInteger(maxAge)||maxAge<2||maxAge>300||!Number.isInteger(offset)||offset<0||offset>50000||!Number.isInteger(limit)||limit<1||limit>100)throw new AppError('INVALID_LIVE_OPTIONS','Use maximum age 2–300 seconds and bounded pagination.');
    const unavailable=(reasonCode:string):JsonObject=>({source:'client_observation',status:'unavailable',reasonCode,observations:{},apiRequests:0,mode:options.live?'live':'latest_observations',warnings:['Client observations are distinct from Hypixel API data. Missing observations do not mean zero or empty storage.']});
    const now=this.now(),live=options.live===true,scope=options.modCaches??section,collected=await this.collect(player,requestedProfile,section,live,maxAge,offset,limit,now,unavailable);
    const finish=(report:Report,reasonCode?:string)=>this.report(report,live,maxAge,offset,limit,reasonCode);
    if(!this.minecraftConfigDir||scope==='none')return 'response' in collected?collected.response:finish(collected);
    const caches=await loadModCaches(this.minecraftConfigDir,{player,profile:requestedProfile,scope,live,now,identity:collected.identity});
    if('reason' in caches)return !('response' in collected)?finish(collected):this.path?collected.response:unavailable(caches.reason);
    let report:Report,reasonCode:string|undefined;
    if('response' in collected){
      // The caches stand alone, with the reason a configured collector does not contribute.
      report={out:{},unavailableObservations:{},pagination:{},fieldInputs:{},identity:caches.identity,warnings:[],context:{changesSincePreviousObservations:[],changeCoverage,collectorCoverage:null,collectorVersion:null,exportedAt:collected.response.exportedAt??null,connectedAtLastExport:false,...(this.path?{collectorReasonCode:collected.response.reasonCode}:{})}};
      if(live&&this.path)reasonCode=String(collected.response.reasonCode);
    }else report=collected;
    const {out,unavailableObservations,pagination,fieldInputs}=report,fromCollector=Object.keys(out).length>0;
    for(const row of caches.rows){
      const {key,source,cacheFile,mtime}=row;if(Object.hasOwn(out,key)||Object.hasOwn(unavailableObservations,key))continue;
      const age=Math.max(0,now-mtime),dated={observedAt:new Date(mtime).toISOString(),ageSeconds:Math.floor(age/1000),readFrom:source,cacheFile};
      if(live){unavailableObservations[key]={reasonCode:'local_mod_cache_not_live_verified',...dated};continue;}
      const values={...row.values};fieldInputs[key]=knownValues(row.values);
      for(const name of ['items','entries'])if(Array.isArray(values[name])){const all=values[name] as unknown[],page=all.slice(offset,offset+limit);values[name]=page;pagination[key+'.'+name]={offset,limit,total:all.length,returned:page.length,hasMore:offset+limit<all.length};}
      out[key]={source,status:age>300_000?'stale':'available',...dated,values,coverage:'partial_local_mod_cache',currentStateVerified:false,scope:row.scope};
    }
    for(const {key,source,cacheFile} of caches.rejected)if(!Object.hasOwn(out,key)&&!Object.hasOwn(unavailableObservations,key))unavailableObservations[key]={reasonCode:'local_mod_cache_unreadable_or_out_of_range',readFrom:source,cacheFile};
    report.warnings.push(...MOD_CACHE_WARNINGS);
    if(!fromCollector){if(Object.keys(out).length)reasonCode='local_mod_cache_observations';else if(live&&caches.rows.length)reasonCode??='local_mod_cache_not_live_verified';}
    return finish(report,reasonCode);
  }
  private async collect(player:string,requestedProfile:string|undefined,section:ClientSection|undefined,live:boolean,maxAge:number,offset:number,limit:number,now:number,unavailable:(reasonCode:string)=>JsonObject):Promise<Collected> {
    const raw=await this.read();if(!raw)return {response:unavailable(this.path?'missing_or_invalid_private_snapshot':'collector_not_configured')};
    if(raw.exportedAt>now+5000||now-raw.exportedAt>365*86400_000)return {response:unavailable('snapshot_expired_or_future')};
    const uuid=player.toLowerCase().replaceAll('-','');
    let matches=raw.profiles.filter(p=>p.uuid===uuid||p.playerName.toLowerCase()===player.toLowerCase());
    if(requestedProfile)matches=matches.filter(p=>p.profileName.toLowerCase()===requestedProfile.toLowerCase());
    else if(matches.length>1)matches=matches.filter(p=>`${p.uuid}:${p.profileName.toLowerCase()}`===raw.activeProfile);
    if(matches.length>1)throw new AppError('PROFILE_REQUIRED','Choose an exact profile name from your collected game data.');
    if(matches.length!==1)return {response:unavailable('no_matching_player_and_profile')};
    const p=matches[0]!,identity:CacheIdentity={uuid:p.uuid,name:p.playerName,profile:p.profileName},out:JsonObject={},unavailableObservations:JsonObject={},pagination:JsonObject={},fieldInputs:JsonObject={};
    const connected=raw.activeProfile===`${p.uuid}:${p.profileName.toLowerCase()}`&&now-raw.exportedAt<=maxAge*1000;
    if(live&&!connected)return {response:{...unavailable('collector_not_connected_or_export_too_old'),exportedAt:new Date(raw.exportedAt).toISOString()},identity};
    for(const [key,record] of Object.entries(p.observations)) {
      if(record.readFrom==='collector_ledger'&&key!=='commissionTracking')continue;
      const age=now-record.observedAt;if(age<0||age>=(key==='commissionTracking'?365*86400_000:86400_000)||now-raw.exportedAt>=86400_000&&key!=='commissionTracking')continue;
      let group:ClientSection|undefined,parsed:unknown;
      if(key==='cookie'||key==='godPotion'){group='stats';const result=buff.safeParse(record.values);if(result.success)parsed=result.data;}
      else if(bankFields.some(f=>key===`bank:${f}`)){group='currencies';const field=key.slice(5) as typeof bankFields[number];const result=z.object({[field]:coins}).safeParse(record.values);if(result.success)parsed=result.data;}
      else if(key==='commissions'){group='mining';const result=commissions.safeParse(record.values);if(result.success&&(!result.data.availabilityEvidence||record.readFrom==='opened_menu')&&(result.data.bonusRenewalObservedAt===undefined||result.data.bonusRenewalObservedAt<=record.observedAt))parsed=result.data;}
      else if(key==='commissionTracking'){group='mining';const result=commissionTracking.safeParse(record.values);if(result.success&&record.readFrom==='collector_ledger'&&result.data.ledgerCreatedAt<=record.observedAt&&result.data.referenceDayStart<=record.observedAt&&(result.data.lastRemainingObservedAt??0)<=record.observedAt&&(result.data.bonusRenewalObservedAt??0)<=record.observedAt)parsed=result.data;}
      else if(key==='commissionMenuEvidence'){group='mining';const result=commissionEvidence.safeParse(record.values);if(result.success&&record.readFrom==='opened_menu')parsed=result.data;}
      else if(key==='huntaxe'){group='equipment';const result=z.object({weapon:item}).safeParse(record.values);if(result.success)parsed=result.data;}
      else if(key==='inventory'||key==='toolkit'||/^storage:(?:(?:Small |Medium |Large |Greater |Jumbo )?Backpack(?: \(Slot #\d{1,2}\))?|Ender Chest(?: \(\d+\/\d+\))?|Storage \(\d+\/\d+\))$/.test(key)){group='equipment';const result=observedItems.safeParse(record.values);if(result.success)parsed=result.data;}
      else if(key==='minion'||key==='garden'){group=key==='minion'?'minions':'garden';const result=observedItems.safeParse(record.values);if(result.success)parsed=result.data;}
      else if(key==='liveState'){group='stats';const result=z.object({selectedSlot:z.number().int().min(0).max(8),minecraftHealth:z.number().finite().nonnegative(),minecraftMaxHealth:z.number().finite().nonnegative(),minecraftExperienceLevel:z.number().int().nonnegative(),minecraftExperienceProgress:z.number().finite().min(0).max(1),dungeonHudObserved:z.boolean(),minecraftEffects:z.array(z.object({id:z.string().regex(/^[a-z0-9_.:-]{1,96}$/),amplifier:z.number().int().min(0).max(255),remainingTicksAtObservation:z.number().int().min(-1).max(1e9),infinite:z.boolean(),ambient:z.boolean(),visible:z.boolean()})).max(64)}).safeParse(record.values);if(result.success)parsed=result.data;}
      else if(key==='sidebar'||key==='actionBar'){group='stats';const result=facts.safeParse(record.values);if(result.success)parsed=result.data;}
      else if((menuSections as readonly string[]).includes(key)||key==='tabStats'){group=key==='tabStats'?'stats':key as ClientSection;const result=facts.safeParse(record.values);if(result.success)parsed=result.data;}
      if(!parsed||section&&section!=='api_fields'&&section!=='systems'&&section!==group&&!(section==='dailies'&&['commissions','commissionMenuEvidence','commissionTracking'].includes(key))&&!(section==='foraging'&&key==='tabStats')&&!(section==='storage'&&group==='equipment'))continue;
      const currentTracker=connected&&age<=maxAge*1000&&(raw.observedNow?.includes(key)??(key==='inventory'));
      const current=key!=='commissionTracking'&&currentTracker;
      if(live&&!currentTracker){unavailableObservations[key]={reasonCode:'not_currently_observed_or_too_old',ageSeconds:Math.floor(age/1000),readFrom:record.readFrom};continue;}
      const values={...(parsed as JsonObject)};
      if(Array.isArray(values.items))values.items=(values.items as JsonObject[]).map(i=>({...normalizedClientItem(i),location:key==='inventory'?'inventory':key,equippedState:key==='inventory'?Number(i.slot)>=36&&Number(i.slot)<=39?'minecraft_armor_slot':Number(i.slot)===40?'minecraft_offhand':'carried':null}));
      if(values.weapon)values.weapon=normalizedClientItem(values.weapon as JsonObject);
      fieldInputs[key]={...values};
      for(const name of ['items','facts','entries'])if(Array.isArray(values[name])){const all=values[name] as unknown[];values[name]=all.slice(offset,offset+limit);pagination[key+'.'+name]={offset,limit,total:all.length,returned:(values[name] as unknown[]).length,hasMore:offset+limit<all.length};}
      out[key]={source:'client_observation',status:age>300_000?'stale':'available',observedAt:new Date(record.observedAt).toISOString(),ageSeconds:Math.floor(age/1000),readFrom:record.readFrom,values,coverage:key==='huntaxe'||key.startsWith('bank:')||group==='stats'?'only_the_displayed_field':key==='inventory'?'only_current_player_inventory_slots':'partial_only_viewed_menu',currentStateVerified:current,...(key==='commissionTracking'?{currentTrackerVerified:currentTracker,coverage:'persistent_partial_claim_ledger'}:{}),scope:'member'};
    }
    if(now-raw.exportedAt>=86400_000&&!out.commissionTracking)return {response:unavailable('snapshot_expired_or_future'),identity};
    return {out,unavailableObservations,pagination,fieldInputs,identity,warnings:['Owner-only client observations; they are not Hypixel API responses or independently verified values.','Timers are remaining time when observed, not a live countdown. Gameplay can pause effects.','Current inventory, owner state, selected item attributes and displayed HUD/tab/sidebar facts are passive. Server-unsent fields still require a viewed menu or remain unknown. Unviewed storage and minions remain unknown. Ordinary game observations expire after 24 hours; the latest partial commission ledger remains available as dated evidence for up to 365 days. Each key retains only its latest observation.'],context:{changesSincePreviousObservations:(p.changes??[]).filter(c=>c.observedAt<=now&&now-c.observedAt<86400000),changeCoverage,collectorCoverage:{evictedObservations:raw.evictedObservations??0,exportIntervalMs:raw.exportIntervalMs??5000,onlyReceivedVisibleState:true,completeProfile:false},collectorVersion:raw.collectorVersion,exportedAt:new Date(raw.exportedAt).toISOString(),connectedAtLastExport:raw.activeProfile===`${p.uuid}:${p.profileName.toLowerCase()}`&&now-raw.exportedAt<45000}};
  }
  private report({out,unavailableObservations,pagination,fieldInputs,identity,context,warnings}:Report,live:boolean,maxAge:number,offset:number,limit:number,reasonCode?:string):JsonObject {
    const mappedFields:JsonObject[]=[];
    const fieldCoverage:JsonObject={};
    for(const [key,record] of Object.entries(out)){
      const row=record as JsonObject,mapped=mapGameFields(fieldInputs[key],'client.'+key,'member',Math.min(MAX_OBSERVATION_FIELDS,MAX_FIELDS-mappedFields.length));
      fieldCoverage[key]=mapped.coverage;
      for(const field of mapped.fields as JsonObject[]){
        const name=String(field.path).split('.').at(-1);
        mappedFields.push({...field,source:row.source,observedAt:row.observedAt,currentStateVerified:row.currentStateVerified,
          canonicalApiPath:key.startsWith('bank:')?(name==='personalBankCoins'?'member.profile.bank_account':name==='sharedProfileBankCoins'?'profile.banking.balance':null):null});
      }
    }
    pagination.fields={offset,limit,total:mappedFields.length,returned:mappedFields.slice(offset,offset+limit).length,hasMore:offset+limit<mappedFields.length};
    const {changesSincePreviousObservations,changeCoverage,...collector}=context,observed=Object.keys(out).length>0;
    return {changesSincePreviousObservations,changeCoverage,fields:mappedFields.slice(offset,offset+limit),fieldCoverage,source:'client_observation',status:observed?'partial':'unavailable',reasonCode:reasonCode??(observed?'owner_visible_observations':'no_valid_recent_observations'),player:{uuid:identity.uuid,name:identity.name},profile:{name:identity.profile},mode:live?'live':'latest_observations',apiRequests:0,maxAgeSeconds:maxAge,unavailableObservations,pagination,...collector,observations:out,warnings};
  }
}
