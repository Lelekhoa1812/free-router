import { getDb } from "@/lib/db";
import { getRedis } from "@/lib/redis";
export const runtime="nodejs";
// A script, not PING or GET: Upstash still answers those once the monthly command allowance is spent, while the scripts every request needs are refused.
export async function GET(){const checks=await Promise.allSettled([(async()=>{const db=await getDb();await db.command({ping:1});return true})(),(async()=>{await getRedis().eval("return 1",[],[]);return true})()]);const mongo=checks[0].status==="fulfilled",redis=checks[1].status==="fulfilled",ready=mongo&&redis;return Response.json({status:ready?"ready":"degraded",dependencies:{mongo:mongo?"ready":"unavailable",redis:redis?"ready":"unavailable"}},{status:ready?200:503,headers:{"cache-control":"no-store"}})}
