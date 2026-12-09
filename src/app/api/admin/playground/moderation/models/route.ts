import { getAdminSession } from "@/lib/auth/admin";
import { availablePublicModerationModels } from "@/lib/models/service-availability";
import { MODERATION_MODEL_BY_ID } from "@/lib/models/moderation-catalog";

export const runtime = "nodejs";

export async function GET() {
  if (!await getAdminSession()) return Response.json({ error: { message: "Unauthorized", code: "unauthorized" } }, { status: 401 });
  try {
    const models = await availablePublicModerationModels();
    return Response.json({ data: models.map((model) => ({ ...model, name: MODERATION_MODEL_BY_ID.get(model.id)?.label || model.id })) }, { headers: { "cache-control": "no-store" } });
  } catch {
    return Response.json({ error: { message: "Moderation models are unavailable", code: "model_registry_unavailable" } }, { status: 503 });
  }
}
