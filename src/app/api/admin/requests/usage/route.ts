import { getAdminSession } from "@/lib/auth/admin";
import { getDb } from "@/lib/db";
import { parseRequestFilters, readUsageSummary } from "@/lib/usage/summary";

export async function GET(request: Request) {
  if (!await getAdminSession()) return Response.json({ error: "unauthorized" }, { status: 401, headers: { "cache-control": "no-store" } });
  const filters = parseRequestFilters(new URL(request.url).searchParams);
  try {
    const summary = await readUsageSummary(await getDb(), filters);
    return Response.json(summary, { headers: { "cache-control": "no-store" } });
  } catch {
    return Response.json({ error: "usage_unavailable" }, { status: 503, headers: { "cache-control": "no-store" } });
  }
}
