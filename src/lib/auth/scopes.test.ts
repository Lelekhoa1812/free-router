import { describe, expect, it } from "vitest";
import { parseApiScopes } from "@/lib/auth/scopes";

describe("API scope parsing", () => {
  it("de-duplicates known scopes", () => {
    expect(parseApiScopes(["chat", "chat", "extract", "moderation"])).toEqual(["chat", "extract", "moderation"]);
  });

  it("rejects an empty list and unknown scopes", () => {
    expect(parseApiScopes([])).toBeUndefined();
    expect(parseApiScopes(["chat", "admin"])).toBeUndefined();
  });

  it("drops the retired translation, search and video scopes so an older key stays editable", () => {
    expect(parseApiScopes(["chat", "translation", "search", "video"])).toEqual(["chat"]);
    expect(parseApiScopes(["translation"])).toBeUndefined();
  });
});
