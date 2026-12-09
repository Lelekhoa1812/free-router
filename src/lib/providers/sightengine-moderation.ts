import { ProviderApiError } from "@/lib/providers/errors";

export interface ModerationRequest {
  input: string;
  categories?: string[];
}

export interface ModerationCategoryResult {
  flagged: boolean;
  score: number;
}

export interface ModerationResponse {
  id: string;
  flagged: boolean;
  categories: Record<string, boolean>;
  category_scores: Record<string, number>;
}

export async function requestSightengineModeration(req: ModerationRequest): Promise<ModerationResponse> {
  const apiUser = process.env.SIGHTENGINE_API_USER;
  const apiSecret = process.env.SIGHTENGINE_API_SECRET;
  const endpoint = "https://api.sightengine.com/1.0/text/check.json";

  const params = new URLSearchParams();
  params.append("text", req.input);
  params.append("lang", "en");
  params.append("mode", "rules");
  if (apiUser && apiSecret) {
    params.append("api_user", apiUser);
    params.append("api_secret", apiSecret);
  }

  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: params.toString(),
  });

  if (!res.ok) {
    const errorText = await res.text().catch(() => "");
    throw new ProviderApiError("sightengine", res.status, errorText || `Sightengine moderation failed with HTTP ${res.status}`);
  }

  const data = await res.json();
  const profanity = data.profanity?.matches?.length > 0;
  const personalData = data.personal_email?.length > 0 || data.link?.length > 0;
  const flagged = Boolean(profanity || personalData || data.status === "failure");

  return {
    id: `mod-${Date.now()}`,
    flagged,
    categories: {
      profanity: Boolean(profanity),
      personal_data: Boolean(personalData),
      sexual: false,
      hate: false,
      harassment: false,
      self_harm: false,
      sexual_minors: false,
      violence: false,
    },
    category_scores: {
      profanity: profanity ? 0.95 : 0.01,
      personal_data: personalData ? 0.90 : 0.01,
      sexual: 0.01,
      hate: 0.01,
      harassment: 0.01,
      self_harm: 0.01,
      sexual_minors: 0.01,
      violence: 0.01,
    },
  };
}
