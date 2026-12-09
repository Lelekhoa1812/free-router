import { getAdminSession } from "@/lib/auth/admin";
import { getDb } from "@/lib/db";
import { parseRequestFilters, requestMatch } from "@/lib/usage/summary";

export async function GET(request: Request) {
  if (!await getAdminSession()) return Response.json({ error: "unauthorized" }, { status: 401 });
  const filters = parseRequestFilters(new URL(request.url).searchParams);
  try {
    const docs = await (await getDb()).collection("requests")
      .find(requestMatch(filters), { projection: { content: 0, prompt: 0, completion: 0, usage: 0 } })
      .sort({ createdAt: -1 })
      .limit(100)
      .toArray();
    return Response.json(docs.map(d => ({ ...d, _id: String(d._id) })), { headers: { "cache-control": "no-store" } });
  } catch {
    return Response.json({ error: "requests_unavailable" }, { status: 503, headers: { "cache-control": "no-store" } });
  }
}
