/**
 * Explicit extraction bindings. Reader is keyless, so it has no Providers slot and
 * no alias: a caller names `jina/reader` or gets a model_not_found error.
 */
export interface ExtractModelProfile {
  id: string;
  kind: "extract";
  provider: "jina";
  upstream: string;
  label: string;
  status: "ready" | "unavailable";
  evidence: string;
}

export const EXTRACT_MODELS: ExtractModelProfile[] = [
  {
    id: "jina/reader",
    kind: "extract",
    provider: "jina",
    upstream: "reader",
    label: "Jina Reader (keyless)",
    status: "ready",
    evidence: "Live keyless GET https://r.jina.ai/https://example.com with Accept: application/json returned HTTP 200, code 200 and data.content on 9 December 2026. Free without a key at 20 requests a minute; keys bill tokens and are not used.",
  },
];

export const EXTRACT_MODEL_BY_ID = new Map(EXTRACT_MODELS.map((model) => [model.id, model]));
