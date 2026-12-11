import { availablePublicModels } from "@/lib/models/availability";
import { authenticateClient } from "@/lib/auth/client";
import { env } from "@/lib/env";
import { availablePublicEmbeddingModels } from "@/lib/models/embedding-availability";
import { OPENROUTER_DECISION_MODELS } from "@/lib/models/decision-catalog";
import { chatDeciderModels, CHAT_DECIDER_ALIAS } from "@/lib/decisions/chat-decider-models";
import { humanizerModels, HUMANIZER_ALIAS } from "@/lib/humanizer/models";
import { IMAGE_MODELS } from "@/lib/models/image-catalog";
import { availablePublicDocumentModels, availablePublicRerankModels } from "@/lib/models/retrieval-availability";
import { availablePublicExtractModels, availablePublicModerationModels, availablePublicSearchModels, availablePublicTranslationModels } from "@/lib/models/service-availability";
const noStore = { "cache-control": "no-store" };

export async function GET(request: Request) {
  const type = new URL(request.url).searchParams.get("type");
  const scope = type === "humanizer" ? "chat" : type === "decision" ? "decisions" : type === "embedding" ? "embeddings" : type === "rerank" ? "rerank" : type === "document" ? "documents" : type === "image" ? "images" : type === "moderation" ? "moderation" : type === "extract" ? "extract" : type === "translation" ? "translation" : type === "search" ? "search" : ["chat", "responses", "embeddings"];
  const auth = await authenticateClient(request, scope);
  if ("error" in auth) {
    const status = auth.error === "invalid_api_key" ? 401 : 403;
    return Response.json({ error: { message: status === 401 ? "Invalid API key" : "API key cannot access this request", type: status === 401 ? "authentication_error" : "invalid_request_error", code: auth.error || "insufficient_scope" } }, { status, headers: noStore });
  }

  if (type === "humanizer") {
    const now = Math.floor(Date.now() / 1000);
    const data = [{ id: HUMANIZER_ALIAS, object: "model", created: now, owned_by: "freerouter", name: "FreeRouter humanizer (tries eligible chat models in order)" }, ...humanizerModels().map((model) => ({ id: model.id, object: "model", created: now, owned_by: model.provider, name: model.label, context_window: model.context }))];
    return Response.json({ object: "list", data: data.filter((model) => model.id === HUMANIZER_ALIAS || !auth.key.models || auth.key.models.includes("*") || auth.key.models.includes(model.id)) }, { headers: noStore });
  }

  if (type === "image") {
    const now = Math.floor(Date.now() / 1000);
    const data = IMAGE_MODELS.filter((model) => model.status === "ready").map((model) => ({ id: model.id, object: "model", created: now, owned_by: model.provider, name: model.label }));
    return Response.json({ object: "list", data: data.filter((model) => !auth.key.models || auth.key.models.includes("*") || auth.key.models.includes(model.id)) }, { headers: noStore });
  }

  if (type === "moderation" || type === "extract" || type === "translation" || type === "search") {
    try {
      const models = type === "moderation" ? await availablePublicModerationModels()
        : type === "extract" ? availablePublicExtractModels()
        : type === "translation" ? availablePublicTranslationModels()
        : await availablePublicSearchModels();
      return Response.json({ object: "list", data: models.filter((model) => !auth.key.models || auth.key.models.includes("*") || auth.key.models.includes(model.id)) }, { headers: noStore });
    } catch {
      return Response.json({ error: { message: "Model availability is temporarily unavailable", type: "server_error", code: "model_registry_unavailable" } }, { status: 503, headers: noStore });
    }
  }

  if (type === "decision") {
    const now = Math.floor(Date.now() / 1000);
    const openRouter = OPENROUTER_DECISION_MODELS.filter((model) => model.status === "ready").map((model) => ({ id: model.id, object: "model", created: now, owned_by: "openrouter", name: model.label }));
    let jev: Array<{ id: string }> = [];
    if (env.jevKey) {
      try {
        const response = await fetch("https://api.typesafe.ai/v1/models", { headers: { authorization: `Bearer ${env.jevKey}` }, cache: "no-store", signal: AbortSignal.timeout(10000) });
        const result = await response.json() as any;
        jev = (result.models || []).map((model: any) => ({ id: `jev/${model.name}`, object: "model", created: now, owned_by: "jev", ...model }));
      } catch {
        jev = [];
      }
    }
    const chat = [{ id: CHAT_DECIDER_ALIAS, object: "model", created: now, owned_by: "freerouter", name: "FreeRouter chat decider (tries eligible chat models in order)" }, ...chatDeciderModels().map((model) => ({ id: model.id, object: "model", created: now, owned_by: model.provider, name: `${model.label} (chat decider)` }))];
    const data = [...jev, ...openRouter, ...chat].filter((model) => !auth.key.models || auth.key.models.includes("*") || auth.key.models.includes(model.id));
    return Response.json({ object: "list", data }, { headers: noStore });
  }

  if (type === "embedding") {
    try {
      const models = await availablePublicEmbeddingModels();
      return Response.json({ object: "list", data: models.filter((model) => !auth.key.models || auth.key.models.includes("*") || auth.key.models.includes(model.id)) }, { headers: noStore });
    } catch {
      return Response.json({ error: { message: "Embedding model availability is temporarily unavailable", type: "server_error", code: "model_registry_unavailable" } }, { status: 503, headers: noStore });
    }
  }

  if (type === "rerank" || type === "document") {
    try {
      const models = type === "rerank" ? await availablePublicRerankModels() : await availablePublicDocumentModels();
      return Response.json({ object: "list", data: models.filter((model) => !auth.key.models || auth.key.models.includes("*") || auth.key.models.includes(model.id)) }, { headers: noStore });
    } catch {
      return Response.json({ error: { message: "Model availability is temporarily unavailable", type: "server_error", code: "model_registry_unavailable" } }, { status: 503, headers: noStore });
    }
  }

  try {
    const [models, embeddings] = await Promise.all([
      auth.key.scopes.some((scope) => scope === "chat" || scope === "responses") ? availablePublicModels() : Promise.resolve([]),
      auth.key.scopes.includes("embeddings") ? availablePublicEmbeddingModels() : Promise.resolve([]),
    ]);
    const allowed = (model: { id: string }) => !auth.key.models || auth.key.models.includes("*") || auth.key.models.includes(model.id);
    return Response.json({ object: "list", data: [...models, ...embeddings].filter(allowed) }, { headers: noStore });
  } catch {
    return Response.json({ error: { message: "Model availability is temporarily unavailable", type: "server_error", code: "model_registry_unavailable" } }, { status: 503, headers: noStore });
  }
}
