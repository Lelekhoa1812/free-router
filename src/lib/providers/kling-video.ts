import { ProviderApiError } from "@/lib/providers/errors";

export interface VideoGenerationRequest {
  prompt: string;
  duration?: number;
  aspect_ratio?: "16:9" | "9:16" | "1:1";
  mode?: "std" | "pro";
}

export interface VideoGenerationResponse {
  id: string;
  status: "queued" | "processing" | "succeeded" | "failed";
  video_url?: string;
  created_at: number;
}

export async function requestKlingVideo(req: VideoGenerationRequest): Promise<VideoGenerationResponse> {
  const apiKey = process.env.KLING_API_KEY;
  const endpoint = process.env.KLING_API_URL || "https://api.klingai.com/v1/videos/text2video";

  const res = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(apiKey ? { "Authorization": `Bearer ${apiKey}` } : {}),
    },
    body: JSON.stringify({
      prompt: req.prompt,
      duration: req.duration || 5,
      aspect_ratio: req.aspect_ratio || "16:9",
      mode: req.mode || "std",
    }),
  });

  if (!res.ok) {
    const errorText = await res.text().catch(() => "");
    throw new ProviderApiError("kling", res.status, errorText || `Kling video generation failed with HTTP ${res.status}`);
  }

  const data = await res.json();
  return {
    id: data.data?.task_id || data.id || `kling-${Date.now()}`,
    status: data.data?.task_status || data.status || "queued",
    video_url: data.data?.task_result?.videos?.[0]?.url || data.video_url,
    created_at: Math.floor(Date.now() / 1000),
  };
}
