/** An upstream provider call failed. `status` is the gateway's classification, which drives failover, not necessarily the provider's own status. */
export class AudioProviderError extends Error {
  constructor(message: string, readonly status: number, readonly code: string, readonly providerMessage?: string, readonly retryAfter?: string) {
    super(message);
    this.name = "AudioProviderError";
  }
}

export class ProviderApiError extends Error {
  constructor(readonly provider: string, readonly status: number, message: string) {
    super(message);
    this.name = "ProviderApiError";
  }
}
