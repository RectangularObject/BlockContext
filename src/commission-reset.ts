import {at,object,type JsonObject} from './types.js';
export const COMMISSION_RESET_REFERENCE={utcHour:5,utcMinute:0,expectedDailyBonuses:4,serverVerified:false,source:'https://github.com/NotEnoughUpdates/NotEnoughUpdates/blob/9b1fcfebc646e9fb69f99006327faa3e734e5f51/src/main/java/io/github/moulberry/notenoughupdates/overlays/TimersOverlay.java',dailyBonusSource:'https://hypixel.net/threads/skyblock-patch-0-11-dwarven-mines.3749492/',basis:'community_reset_reference_and_historical_official_daily_bonus_rule'} as const;
export function referenceDayStart(now:number){return Math.floor((now-18_000_000)/86_400_000)*86_400_000+18_000_000;}
export function commissionResetAssessment(client:JsonObject,now:number):JsonObject {
 const record=object(at(client,'observations','commissionTracking')),ledger=object(record.values),current=object(at(client,'observations','commissions')),values=object(current.values);
 const last=typeof ledger.lastRemainingObservedAt==='number'?ledger.lastRemainingObservedAt:typeof current.observedAt==='string'?Date.parse(current.observedAt):null;
 const expected=referenceDayStart(now),after=typeof ledger.bonusRenewalAfter==='number'?ledger.bonusRenewalAfter:null,by=typeof ledger.bonusRenewalObservedAt==='number'?ledger.bonusRenewalObservedAt:null;
 const window=after!==null&&by!==null?{after:new Date(after).toISOString(),by:new Date(by).toISOString(),widthMilliseconds:by-after,referenceBoundaryFallsInside:after<referenceDayStart(by)&&referenceDayStart(by)<=by,exactServerResetTimeKnown:false}:null;
 return {expectedLastResetAt:new Date(expected).toISOString(),expectedNextResetAt:new Date(expected+86_400_000).toISOString(),expectedDailyBonuses:4,reference:COMMISSION_RESET_REFERENCE,
  resetSinceLastCountObservation:last!==null?referenceDayStart(last)!==expected:null,bonusReplenishmentObserved:window!==null,lastObservedReplenishment:window,
  actualRemainingBonuses:current.currentStateVerified===true?values.remainingBonusCommissions??null:null,
  countStatus:current.currentStateVerified===true&&values.remainingBonusCommissions!==undefined?'known_current_observation':'unknown_requires_game_counter_or_complete_claim_coverage',
  observedBonusClaimsInReferenceDay:ledger.referenceDayStart===expected?ledger.observedBonusClaimsInReferenceDay??null:null,
  referenceDayIsVerifiedServerDay:false,persistentObservedClaims:ledger.persistentObservedClaims??null,persistentObservedBonusClaims:ledger.persistentObservedBonusClaims??null,
  persistenceAvailable:ledger.persistenceAvailable??null,completeDailyClaimCount:false,reasonCode:'expected_reset_does_not_establish_actual_reset_or_four_remaining'};
}
