import { getAdminSession } from "@/lib/auth/admin";
import { availablePublicExtractModels } from "@/lib/models/service-availability";
import { EXTRACT_MODEL_BY_ID } from "@/lib/models/extract-catalog";

export const runtime = "nodejs";

export async function GET() {
  if (!await getAdminSession()) return Response.json({ error: { message: "Unauthorized", code: "unauthorized" } }, { status: 401 });
  const models = availablePublicExtractModels();
  return Response.json({ data: models.map((model) => ({ ...model, name: EXTRACT_MODEL_BY_ID.get(model.id)?.label || model.id })) }, { headers: { "cache-control": "no-store" } });
}
