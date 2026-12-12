import { getAdminSession } from "@/lib/auth/admin";
import { getDb } from "@/lib/db";
import { getConfigurationStatus } from "@/lib/env";
export const runtime="nodejs";
export async function GET(){if(!await getAdminSession())return Response.json({error:"unauthorized"},{status:401});let mongo=false;try{const db=await getDb();await db.command({ping:1});mongo=true}catch{}return Response.json({configuration:getConfigurationStatus(),checks:{mongo},checkedAt:new Date().toISOString()},{headers:{"cache-control":"no-store"}})}
