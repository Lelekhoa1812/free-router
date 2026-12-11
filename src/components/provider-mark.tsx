const PROVIDER_LOGOS = {
  google: { src: "/brand/providers/google-ai-studio.png", width: 96, height: 96 },
  nvidia: { src: "/brand/providers/nvidia.svg", width: 164, height: 30 },
  openrouter: { src: "/brand/providers/openrouter.svg", width: 1024, height: 730 },
  matilda: { src: "/brand/providers/matilda.svg", width: 118, height: 118 },
  zenmux: { src: "/brand/providers/zenmux.svg", width: 160, height: 160 },
  orcarouter: { src: "/brand/providers/orcarouter.png", width: 180, height: 180 },
  mistral: { src: "/brand/providers/mistral.svg", width: 48, height: 48 },
  groq: { src: "/brand/providers/groq.svg", width: 33, height: 33 },
  novita: { src: "/brand/providers/novita.svg", width: 24, height: 15 },
  hyperbolic: { src: "/brand/providers/hyperbolic.svg", width: 25, height: 25 },
  inference: { src: "/brand/providers/inference.svg", width: 94, height: 89 },
  azure: { src: "/brand/providers/azure.svg", width: 96, height: 96 },
  fish: { src: "/brand/providers/fish-audio.svg", width: 96, height: 96 },
  chandra: { src: "/brand/providers/chandra-ocr.svg", width: 96, height: 96 },
  elevenlabs: { src: "/brand/providers/elevenlabs.svg", width: 96, height: 96 },
  apinex: { src: "/brand/providers/apinex.png", width: 96, height: 96 },
  cloudflare: { src: "/brand/providers/cloudflare.png", width: 99, height: 96 },
  sightengine: { src: "/brand/providers/sightengine.svg", width: 96, height: 96 },
  exa: { src: "/brand/providers/exa.svg", width: 64, height: 64 },
  tavily: { src: "/brand/providers/tavily.svg", width: 55, height: 55 },
  firecrawl: { src: "/brand/providers/firecrawl.png", width: 67, height: 96 },
} as const;

type ProviderId = keyof typeof PROVIDER_LOGOS;

function isProviderId(provider: string): provider is ProviderId {
  return Object.hasOwn(PROVIDER_LOGOS, provider);
}

export function ProviderMark({ provider }: { provider: string }) {
  const knownProvider = isProviderId(provider);
  const logo = knownProvider ? PROVIDER_LOGOS[provider] : undefined;

  // Provider names are rendered as adjacent text. Keep this visual mark decorative,
  // and use intrinsic dimensions so the small local asset does not cause layout shift.
  if (!logo) {
    const fallback = provider.trim().slice(0, 1).toUpperCase() || "?";
    return <span className="provider-icon unknown" aria-hidden="true">{fallback}</span>;
  }

  return (
    <span className={`provider-icon ${provider}`} aria-hidden="true">
      <img src={logo.src} width={logo.width} height={logo.height} alt="" decoding="async" />
    </span>
  );
}
