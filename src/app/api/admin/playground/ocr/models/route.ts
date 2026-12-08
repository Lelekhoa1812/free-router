import { getAdminSession } from "@/lib/auth/admin";
import { OCR_MODELS } from "@/lib/models/ocr-catalog";

export const runtime = "nodejs";

export async function GET() {
  if (!await getAdminSession()) return Response.json({ error: { message: "Unauthorized", code: "unauthorized" } }, { status: 401 });
  const data = OCR_MODELS.filter((model) => model.status === "ready").map((model) => ({ id: model.id, name: model.label, provider: model.provider, kind: model.kind, tier: model.tier, max_pages: model.maxPages }));
  return Response.json({ data }, { headers: { "cache-control": "no-store" } });
}
