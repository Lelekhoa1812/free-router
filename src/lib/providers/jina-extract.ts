import { ProviderApiError } from "@/lib/providers/errors";

export interface ExtractRequest {
  url: string;
}

export interface ExtractResponse {
  url: string;
  title?: string;
  content: string;
}

export async function requestJinaExtract(req: ExtractRequest): Promise<ExtractResponse> {
  const apiKey = process.env.JINA_API_KEY;
  const targetUrl = req.url.startsWith("http") ? req.url : `https://${req.url}`;
  const endpoint = `https://r.jina.ai/${targetUrl}`;

  const headers: Record<string, string> = {
    "Accept": "application/json",
  };
  if (apiKey) {
    headers["Authorization"] = `Bearer ${apiKey}`;
  }

  const res = await fetch(endpoint, {
    method: "GET",
    headers,
  });

  if (!res.ok) {
    const errorText = await res.text().catch(() => "");
    throw new ProviderApiError("jina", res.status, errorText || `Jina reader extract failed with HTTP ${res.status}`);
  }

  const data = await res.json().catch(async () => {
    const text = await res.text();
    return { data: { content: text } };
  });

  const content = data.data?.content || data.content || (typeof data === "string" ? data : JSON.stringify(data));
  const title = data.data?.title || data.title || "";

  return {
    url: req.url,
    title,
    content,
  };
}
