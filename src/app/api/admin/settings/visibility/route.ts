import { getAdminSession } from "@/lib/auth/admin";
import { getDb } from "@/lib/db";
import { readJson, sameOrigin } from "@/lib/http";
import { DEFAULT_DASHBOARD_VISIBILITY, parseVisibility, resolveVisibility, VISIBILITY_SETTING_ID } from "@/lib/dashboard-visibility";

export const runtime = "nodejs";
const noStore = { "cache-control": "no-store" };

/** Which providers and models the dashboard hides. Display only: routing and /v1 are unchanged. */
export async function GET() {
  if (!await getAdminSession()) return Response.json({ error: "unauthorized" }, { status: 401 });
  try {
    const stored = await (await getDb()).collection("settings").findOne({ _id: VISIBILITY_SETTING_ID as any });
    return Response.json({ ...resolveVisibility(stored), defaults: DEFAULT_DASHBOARD_VISIBILITY }, { headers: noStore });
  } catch {
    // Without the store the owner's defaults still apply, so hidden entries stay hidden.
    return Response.json({ ...DEFAULT_DASHBOARD_VISIBILITY, source: "default", defaults: DEFAULT_DASHBOARD_VISIBILITY, degraded: true }, { headers: noStore });
  }
}

export async function PUT(request: Request) {
  if (!await getAdminSession()) return Response.json({ error: "unauthorized" }, { status: 401 });
  if (!sameOrigin(request)) return Response.json({ error: "cross_origin_request" }, { status: 403 });
  let body: unknown;
  try { body = await readJson(request); } catch { return Response.json({ error: "invalid_json" }, { status: 400 }); }
  const parsed = parseVisibility(body);
  if (parsed.error) return Response.json({ error: parsed.error }, { status: 400 });
  try {
    const db = await getDb();
    await db.collection("settings").updateOne({ _id: VISIBILITY_SETTING_ID as any }, { $set: { ...parsed.visibility, updatedAt: new Date() } }, { upsert: true });
    await db.collection("audit_events").insertOne({ action: "dashboard-visibility-updated", providers: parsed.visibility!.providers, models: parsed.visibility!.models, createdAt: new Date(), expiresAt: new Date(Date.now() + 30 * 86400000) });
    return Response.json({ ...parsed.visibility, source: "saved", defaults: DEFAULT_DASHBOARD_VISIBILITY }, { headers: noStore });
  } catch {
    return Response.json({ error: "settings_unavailable" }, { status: 503 });
  }
}
