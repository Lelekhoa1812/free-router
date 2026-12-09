export interface ImageModelProfile {
  id: string;
  kind: "image";
  provider: "cloudflare";
  upstream: string;
  label: string;
  /** flux-1 takes a JSON body with steps; flux-2 takes a multipart form with width and height. */
  input: "json" | "multipart";
  status: "ready" | "unavailable";
  evidence: string;
}

/**
 * Explicit Workers AI image bindings. Each ID is concrete: no alias or automatic
 * routing applies on the image route. Every row was called live through the
 * Workers AI run endpoint on 9 December 2026 before it was marked ready.
 */
export const IMAGE_MODELS: ImageModelProfile[] = [
  {
    id: "cloudflare/flux-1-schnell",
    kind: "image",
    provider: "cloudflare",
    upstream: "@cf/black-forest-labs/flux-1-schnell",
    label: "FLUX.1 Schnell (Cloudflare)",
    input: "json",
    status: "ready",
    evidence: "Live run returned HTTP 200 in about 4 s with a 1024x1024 JPEG in result.image; invalid width, empty prompt and steps above 8 returned HTTP 400.",
  },
  {
    id: "cloudflare/flux-2-klein-9b",
    kind: "image",
    provider: "cloudflare",
    upstream: "@cf/black-forest-labs/flux-2-klein-9b",
    label: "FLUX.2 Klein 9B (Cloudflare)",
    input: "multipart",
    status: "ready",
    evidence: "Live multipart run returned HTTP 200 for 512x512, 256x256 and 1920x1080 (rendered 1920x1072), with a JPEG in result.image each time.",
  },
  {
    id: "cloudflare/flux-2-dev",
    kind: "image",
    provider: "cloudflare",
    upstream: "@cf/black-forest-labs/flux-2-dev",
    label: "FLUX.2 Dev (Cloudflare)",
    input: "multipart",
    status: "ready",
    evidence: "Live multipart run returned HTTP 200 for 512x512 in about 7 s, with a JPEG in result.image.",
  },
];

export const IMAGE_MODEL_BY_ID = new Map(IMAGE_MODELS.map((model) => [model.id, model]));
