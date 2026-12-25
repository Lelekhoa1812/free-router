import { describe,expect,it } from "vitest";
import { ALIASES,CURSOR_MIN_CONTEXT,MODEL_BY_ID,MODEL_CATALOG,publicModels } from "@/lib/models/catalog";
describe("model registry",()=>{
  it("keeps every alias binding traceable to an explicit catalog entry",()=>{for(const [alias,ids] of Object.entries(ALIASES)){expect(alias).toMatch(/^fr-/);for(const id of ids)expect(MODEL_BY_ID.has(id),`${alias} -> ${id}`).toBe(true)}});
  it("routes every ready text model through at least one Auto category",()=>{
    const grouped=new Set(Object.values(ALIASES).flat());
    const ready=MODEL_CATALOG.filter(m=>m.status==="ready"&&m.text==="passed");
    for(const model of ready)expect(grouped.has(model.id),model.id).toBe(true);
    for(const category of ["fast","code","quality","vision"]){
      const members=ALIASES[`fr-${category}`].map(id=>MODEL_BY_ID.get(id)!);
      expect(members.some(m=>m.status==="ready"&&m.text==="passed"),`fr-${category} has a routable candidate`).toBe(true);
    }
  });
  it("keeps vision routing limited to models with a passed vision probe",()=>{
    for(const id of ALIASES["fr-vision"])expect(MODEL_BY_ID.get(id)?.vision,id).toBe("passed");
  });
  it("keeps fr-code candidates within Cursor's documented normal context window",()=>{
    for(const id of ALIASES["fr-code"]){
      const model=MODEL_BY_ID.get(id)!;
      expect(model.context,id).not.toBeNull();
      expect(model.context,id).toBeGreaterThanOrEqual(CURSOR_MIN_CONTEXT);
    }
    expect(CURSOR_MIN_CONTEXT).toBe(200_000);
    expect(ALIASES["fr-code"]).not.toContain("matilda/matilda");
  });
  it("keeps Mistral's incompletely benchmarked small models out of fr-code",()=>{
    expect(ALIASES["fr-code"]).not.toContain("mistral/ministral-8b-2512");
    expect(ALIASES["fr-code"]).not.toContain("mistral/ministral-14b-2512");
  });
  it("keeps account-balance models out of every alias and public discovery",()=>{
    const balanceBilled=MODEL_CATALOG.filter(m=>m.provider==="inference"||m.provider==="hyperbolic"||m.id==="novita/ling-3.1-flash");
    expect(balanceBilled.length).toBeGreaterThan(0);
    for(const model of balanceBilled){
      expect(model.status,model.id).toBe("unavailable");
      expect(Object.values(ALIASES).flat(),model.id).not.toContain(model.id);
      expect(publicModels().map(m=>m.id),model.id).not.toContain(model.id);
    }
  });
  it("ranks free-tier models first in fr-code and keeps Laguna XS 2.1 as its last fallback",()=>{
    expect(ALIASES["fr-code"][0]).toBe("google/gemini-3.6-flash");
    expect(ALIASES["fr-code"].at(-1)).toBe("nvidia/poolside/laguna-xs-2.1");
    expect(ALIASES["fr-code"].indexOf("nvidia/poolside/laguna-xs-2.1")).toBe(ALIASES["fr-code"].length-1);
  });
  it("does not publish unavailable, restricted, or experimental candidates",()=>{const listed=new Set(publicModels().map(m=>m.id));for(const model of MODEL_CATALOG.filter(m=>m.status!=="ready"||m.text!=="passed"))expect(listed.has(model.id)).toBe(false)});
  it("keeps Jev out of the default chat model list",()=>{expect(publicModels().some(m=>m.id.startsWith("jev/"))).toBe(false)});
  it("keeps explicitly removed models out of the registry and routing aliases",()=>{
    const removed=[
      "google/gemini-2.5-flash","google/gemini-2.5-flash-lite","google/gemini-2.5-pro",
      "nvidia/nvidia/nemotron-3.5-lightning-30b-a3b","nvidia/moonshotai/kimi-k2.6",
      "nvidia/nvidia/nemotron-nano-3-30b-a3b","nvidia/nvidia/nemotron-3-super-120b-a12b",
      "openrouter/thinkingmachines/inkling-small:free","openrouter/thinkingmachines/inkling:free",
      "google/gemini-flash-latest",
      "nim/nemotron-3-ultra-550b","nim/nemotron-3.5-super-vl","nim/nemotron-3.5-lightning",
      "nim/glm-5.3-flash","nim/llama-3.1-70b","nim/llama-3.2-90b-vision",
    ];
    for(const id of removed){
      expect(MODEL_BY_ID.has(id),id).toBe(false);
      expect(Object.values(ALIASES).flat(),id).not.toContain(id);
      expect(publicModels().map(m=>m.id),id).not.toContain(id);
    }
  });
  it("retains only a successfully streamed Google floating alias as experimental",()=>{
    const id="google/gemini-flash-lite-latest";
    expect(MODEL_BY_ID.get(id)?.status).toBe("experimental");
    expect(publicModels().map(m=>m.id)).not.toContain(id);
  });
  it("keeps GLM-5.3-Flash out of public routing until a deployed gateway stream is verified",()=>{
    const id="nvidia/z-ai/glm-5.3-flash";
    expect(MODEL_BY_ID.get(id)?.status).toBe("experimental");
    expect(publicModels().map(m=>m.id)).not.toContain(id);
    expect(Object.values(ALIASES).flat()).not.toContain(id);
  });
  it("keeps Gemini 3 Flash Preview out of public discovery after repeated production gateway failures",()=>{
    const id="google/gemini-3-flash-preview";
    expect(MODEL_BY_ID.get(id)?.status).toBe("unavailable");
    expect(publicModels().map(m=>m.id)).not.toContain(id);
  });
});
