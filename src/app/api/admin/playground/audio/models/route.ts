import { getAdminSession } from "@/lib/auth/admin";
import { SPEECH_MODELS, TRANSCRIPTION_MODELS } from "@/lib/models/audio-catalog";

export const runtime = "nodejs";

export async function GET() {
  if (!await getAdminSession()) return Response.json({ error: { message: "Unauthorized", code: "unauthorized" } }, { status: 401 });
  const speech = SPEECH_MODELS.filter((model) => model.status === "ready").map((model) => ({ id: model.id, name: model.label, provider: model.provider, kind: model.kind, tier: model.tier }));
  const transcription = TRANSCRIPTION_MODELS.filter((model) => model.status === "ready").map((model) => ({ id: model.id, name: model.label, provider: model.provider, kind: model.kind, tier: model.tier }));
  return Response.json({ data: [...speech, ...transcription] }, { headers: { "cache-control": "no-store" } });
}
