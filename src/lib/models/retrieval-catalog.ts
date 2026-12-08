/**
 * NVIDIA retrieval models served from NVIDIA's retrieval host rather than the
 * chat host. Like the embedding catalog, IDs are concrete: no alias or fallback
 * model is valid on these routes.
 */
export interface RerankModelProfile {
  id: string;
  provider: "nvidia";
  upstream: string;
  label: string;
  /** Each query and passage pair must fit this window; NVIDIA rejects longer pairs unless truncate=END. */
  maxPairTokens: number;
  status: "ready" | "experimental" | "unavailable";
  evidence: string;
}

export interface DocumentModelProfile {
  id: string;
  provider: "nvidia";
  upstream: string;
  label: string;
  /** NVIDIA's documented default output budget and hard cap for this parser. */
  maxOutputTokens: number;
  status: "ready" | "experimental" | "unavailable";
  evidence: string;
}

export const RERANK_MODELS: RerankModelProfile[] = [
  {
    id: "nvidia/nvidia/nemotron-3.5-rerank-8b",
    provider: "nvidia",
    upstream: "nvidia/nemotron-3.5-rerank-8b",
    label: "Nemotron 3.5 Rerank 8B",
    maxPairTokens: 10240,
    status: "ready",
    evidence: "Live NVIDIA reranking call returned one ranking per passage with a configured NIM key on 8 December 2026.",
  },
  {
    id: "nvidia/nvidia/nemotron-3.5-rerank-1b",
    provider: "nvidia",
    upstream: "nvidia/nemotron-3.5-rerank-1b",
    label: "Nemotron 3.5 Rerank 1B",
    maxPairTokens: 10240,
    status: "ready",
    evidence: "Live NVIDIA reranking call returned one ranking per passage with a configured NIM key on 8 December 2026.",
  },
];

export const DOCUMENT_MODELS: DocumentModelProfile[] = [
  {
    id: "nvidia/nvidia/nemotron-3.5-parse",
    provider: "nvidia",
    upstream: "nvidia/nemotron-3.5-parse",
    label: "Nemotron 3.5 Parse",
    maxOutputTokens: 9000,
    status: "ready",
    evidence: "Live NVIDIA parse call returned Markdown with layout tokens and usage for a PNG page on 8 December 2026.",
  },
];

export const RERANK_MODEL_BY_ID = new Map(RERANK_MODELS.map((model) => [model.id, model]));
export const DOCUMENT_MODEL_BY_ID = new Map(DOCUMENT_MODELS.map((model) => [model.id, model]));
