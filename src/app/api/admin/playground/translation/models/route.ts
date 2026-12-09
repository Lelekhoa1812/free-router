import { getAdminSession } from "@/lib/auth/admin";
import { availablePublicTranslationModels } from "@/lib/models/service-availability";
import { TRANSLATION_MODEL_BY_ID } from "@/lib/models/translation-catalog";

export const runtime = "nodejs";

export async function GET() {
  if (!await getAdminSession()) return Response.json({ error: { message: "Unauthorized", code: "unauthorized" } }, { status: 401 });
  const models = availablePublicTranslationModels();
  return Response.json({ data: models.map((model) => ({ ...model, name: TRANSLATION_MODEL_BY_ID.get(model.id)?.label || model.id })) }, { headers: { "cache-control": "no-store" } });
}
