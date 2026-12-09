import { describe, expect, it } from "vitest";
import { validateExtractBody } from "@/lib/extract-requests";

describe("extract request validation", () => {
  it("accepts a public https URL, normalises it and defaults to the keyless Reader model", () => {
    expect(validateExtractBody({ url: "  https://example.com/a?b=1 " })).toEqual({ url: "https://example.com/a?b=1", model: "jina/reader" });
  });

  it("refuses non-web schemes, embedded credentials and oversized URLs", () => {
    for (const url of ["file:///etc/passwd", "ftp://example.com", "https://user:pass@example.com", `https://example.com/${"a".repeat(2_100)}`]) {
      expect(validateExtractBody({ url })).toMatchObject({ error: { status: 400, code: "invalid_url", param: "url" } });
    }
  });

  it("refuses localhost, private, link-local and loopback addresses before any provider call", () => {
    for (const url of ["http://localhost:3000", "http://127.0.0.1", "http://10.0.0.5/x", "http://192.168.1.1", "http://172.20.0.1", "http://169.254.169.254/latest", "http://[::1]/", "http://printer.local", "http://api.internal"]) {
      expect(validateExtractBody({ url })).toMatchObject({ error: { code: "invalid_url" } });
    }
  });

  it("accepts public addresses that only look close to private ranges", () => {
    expect(validateExtractBody({ url: "http://172.32.0.1" }).url).toBe("http://172.32.0.1/");
    expect(validateExtractBody({ url: "https://203.0.113.10/page" }).url).toBe("https://203.0.113.10/page");
  });

  it("rejects unknown fields, non-string models and aliases are not special-cased", () => {
    expect(validateExtractBody({ url: "https://example.com", format: "text" })).toMatchObject({ error: { code: "unsupported_parameter", param: "format" } });
    expect(validateExtractBody({ url: "https://example.com", model: 3 })).toMatchObject({ error: { code: "invalid_request", param: "model" } });
    expect(validateExtractBody({ url: "https://example.com", model: "fr-auto" })).toEqual({ url: "https://example.com/", model: "fr-auto" });
  });
});
