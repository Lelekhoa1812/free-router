import { afterEach, describe, expect, it, vi } from "vitest";
import { chandraHttpError, parsePageMarkers, runChandraOcr, type ChandraDocument } from "./chandra-ocr";

const bar = "-".repeat(48);
const credential = { secret: "datalab-key", fields: { pipeline: "pl_sm94yZaubP7q", version: "2" } };
const document: ChandraDocument = { bytes: new Uint8Array([37, 80, 68, 70, 45]), mime: "application/pdf", fileName: "pages.pdf", pageCount: 2 };

function stubRoutes(routes: Record<string, (init: RequestInit) => Response>) {
  const calls: Array<{ method: string; path: string; init: RequestInit }> = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    const method = String(init?.method ?? "GET");
    const path = url.pathname.replace(/^\/api\/v1/, "");
    calls.push({ method, path, init: init ?? {} });
    const key = `${method} ${path.replace(/executions\/[^/]+/, "executions/:id")}`;
    const route = routes[key];
    if (!route) throw new Error(`unexpected ${key}`);
    return route(init ?? {});
  });
  return calls;
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

afterEach(() => vi.restoreAllMocks());

describe("parsePageMarkers", () => {
  it("keeps single-page text without a marker and drops multi-page text without markers", () => {
    expect(parsePageMarkers("just text", 1)).toEqual(new Map([[0, "just text"]]));
    expect(parsePageMarkers("just text", 2)).toEqual(new Map());
  });

  it("does not let markers inside page content, or out-of-range markers, overwrite real pages", () => {
    const markdown = `\n\n{0}${bar}\n\nreal first page\n{0}${bar}\nfake\n\n{1}${bar}\n\nreal second page\n\n{9999}${bar}\n\nout of range`;
    const pages = parsePageMarkers(markdown, 2);
    expect(pages.get(0)?.startsWith("real first page")).toBe(true);
    expect(pages.get(1)?.startsWith("real second page")).toBe(true);
    expect(pages.size).toBe(2);
  });

  it("loses only the page whose marker was dropped and never mixes neighbouring pages", () => {
    const markdown = `{0}${bar}\n\nPage one text\n\n{1}${bar}\n\nPage two text\n\n{3}${bar}\n\nPage four text\n\n{4}${bar}\n\nPage five text`;
    const pages = parsePageMarkers(markdown, 5);
    expect(pages.get(0)).toBe("Page one text");
    expect(pages.get(1)).toBe("Page two text");
    expect(pages.get(3)).toBe("Page four text");
    expect(pages.get(4)).toBe("Page five text");
    expect(pages.has(2)).toBe(false);
    expect([...pages.values()].some((text) => text.includes("{"))).toBe(false);
  });
});

describe("chandraHttpError", () => {
  it.each([
    [402, "Payment required", "quota"],
    [403, "Insufficient credits", "quota"],
    [429, "You have exceeded your quota", "quota"],
    [429, "slow down", "rate_limited"],
    [401, "Invalid API key", "auth"],
    [403, "Forbidden", "auth"],
    [422, "bad file", "invalid_document"],
    [502, "upstream", "upstream_unavailable"],
  ])("maps HTTP %i to the gateway classification", (status, detail, code) => {
    const error = chandraHttpError(status, JSON.stringify({ detail }));
    expect(error.code).toBe(code);
    expect(error.providerMessage).toBe(detail);
  });

  it("maps quota, auth and rate failures to the statuses the dispatcher expects", () => {
    expect(chandraHttpError(429, JSON.stringify({ detail: "credit exhausted" })).status).toBe(402);
    expect(chandraHttpError(401, "").status).toBe(401);
    expect(chandraHttpError(429, JSON.stringify({ detail: "slow" }), "7").retryAfter).toBe("7");
    expect(chandraHttpError(500, "boom").status).toBe(503);
    expect(chandraHttpError(413, "too big").status).toBe(413);
  });
});

