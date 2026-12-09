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

  it("refuses IPv4 hidden in IPv6, trailing-dot and single-label names, reserved ranges and non-web ports", () => {
    for (const url of [
      "http://[::ffff:127.0.0.1]/", "http://[::ffff:169.254.169.254]/", "http://[::127.0.0.1]/", "http://[64:ff9b::7f00:1]/",
      "http://localhost./", "http://foo.localhost./", "http://metadata.google.internal./", "http://metadata/", "http://router.home.arpa/",
      "http://198.18.0.1/", "http://224.0.0.1/", "http://255.255.255.255/", "http://192.0.0.8/", "http://2130706433/", "http://0x7f.1/",
      "https://example.com:22/", "http://example.com:6379/",
    ]) {
      expect(validateExtractBody({ url }), url).toMatchObject({ error: { code: "invalid_url" } });
    }
  });

  it("accepts a public IPv4-mapped address, standard alternate web ports and a trailing-dot public name", () => {
    expect(validateExtractBody({ url: "http://[::ffff:8.8.8.8]/" }).url).toBe("http://[::ffff:808:808]/");
    expect(validateExtractBody({ url: "https://example.com:8443/a" }).url).toBe("https://example.com:8443/a");
    expect(validateExtractBody({ url: "https://example.com./x" }).url).toBe("https://example.com./x");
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
