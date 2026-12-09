import { ProviderApiError } from "@/lib/providers/errors";

export interface TranslationRequest {
  q: string;
  source?: string;
  target: string;
  format?: "text" | "html";
}

export interface TranslationResponse {
  translatedText: string;
  detectedLanguage?: {
    confidence: number;
    language: string;
  };
}

export async function requestLibreTranslation(req: TranslationRequest): Promise<TranslationResponse> {
  const url = process.env.LIBRETRANSLATE_API_URL || "https://libretranslate.com/translate";
  const body: Record<string, unknown> = {
    q: req.q,
    source: req.source || "auto",
    target: req.target,
    format: req.format || "text",
  };
  if (process.env.LIBRETRANSLATE_API_KEY) {
    body.api_key = process.env.LIBRETRANSLATE_API_KEY;
  }

  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const errorText = await res.text().catch(() => "");
    throw new ProviderApiError("libre", res.status, errorText || `LibreTranslate request failed with HTTP ${res.status}`);
  }

  const data = await res.json();
  return {
    translatedText: data.translatedText ?? "",
    detectedLanguage: data.detectedLanguage,
  };
}
