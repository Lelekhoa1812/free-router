import { ProviderApiError } from "@/lib/providers/errors";

export interface SearchRequest {
  q: string;
  num?: number;
  gl?: string;
  hl?: string;
}

export interface SearchResultItem {
  title: string;
  link: string;
  snippet?: string;
  position?: number;
}

export interface SearchResponse {
  query: string;
  organic: SearchResultItem[];
  knowledgeGraph?: Record<string, unknown>;
  answerBox?: Record<string, unknown>;
}

export async function requestSerperSearch(req: SearchRequest): Promise<SearchResponse> {
  const apiKey = process.env.SERPER_API_KEY;
  const url = "https://google.serper.dev/search";

  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(apiKey ? { "X-API-KEY": apiKey } : {}),
    },
    body: JSON.stringify({
      q: req.q,
      num: req.num || 10,
      gl: req.gl,
      hl: req.hl,
    }),
  });

  if (!res.ok) {
    const errorText = await res.text().catch(() => "");
    throw new ProviderApiError("serper", res.status, errorText || `Serper search failed with HTTP ${res.status}`);
  }

  const data = await res.json();
  return {
    query: req.q,
    organic: (data.organic || []).map((item: any, idx: number) => ({
      title: item.title ?? "",
      link: item.link ?? "",
      snippet: item.snippet ?? "",
      position: item.position ?? idx + 1,
    })),
    knowledgeGraph: data.knowledgeGraph,
    answerBox: data.answerBox,
  };
}
