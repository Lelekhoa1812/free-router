import { getAdminSession } from "@/lib/auth/admin";
import { IMAGE_MODELS } from "@/lib/models/image-catalog";

export const runtime = "nodejs";

export async function GET() {
  if (!await getAdminSession()) return Response.json({ error: { message: "Unauthorized", code: "unauthorized" } }, { status: 401 });
  const data = IMAGE_MODELS.filter((model) => model.status === "ready").map((model) => ({ id: model.id, name: model.label, provider: model.provider, kind: model.kind, input: model.input }));
  return Response.json({ data }, { headers: { "cache-control": "no-store" } });
}
