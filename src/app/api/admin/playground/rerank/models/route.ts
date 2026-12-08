import { getAdminSession } from "@/lib/auth/admin";
import { availablePublicRerankModels } from "@/lib/models/retrieval-availability";
import { RERANK_MODEL_BY_ID } from "@/lib/models/retrieval-catalog";

export const runtime = "nodejs";

export async function GET() {
  if (!await getAdminSession()) return Response.json({ error: { message: "Unauthorized", code: "unauthorized" } }, { status: 401 });
  try {
    const models = await availablePublicRerankModels();
    return Response.json({ data: models.map((model) => ({ ...model, name: RERANK_MODEL_BY_ID.get(model.id)?.label || model.id })) }, { headers: { "cache-control": "no-store" } });
  } catch {
    return Response.json({ error: { message: "Rerank models are unavailable", code: "model_registry_unavailable" } }, { status: 503 });
  }
}
