import { jsonError } from "@/lib/http";
import { checkImageForModel, type ImageRequest } from "@/lib/image-requests";
import { IMAGE_MODEL_BY_ID } from "@/lib/models/image-catalog";
import { cloudflareImage } from "@/lib/providers/cloudflare-images";
import { dispatchProviderRequest } from "@/lib/providers/provider-routing";

/** Runs one validated image request on a named Workers AI model. Public and Playground routes share it. */
export async function runImageGeneration(input: { requestId: string; clientId: string; body: ImageRequest }): Promise<Response> {
  const model = IMAGE_MODEL_BY_ID.get(input.body.model);
  if (!model || model.status !== "ready") return jsonError(404, "Image model not found.", "model_not_found", input.requestId, "model");

  const modelError = checkImageForModel(model, input.body);
  if (modelError) return jsonError(400, modelError.message, modelError.code, input.requestId, modelError.param);

  const dispatched = await dispatchProviderRequest({
    requestId: input.requestId,
    clientId: input.clientId,
    protocol: "images.generations",
    model,
    call: (credential, signal) => cloudflareImage(credential, model, input.body, signal),
  });
  if (!dispatched.ok) return dispatched.response;
  await dispatched.release();

  return Response.json({ created: Math.floor(Date.now() / 1000), data: [{ b64_json: dispatched.value }] }, {
    headers: {
      "cache-control": "no-store",
      "x-request-id": input.requestId,
      "x-freerouter-resolved-model": model.id,
      "x-freerouter-account-slot": String(dispatched.credential.slot),
    },
  });
}
