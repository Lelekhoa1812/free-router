import { getDb } from "@/lib/db";
export const runtime="nodejs";
// Coordination state (rate windows, leases, quota) lives in MongoDB, so MongoDB is the only dependency every request needs.
export async function GET(){let mongo=false;try{const db=await getDb();await db.command({ping:1});mongo=true}catch{}return Response.json({status:mongo?"ready":"degraded",dependencies:{mongo:mongo?"ready":"unavailable"}},{status:mongo?200:503,headers:{"cache-control":"no-store"}})}
