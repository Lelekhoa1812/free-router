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

  it("drops the retired video scope so an older key stays editable", () => {
    expect(parseApiScopes(["chat", "video"])).toEqual(["chat"]);
    expect(parseApiScopes(["video"])).toBeUndefined();
  });

  it("accepts the rebuilt translation and search scopes", () => {
    expect(parseApiScopes(["translation", "search"])).toEqual(["translation", "search"]);
  });
});
