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
    label: "Jina Reader (URL to Markdown)",
    status: "ready",
    evidence: "Free URL extraction to LLM-ready markdown format without registration.",
  },
];

export const EXTRACT_MODEL_BY_ID = new Map(EXTRACT_MODELS.map((m) => [m.id, m]));
