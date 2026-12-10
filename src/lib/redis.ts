import { Redis } from "@upstash/redis";
import { env } from "@/lib/env";
let instance: Redis | null = null;
export function getRedis() {
  if (!env.redisUrl || !env.redisToken) throw new Error("Upstash Redis is not configured");
  instance ??= new Redis({ url: env.redisUrl, token: env.redisToken, automaticDeserialization: false });
  return instance;
}
function coordinationKeys(scopes:string[]) {
  return [...(scopes.includes("global")?["fr:v1:leases:global"]:[]), ...scopes.filter(s=>s.startsWith("client:")).map(s=>`fr:v1:leases:${s}`), ...scopes.filter(s=>s.startsWith("provider:")).map(s=>`fr:v1:leases:${s}`)];
}
/**
 * Per-call overrides for providers whose real limits differ from the defaults
 * (5 calls a minute and one call in flight per provider account and binding).
 */
export interface AdmissionLimits { providerPerMinute?: number; bindingPerMinute?: number; providerConcurrency?: number }
export function admissionLimits(scopes:string[], limits:AdmissionLimits={}) {
  const rate=scopes.map(s=>s==="global"?60:s.startsWith("client:")?30:s.startsWith("provider:")?(limits.providerPerMinute??5):s.startsWith("binding:")?(limits.bindingPerMinute??5):5);
  const concurrency=coordinationKeys(scopes).map(k=>k==="fr:v1:leases:global"?8:k.startsWith("fr:v1:leases:client:")?3:(limits.providerConcurrency??1));
  return {rate,concurrency};
}
export async function checkAdmission(scopes: string[], leaseId: string, limits: AdmissionLimits = {}) {
  const redis=getRedis();const rateKeys=scopes.map(s=>`fr:v1:rate:${s}`);const leaseKeys=coordinationKeys(scopes);const keys=[...rateKeys,...leaseKeys];
  const script=`
local now=tonumber(ARGV[1]);local lease=ARGV[2];local rn=tonumber(ARGV[3])
for i=1,rn do redis.call('ZREMRANGEBYSCORE',KEYS[i],'-inf',now-60000);if redis.call('ZCARD',KEYS[i])>=tonumber(ARGV[i+3]) then return {0,60} end end
for i=rn+1,#KEYS do redis.call('ZREMRANGEBYSCORE',KEYS[i],'-inf',now);if redis.call('ZCARD',KEYS[i])>=tonumber(ARGV[i+3]) then return {0,2} end end
for i=1,rn do redis.call('ZADD',KEYS[i],now,lease);redis.call('EXPIRE',KEYS[i],120) end
for i=rn+1,#KEYS do redis.call('ZADD',KEYS[i],now+330000,lease);redis.call('EXPIRE',KEYS[i],360) end
return {1,0}`;
  const {rate,concurrency}=admissionLimits(scopes,limits);
  const result=await redis.eval(script,keys,[String(Date.now()),leaseId,String(rateKeys.length),...rate.map(String),...concurrency.map(String)]) as number[];
  return {allowed:Number(result[0])===1,retryAfter:Number(result[1]||1)};
}
/** Claims a per-key spacing window. Returns 0 when the caller may go now, or the milliseconds to wait. */
export async function claimPace(key:string, intervalMs:number) {
  const redis=getRedis();
  const script="if redis.call('SET',KEYS[1],'1','NX','PX',ARGV[1]) then return 0 end;local t=redis.call('PTTL',KEYS[1]);if t<0 then return 1 end;return t";
  return Math.max(0, Number(await redis.eval(script,[key],[String(intervalMs)])));
}
/** Frees a request's concurrency leases in one round trip: one command against the monthly Redis allowance, not one per lease. */
export async function releaseAdmission(scopes:string[],leaseId:string){const keys=coordinationKeys(scopes);if(!keys.length)return;await getRedis().eval("for i=1,#KEYS do redis.call('ZREM',KEYS[i],ARGV[1]) end return #KEYS",keys,[leaseId]);}
export async function useDailyBudget(id:string,limit:number){return useDailyBudgets([{id,limit}]);}
export async function useDailyBudgets(scopes:Array<{id:string;limit:number}>){const redis=getRedis();const day=new Date().toISOString().slice(0,10);const keys=scopes.map(s=>`fr:v1:jev:daily:${day}:${s.id}`);const script="local values={};for i=1,#KEYS do local n=tonumber(redis.call('GET',KEYS[i]) or '0');if n>=tonumber(ARGV[i]) then return 0 end end;for i=1,#KEYS do local n=redis.call('INCR',KEYS[i]);if n==1 then redis.call('EXPIRE',KEYS[i],172800) end end;return 1";return Number(await redis.eval(script,keys,scopes.map(s=>String(s.limit))))===1;}
/** Atomically claim one sign-in attempt against the per-source and shared windows. */
export async function beginLoginAttempt(ip:string){
  const script="local per=tonumber(redis.call('GET',KEYS[1]) or '0');local all=tonumber(redis.call('GET',KEYS[2]) or '0');if per>=tonumber(ARGV[1]) or all>=tonumber(ARGV[2]) then return 0 end;per=redis.call('INCR',KEYS[1]);if per==1 then redis.call('EXPIRE',KEYS[1],900) end;all=redis.call('INCR',KEYS[2]);if all==1 then redis.call('EXPIRE',KEYS[2],900) end;return 1";
  return Number(await getRedis().eval(script,[`fr:v1:login:${ip}`,"fr:v1:login:global"],[5,50]))===1;
}
/** Clear the per-source window after a successful sign-in; the shared window expires on its own. */
export async function clearLoginFailures(ip:string){await getRedis().del(`fr:v1:login:${ip}`);}
/** Takes a named lock held by `owner` for `ttlMs`; returns false when someone else holds it. */
export async function acquireLock(key: string, owner: string, ttlMs: number) {
  return (await getRedis().set(key, owner, { nx: true, px: ttlMs })) === "OK";
}
/** Releases a lock only if `owner` still holds it. */
export async function releaseLock(key: string, owner: string) {
  await getRedis().eval("if redis.call('GET',KEYS[1])==ARGV[1] then return redis.call('DEL',KEYS[1]) end return 0", [key], [owner]);
}
/** Asks the holder of lock `key` to stop: flags its owner for `ttlMs`. Returns the owner, or null when no one holds it. */
export async function flagLockHolderToStop(key: string, ttlMs: number) {
  const owner = await getRedis().get<string>(key);
  if (!owner) return null;
  await getRedis().set(`${key}:stop:${owner}`, "1", { px: ttlMs });
  return owner;
}
/** Whether someone asked `owner`, the holder of lock `key`, to stop. */
export async function stopRequested(key: string, owner: string) {
  return Boolean(await getRedis().get(`${key}:stop:${owner}`));
}