describe("runChandraOcr", () => {
  it("submits the file with the pinned version, polls the run and returns each page", async () => {
    const markdown = `{0}${bar}\n\nFirst page\n\n{1}${bar}\n\n# Second`;
    const calls = stubRoutes({
      "POST /pipelines/pl_sm94yZaubP7q/run": () => json({ execution_id: "pex_1" }),
      "GET /pipelines/executions/:id": () => json({ status: "completed", steps: [{ status: "completed" }] }),
      "GET /pipelines/executions/:id/steps/0/result": () => json({ success: true, markdown, metadata: { failed_pages: [] }, dropped_pages: [] }),
    });
    const read = await runChandraOcr(credential, document, new AbortController().signal);
    expect(read.pages).toEqual(new Map([[0, "First page"], [1, "# Second"]]));
    expect(read.failed.size).toBe(0);
    const submit = calls[0];
    expect((submit.init.headers as Record<string, string>)["X-API-Key"]).toBe("datalab-key");
    const body = submit.init.body as FormData;
    expect(body.get("version")).toBe("2");
    expect(body.get("file")).toBeInstanceOf(Blob);
  });

  it("reports pages Datalab dropped or never returned, and keeps the rest", async () => {
    const markdown = `{0}${bar}\n\nOK\n\n{1}${bar}\n\nlost`;
    stubRoutes({
      "POST /pipelines/pl_sm94yZaubP7q/run": () => json({ execution_id: "e" }),
      "GET /pipelines/executions/:id": () => json({ status: "completed", steps: [{}] }),
      "GET /pipelines/executions/:id/steps/0/result": () => json({ success: true, markdown, metadata: { failed_pages: [1] } }),
    });
    const read = await runChandraOcr(credential, { ...document, pageCount: 3 }, new AbortController().signal);
    expect(read.pages).toEqual(new Map([[0, "OK"]]));
    expect([...read.failed.keys()].sort()).toEqual([1, 2]);
  });

  it("classifies a failed run that mentions credit as quota", async () => {
    stubRoutes({
      "POST /pipelines/pl_sm94yZaubP7q/run": () => json({ execution_id: "e" }),
      "GET /pipelines/executions/:id": () => json({ status: "failed", steps: [{ status: "failed", error_message: "Insufficient credits for this request" }] }),
    });
    await expect(runChandraOcr(credential, document, new AbortController().signal)).rejects.toMatchObject({ status: 402, code: "quota" });
  });

  it("classifies an unsuccessful result that mentions credit as quota", async () => {
    stubRoutes({
      "POST /pipelines/pl_sm94yZaubP7q/run": () => json({ execution_id: "e" }),
      "GET /pipelines/executions/:id": () => json({ status: "completed", steps: [{}] }),
      "GET /pipelines/executions/:id/steps/0/result": () => json({ success: false, error: "Insufficient credits for this request" }),
    });
    await expect(runChandraOcr(credential, document, new AbortController().signal)).rejects.toMatchObject({ status: 402, code: "quota" });
  });

  it("maps a rejected key on submit to an auth failure", async () => {
    stubRoutes({ "POST /pipelines/pl_sm94yZaubP7q/run": () => json({ detail: "Invalid API key" }, 401) });
    await expect(runChandraOcr(credential, document, new AbortController().signal)).rejects.toMatchObject({ status: 401, code: "auth" });
  });

  it("refuses a slot that has no version before calling Datalab", async () => {
    const calls = stubRoutes({});
    await expect(runChandraOcr({ secret: "k", fields: { pipeline: "pl_sm94yZaubP7q" } }, document, new AbortController().signal)).rejects.toMatchObject({ status: 422, code: "invalid_credential" });
    expect(calls).toHaveLength(0);
  });

  it("stops polling as soon as the caller aborts", async () => {
    stubRoutes({
      "POST /pipelines/pl_sm94yZaubP7q/run": () => json({ execution_id: "e" }),
      "GET /pipelines/executions/:id": () => json({ status: "processing" }),
    });
    const controller = new AbortController();
    const pending = runChandraOcr(credential, document, controller.signal);
    setTimeout(() => controller.abort(new DOMException("timed out", "TimeoutError")), 20);
    await expect(pending).rejects.toMatchObject({ name: "TimeoutError" });
  });
});
