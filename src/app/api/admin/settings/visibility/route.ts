import { getAdminSession } from "@/lib/auth/admin";
import { DEFAULT_DASHBOARD_VISIBILITY, HIDDEN_MODELS_ENV, HIDDEN_PROVIDERS_ENV, visibilityFromEnv } from "@/lib/dashboard-visibility";

export const runtime = "nodejs";

/** Which providers and models the dashboard hides, from environment variables. Display only: routing and /v1 are unchanged. */
export async function GET() {
  if (!await getAdminSession()) return Response.json({ error: "unauthorized" }, { status: 401 });
  return Response.json(
    { ...visibilityFromEnv(), defaults: DEFAULT_DASHBOARD_VISIBILITY, variables: { providers: HIDDEN_PROVIDERS_ENV, models: HIDDEN_MODELS_ENV } },
    { headers: { "cache-control": "no-store" } },
  );
}
