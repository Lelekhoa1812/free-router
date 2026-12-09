import { describe, expect, it } from "vitest";
import { parseCredentialFields, publicFieldSpecs } from "@/lib/providers/credential-fields";

describe("Cloudflare Workers AI credential fields", () => {
  it("asks only for the account ID, because R2 and S3 credentials are not used", () => {
    expect(publicFieldSpecs("cloudflare").map((spec) => spec.name)).toEqual(["accountId"]);
  });

  it("accepts a 32-character hex account ID and trims surrounding whitespace", () => {
    expect(parseCredentialFields("cloudflare", { accountId: "  0123456789abcdef0123456789ABCDEF \t" })).toEqual({
      fields: { accountId: "0123456789abcdef0123456789ABCDEF" },
    });
  });

  it.each([
    ["too short", "0123456789abcdef"],
    ["too long", "0123456789abcdef0123456789abcdef0"],
    ["not hex", "0123456789abcdef0123456789abcdeg"],
    ["missing", undefined],
  ])("rejects an account ID that is %s", (_label, value) => {
    const result = parseCredentialFields("cloudflare", { accountId: value });
    expect(result.error).toContain("Account ID");
    expect(result.fields).toEqual({});
  });
});

describe("Sightengine credential fields", () => {
  it("asks for the API user that is sent with the secret, and accepts a trimmed value", () => {
    expect(publicFieldSpecs("sightengine").map((spec) => spec.name)).toEqual(["apiUser"]);
    expect(parseCredentialFields("sightengine", { apiUser: "  1234567 " })).toEqual({ fields: { apiUser: "1234567" } });
  });

  it("refuses an API user with spaces or a missing value", () => {
    expect(parseCredentialFields("sightengine", { apiUser: "bad user" }).error).toContain("API user");
    expect(parseCredentialFields("sightengine", {}).error).toContain("API user");
  });
});

