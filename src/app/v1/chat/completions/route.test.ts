import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks=vi.hoisted(()=>({
  getDb:vi.fn(),authenticateClient:vi.fn(),consumeInternalClient:vi.fn(),getProviderCredentials:vi.fn(),upstreamChat:vi.fn(),checkAdmission:vi.fn(),releaseAdmission:vi.fn(),reserveQuota:vi.fn(),settleQuota:vi.fn(),
}));

vi.mock("@/lib/db",()=>({getDb:mocks.getDb}));
vi.mock("@/lib/auth/client",()=>({authenticateClient:mocks.authenticateClient,consumeInternalClient:mocks.consumeInternalClient}));
vi.mock("@/lib/providers/credentials",()=>({getProviderCredentials:mocks.getProviderCredentials}));
vi.mock("@/lib/providers/openai",async()=>{const actual=await vi.importActual<any>("@/lib/providers/openai");return{...actual,upstreamChat:mocks.upstreamChat};});
vi.mock("@/lib/coordination",()=>({checkAdmission:mocks.checkAdmission,releaseAdmission:mocks.releaseAdmission,getKv:vi.fn(),useDailyBudgets:vi.fn()}));
vi.mock("@/lib/quota/ledger",async()=>{const actual=await vi.importActual<any>("@/lib/quota/ledger");return{...actual,reserveQuota:mocks.reserveQuota,settleQuota:mocks.settleQuota};});

import { POST } from "./route";
import { ALIASES, MODEL_BY_ID, type ModelProfile } from "@/lib/models/catalog";

const mistralRoleProbe: ModelProfile = {
  id: "mistral/mistral-role-probe", provider: "mistral", upstream: "mistral-role-probe", label: "Mistral role probe",
  context: null, maxOutput: null, text: "passed", tools: "passed", schema: "passed", vision: "unsupported",
  latency: "standard", status: "ready",
};

describe("Chat Completions streaming startup",()=>{
  beforeEach(()=>{
    vi.clearAllMocks();
    const collection={
      findOne:vi.fn().mockResolvedValue(null),
      find:vi.fn().mockReturnValue({toArray:vi.fn().mockResolvedValue([])}),
      updateOne:vi.fn().mockResolvedValue({}),
      insertOne:vi.fn().mockResolvedValue({}),
      deleteOne:vi.fn().mockResolvedValue({})
    };
    mocks.getDb.mockResolvedValue({collection:vi.fn(()=>collection)});
    mocks.authenticateClient.mockResolvedValue({key:{_id:"client-test",allowJevRouting:false}});
    mocks.consumeInternalClient.mockReturnValue(undefined);
    mocks.getProviderCredentials.mockReturnValue([{provider:"google",slot:1,secret:"test-secret",fingerprint:"test-fingerprint"}]);
    mocks.checkAdmission.mockResolvedValue({allowed:true});
    mocks.releaseAdmission.mockResolvedValue(undefined);
    mocks.reserveQuota.mockResolvedValue({allowed:true});
    mocks.settleQuota.mockResolvedValue(true);
  });
  afterEach(()=>vi.restoreAllMocks());

  it.each(["low","medium","high"])("forwards pinned Nemotron %s reasoning without rejecting or downgrading it",async(effort)=>{
    mocks.getProviderCredentials.mockReturnValue([{provider:"nvidia",slot:1,secret:"test-secret",fingerprint:"test-fingerprint"}]);
    mocks.upstreamChat.mockResolvedValue(new Response([
      `data: ${JSON.stringify({choices:[{index:0,delta:{content:"FR_OK"},finish_reason:null}]})}\n\n`,
      `data: ${JSON.stringify({choices:[{index:0,delta:{},finish_reason:"stop"}]})}\n\n`,
      "data: [DONE]\n\n",
    ].join(""),{status:200,headers:{"content-type":"text/event-stream"}}));
    const response=await POST(new Request("https://freerouter.test/v1/chat/completions",{
      method:"POST",headers:{"content-type":"application/json"},
      body:JSON.stringify({model:"nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b",messages:[{role:"user",content:"Reply FR_OK"}],reasoning_effort:effort,stream:true}),
    }));
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("FR_OK");
    expect(mocks.upstreamChat).toHaveBeenCalledOnce();
    expect(mocks.upstreamChat.mock.calls[0][0].id).toBe("nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b");
    expect(mocks.upstreamChat.mock.calls[0][2].reasoning_effort).toBe(effort);
  });

  it("sends the reply without waiting for bookkeeping, keeps the writes in order, and finishes them before the stream ends",async()=>{
    const writes:string[]=[];let release=()=>{};const slow=new Promise<void>(resolve=>{release=resolve});
    const collection={
      findOne:vi.fn().mockResolvedValue(null),find:vi.fn().mockReturnValue({toArray:vi.fn().mockResolvedValue([])}),deleteOne:vi.fn().mockResolvedValue({}),
      updateOne:vi.fn(async(_filter:any,update:any)=>{await slow;const status=update.$set?.status??update.$setOnInsert?.status;if(status)writes.push(status);return {};}),
    };
    mocks.getDb.mockResolvedValue({collection:vi.fn(()=>collection)});
    mocks.getProviderCredentials.mockReturnValue([{provider:"nvidia",slot:1,secret:"test-secret",fingerprint:"test-fingerprint"}]);
    mocks.upstreamChat.mockResolvedValue(new Response([`data: ${JSON.stringify({choices:[{index:0,delta:{content:"FR_OK"},finish_reason:"stop"}]})}\n\n`,"data: [DONE]\n\n"].join(""),{status:200,headers:{"content-type":"text/event-stream"}}));
    const response=await POST(new Request("https://freerouter.test/v1/chat/completions",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({model:"nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b",messages:[{role:"user",content:"hi"}],stream:true})}));
    const reader=response.body!.getReader();let text="";
    while(!text.includes("[DONE]")){const {value,done}=await reader.read();if(done)break;text+=new TextDecoder().decode(value);}
    expect(text).toContain("FR_OK");
    expect(writes).toEqual([]);
    release();
    while(!(await reader.read()).done);
    expect(writes).toEqual(["admitted","connecting","healthy","streaming","completed","completed"]);
  });

  it("routes a long prompt past a chain member with a smaller message limit instead of refusing it",async()=>{
    const oldAlias=ALIASES["fr-quality"];
    ALIASES["fr-quality"]=["nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b","matilda/matilda"];
    mocks.getProviderCredentials.mockReturnValue([{provider:"nvidia",slot:1,secret:"test-secret",fingerprint:"test-fingerprint"}]);
    mocks.upstreamChat.mockResolvedValue(new Response([
      `data: ${JSON.stringify({choices:[{index:0,delta:{content:"FR_OK"},finish_reason:"stop"}]})}\n\n`,"data: [DONE]\n\n",
    ].join(""),{status:200,headers:{"content-type":"text/event-stream"}}));
    try{
      const response=await POST(new Request("https://freerouter.test/v1/chat/completions",{
        method:"POST",headers:{"content-type":"application/json"},
        body:JSON.stringify({model:"fr-quality",messages:[{role:"user",content:"x".repeat(40_000)}],stream:true}),
      }));
      expect(response.status).toBe(200);
      expect(await response.text()).toContain("FR_OK");
      expect(mocks.upstreamChat.mock.calls[0][0].id).toBe("nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b");
    }finally{ALIASES["fr-quality"]=oldAlias;}
  });

  it("records a model-wide quota cooldown when every key of a chain member is out of quota",async()=>{
    const oldAlias=ALIASES["fr-code"];
    ALIASES["fr-code"]=["google/gemini-3.6-flash","nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b"];
    mocks.getProviderCredentials.mockImplementation((provider:string)=>[{provider,slot:1,secret:"test-secret",fingerprint:`fp-${provider}`}]);
    mocks.reserveQuota.mockImplementation(async({profile}:{profile:ModelProfile})=>profile.provider==="google"?{allowed:false,reason:"request_day",retryAfterMs:3_600_000}:{allowed:true});
    mocks.upstreamChat.mockResolvedValue(new Response([
      `data: ${JSON.stringify({choices:[{index:0,delta:{content:"FR_OK"},finish_reason:"stop"}]})}\n\n`,"data: [DONE]\n\n",
    ].join(""),{status:200,headers:{"content-type":"text/event-stream"}}));
    try{
      const response=await POST(new Request("https://freerouter.test/v1/chat/completions",{
        method:"POST",headers:{"content-type":"application/json"},
        body:JSON.stringify({model:"fr-code",messages:[{role:"user",content:"hi"}],stream:true}),
      }));
      expect(await response.text()).toContain("FR_OK");
      const db=await mocks.getDb.mock.results[0]!.value;
      const breakerWrites=db.collection().updateOne.mock.calls.filter((call:any[])=>call[1]?.$set?.reason==="quota");
      expect(breakerWrites).toHaveLength(1);
      expect(breakerWrites[0][0]).toEqual({provider:"google",model:"gemini-3.6-flash"});
    }finally{ALIASES["fr-code"]=oldAlias;}
  });

  it("drops a stream that sends nothing before its content and answers from the next model (Codoptic re-bench sysC7)",async()=>{
    const oldAlias=ALIASES["fr-code"];
    const oldIdle=process.env.FREEROUTER_UPSTREAM_IDLE_MS;
    process.env.FREEROUTER_UPSTREAM_IDLE_MS="1000";
    ALIASES["fr-code"]=["google/gemini-3.6-flash","nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b"];
    mocks.getProviderCredentials.mockImplementation((provider:string)=>[{provider,slot:1,secret:"test-secret",fingerprint:`fp-${provider}`}]);
    mocks.upstreamChat.mockImplementation(async(profile:ModelProfile)=>profile.provider==="google"
      // Headers arrive, then nothing: a queued or stalled upstream.
      ?new Response(new ReadableStream({start(){}}),{status:200,headers:{"content-type":"text/event-stream"}})
      :new Response([`data: ${JSON.stringify({choices:[{index:0,delta:{content:"FR_OK"},finish_reason:"stop"}]})}\n\n`,"data: [DONE]\n\n"].join(""),{status:200,headers:{"content-type":"text/event-stream"}}));
    try{
      const started=Date.now();
      const response=await POST(new Request("https://freerouter.test/v1/chat/completions",{
        method:"POST",headers:{"content-type":"application/json"},
        body:JSON.stringify({model:"fr-code",messages:[{role:"user",content:"hi"}],stream:true}),
      }));
      expect(await response.text()).toContain("FR_OK");
      expect(Date.now()-started).toBeLessThan(4_000);
      expect(mocks.upstreamChat.mock.calls.map((call:any[])=>call[0].provider)).toEqual(["google","nvidia"]);
      const db=await mocks.getDb.mock.results[0]!.value;
      // The overload breaker's write is an update pipeline keyed on the model alone, so later requests skip it.
      const overloads=db.collection().updateOne.mock.calls.filter((call:any[])=>Array.isArray(call[1])&&call[0]?.provider==="google"&&call[0]?.model==="gemini-3.6-flash");
      expect(overloads.length).toBeGreaterThan(0);
    }finally{
      ALIASES["fr-code"]=oldAlias;
      if(oldIdle===undefined)delete process.env.FREEROUTER_UPSTREAM_IDLE_MS;else process.env.FREEROUTER_UPSTREAM_IDLE_MS=oldIdle;
    }
  },10_000);

  it("still refuses a long prompt pinned to the model whose limit it breaks",async()=>{
    const response=await POST(new Request("https://freerouter.test/v1/chat/completions",{
      method:"POST",headers:{"content-type":"application/json"},
      body:JSON.stringify({model:"matilda/matilda",messages:[{role:"user",content:"x".repeat(40_000)}]}),
    }));
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({error:{code:"message_too_large"}});
    expect(mocks.upstreamChat).not.toHaveBeenCalled();
  });

  it("dispatches minimal reasoning on pinned Nemotron, where it turns thinking off",async()=>{
    mocks.getProviderCredentials.mockReturnValue([{provider:"nvidia",slot:1,secret:"test-secret",fingerprint:"test-fingerprint"}]);
    mocks.upstreamChat.mockResolvedValue(new Response([
      `data: ${JSON.stringify({choices:[{index:0,delta:{content:"FR_OK"},finish_reason:null}]})}\n\n`,
      `data: ${JSON.stringify({choices:[{index:0,delta:{},finish_reason:"stop"}]})}\n\n`,
      "data: [DONE]\n\n",
    ].join(""),{status:200,headers:{"content-type":"text/event-stream"}}));
    const response=await POST(new Request("https://freerouter.test/v1/chat/completions",{
      method:"POST",headers:{"content-type":"application/json"},
      body:JSON.stringify({model:"nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b",messages:[{role:"user",content:"hello"}],reasoning_effort:"minimal",stream:true}),
    }));
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("FR_OK");
    expect(mocks.upstreamChat).toHaveBeenCalledOnce();
    expect(mocks.upstreamChat.mock.calls[0][2].reasoning_effort).toBe("minimal");
  });

  it.each(["low","minimal"])("keeps Nemotron alias %s effort semantics",async(effort)=>{
    const oldAlias=ALIASES["fr-fast"];
    ALIASES["fr-fast"]=["nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b"];
    mocks.getProviderCredentials.mockReturnValue([{provider:"nvidia",slot:1,secret:"test-secret",fingerprint:"test-fingerprint"}]);
    mocks.upstreamChat.mockResolvedValue(new Response([
      `data: ${JSON.stringify({choices:[{index:0,delta:{content:"FR_OK"},finish_reason:null}]})}\n\n`,
      `data: ${JSON.stringify({choices:[{index:0,delta:{},finish_reason:"stop"}]})}\n\n`,
      "data: [DONE]\n\n",
    ].join(""),{status:200,headers:{"content-type":"text/event-stream"}}));
    try {
      const response=await POST(new Request("https://freerouter.test/v1/chat/completions",{
        method:"POST",headers:{"content-type":"application/json"},
        body:JSON.stringify({model:"fr-fast",messages:[{role:"user",content:"Reply FR_OK"}],reasoning_effort:effort,stream:true}),
      }));
      expect(response.status).toBe(200);
      expect(await response.text()).toContain("FR_OK");
      expect(mocks.upstreamChat).toHaveBeenCalledOnce();
      // Nemotron takes both: minimal turns its thinking off in buildProviderChatBody.
      expect(mocks.upstreamChat.mock.calls[0][2].reasoning_effort).toBe(effort);
    } finally { ALIASES["fr-fast"]=oldAlias; }
  });

  it("opens SSE and emits a heartbeat before slow upstream headers arrive",async()=>{
    mocks.upstreamChat.mockImplementation(async()=>{
      await new Promise(resolve=>setTimeout(resolve,1200));
      const body=[
        `data: ${JSON.stringify({id:"chatcmpl-test",created:1,choices:[{index:0,delta:{role:"assistant"},finish_reason:null}]})}\n\n`,
        `data: ${JSON.stringify({id:"chatcmpl-test",created:1,choices:[{index:0,delta:{content:"FR_OK"},finish_reason:null}]})}\n\n`,
        `data: ${JSON.stringify({id:"chatcmpl-test",created:1,choices:[{index:0,delta:{},finish_reason:"stop"}]})}\n\n`,
        "data: [DONE]\n\n",
      ].join("");
      return new Response(body,{status:200,headers:{"content-type":"text/event-stream"}});
    });
    const started=Date.now();
    const response=await POST(new Request("https://freerouter.test/v1/chat/completions",{
      method:"POST",headers:{"content-type":"application/json"},
      body:JSON.stringify({model:"google/gemini-3.6-flash",messages:[{role:"user",content:"Reply with FR_OK"}],stream:true}),
    }));
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    const reader=response.body!.getReader();
    const first=await reader.read();
    expect(new TextDecoder().decode(first.value)).toContain("freerouter connected");
    expect(Date.now()-started).toBeLessThan(900);
    let output="";
    while(true){const item=await reader.read();if(item.done)break;output+=new TextDecoder().decode(item.value);}
    expect(output).toContain("FR_OK");
    expect(output).toContain("data: [DONE]");
    expect(mocks.upstreamChat).toHaveBeenCalledTimes(1);
  });

  it("skips Mistral for a mixed system/developer alias request and falls back to another provider",async()=>{
    const oldAlias=ALIASES["fr-code"];
    MODEL_BY_ID.set(mistralRoleProbe.id,mistralRoleProbe);
    ALIASES["fr-code"]=[mistralRoleProbe.id,"google/gemini-3.6-flash"];
    mocks.getProviderCredentials.mockReturnValue([{provider:"google",slot:1,secret:"test-secret",fingerprint:"test-fingerprint"}]);
    mocks.upstreamChat.mockResolvedValue(new Response([
      `data: ${JSON.stringify({choices:[{index:0,delta:{content:"FR_OK"},finish_reason:null}]})}\n\n`,
      `data: ${JSON.stringify({choices:[{index:0,delta:{},finish_reason:"stop"}]})}\n\n`,
      "data: [DONE]\n\n",
    ].join(""),{status:200,headers:{"content-type":"text/event-stream"}}));
    try {
      const response=await POST(new Request("https://freerouter.test/v1/chat/completions",{
        method:"POST",headers:{"content-type":"application/json"},
        body:JSON.stringify({model:"fr-code",messages:[{role:"system",content:"System"},{role:"developer",content:"Developer"},{role:"user",content:"hello"}],stream:true}),
      }));
      expect(response.status).toBe(200);
      await response.text();
      expect(mocks.upstreamChat).toHaveBeenCalledOnce();
      expect(mocks.upstreamChat.mock.calls[0][0].provider).toBe("google");
    } finally {
      if(oldAlias) ALIASES["fr-code"]=oldAlias;
      MODEL_BY_ID.delete(mistralRoleProbe.id);
    }
  });

  it("returns unsupported-capability for an exact Mistral model with mixed system/developer roles",async()=>{
    MODEL_BY_ID.set(mistralRoleProbe.id,mistralRoleProbe);
    try {
      const response=await POST(new Request("https://freerouter.test/v1/chat/completions",{
        method:"POST",headers:{"content-type":"application/json"},
        body:JSON.stringify({model:mistralRoleProbe.id,messages:[{role:"system",content:"System"},{role:"developer",content:"Developer"},{role:"user",content:"hello"}]}),
      }));
      expect(response.status).toBe(400);
      await expect(response.json()).resolves.toMatchObject({error:{code:"unsupported_capability"}});
      expect(mocks.upstreamChat).not.toHaveBeenCalled();
    } finally {
      MODEL_BY_ID.delete(mistralRoleProbe.id);
    }
  });

  it("keeps caller correlation ids out of admission and request accounting",async()=>{
    const insertOne=vi.fn().mockResolvedValue({});
    const findMock = vi.fn().mockReturnValue({toArray: vi.fn().mockResolvedValue([])});
    const collection={findOne:vi.fn().mockResolvedValue(null),find: findMock, updateOne:vi.fn().mockResolvedValue({}),insertOne,deleteOne:vi.fn().mockResolvedValue({})};
    mocks.getDb.mockResolvedValue({collection:vi.fn(()=>collection)});
    mocks.upstreamChat.mockResolvedValue(new Response([
      `data: ${JSON.stringify({choices:[{index:0,delta:{content:"FR_OK"},finish_reason:null}]})}\n\n`,
      `data: ${JSON.stringify({choices:[{index:0,delta:{},finish_reason:"stop"}]})}\n\n`,
      "data: [DONE]\n\n",
    ].join(""),{status:200,headers:{"content-type":"text/event-stream"}}));
    const response=await POST(new Request("https://freerouter.test/v1/chat/completions",{
      method:"POST",headers:{"content-type":"application/json","x-request-id":"caller-fixed-id"},
      body:JSON.stringify({model:"google/gemini-3.6-flash",messages:[{role:"user",content:"Reply FR_OK"}]}),
    }));
    expect(response.status).toBe(200);
    const lease=mocks.checkAdmission.mock.calls[0][1] as string;
    expect(lease).not.toContain("caller-fixed-id");
    expect(lease.startsWith("fr_")).toBe(true);
    const record=insertOne.mock.calls[0][0];
    expect(record.requestId).not.toBe("caller-fixed-id");
    expect(record.requestId.startsWith("fr_")).toBe(true);
    expect(response.headers.get("x-request-id")).toBe(record.requestId);
  });

  it("uses fr-auto low effort as a fast-tier hint without forwarding an unsupported effort field",async()=>{
    const oldAlias=ALIASES["fr-fast"];
    ALIASES["fr-fast"]=["nvidia/poolside/laguna-xs-2.1"];
    try{
    mocks.getProviderCredentials.mockReturnValue([{provider:"nvidia",slot:1,secret:"test-secret",fingerprint:"test-fingerprint"}]);
    mocks.upstreamChat.mockImplementation(async(profile,_credential,body)=>{
      expect(profile.id).toBe("nvidia/poolside/laguna-xs-2.1");
      expect(body.reasoning_effort).toBeUndefined();
      return new Response([
        `data: ${JSON.stringify({choices:[{index:0,delta:{content:"FR_OK"},finish_reason:null}]})}\n\n`,
        `data: ${JSON.stringify({choices:[{index:0,delta:{},finish_reason:"stop"}]})}\n\n`,
        "data: [DONE]\n\n",
      ].join(""),{status:200,headers:{"content-type":"text/event-stream"}});
    });
    const response=await POST(new Request("https://freerouter.test/v1/chat/completions",{
      method:"POST",headers:{"content-type":"application/json"},
      body:JSON.stringify({model:"fr-auto",messages:[{role:"user",content:"A short question"}],reasoning_effort:"low",stream:true}),
    }));
    const reader=response.body!.getReader();let output="";
    while(true){const item=await reader.read();if(item.done)break;output+=new TextDecoder().decode(item.value);}
    expect(response.status).toBe(200);
    expect(output).toContain("FR_OK");
    expect(output).toContain("data: [DONE]");
    expect(mocks.upstreamChat).toHaveBeenCalledTimes(1);
    }finally{ALIASES["fr-fast"]=oldAlias;}
  });

  it("routes verified Matilda streamed native tools through the OpenAI contract",async()=>{
    mocks.getProviderCredentials.mockReturnValue([{provider:"matilda",slot:1,secret:"test-secret",fingerprint:"matilda-fingerprint"}]);
    mocks.upstreamChat.mockImplementation(async(profile,_credential,body)=>{
      expect(profile.id).toBe("matilda/matilda");
      expect(body.tools).toHaveLength(1);
      expect(body.tool_choice).toBe("required");
      expect(body.parallel_tool_calls).toBe(false);
      return new Response([
        `data: ${JSON.stringify({id:"matilda-tool",model:"matilda",choices:[{index:0,delta:{tool_calls:[{index:0,id:"call_matilda",type:"function",function:{name:"smoke_echo",arguments:'{"value":"FR_TOOL"}'}}]},finish_reason:null}]})}\n\n`,
        `data: ${JSON.stringify({id:"matilda-tool",model:"matilda",choices:[{index:0,delta:{},finish_reason:"tool_calls"}]})}\n\n`,
        "data: [DONE]\n\n",
      ].join(""),{status:200,headers:{"content-type":"text/event-stream"}});
    });
    const response=await POST(new Request("https://freerouter.test/v1/chat/completions",{
      method:"POST",headers:{"content-type":"application/json"},
      body:JSON.stringify({
        model:"matilda/matilda",
        messages:[{role:"user",content:"Call smoke_echo with FR_TOOL."}],
        tools:[{type:"function",function:{name:"smoke_echo",parameters:{type:"object",properties:{value:{type:"string"}},required:["value"],additionalProperties:false}}}],
        tool_choice:"required",parallel_tool_calls:false,stream:true,
      }),
    }));
    const reader=response.body!.getReader();let output="";
    while(true){const item=await reader.read();if(item.done)break;output+=new TextDecoder().decode(item.value);}
    expect(response.status).toBe(200);
    expect(output).toContain('"name":"smoke_echo"');
    expect(output).toContain('"finish_reason":"tool_calls"');
    expect(output).toContain("data: [DONE]");
    expect(mocks.upstreamChat).toHaveBeenCalledTimes(1);
  });

  it("allows Matilda JSON mode through the OpenAI Chat route",async()=>{
    mocks.getProviderCredentials.mockReturnValue([{provider:"matilda",slot:1,secret:"test-secret",fingerprint:"matilda-fingerprint"}]);
    mocks.upstreamChat.mockImplementation(async(_profile,_credential,body)=>{
      expect(body.response_format).toEqual({type:"json_object"});
      return new Response([
        `data: ${JSON.stringify({choices:[{index:0,delta:{content:'{"ok":true}'},finish_reason:null}]})}\n\n`,
        `data: ${JSON.stringify({choices:[{index:0,delta:{},finish_reason:"stop"}]})}\n\n`,
        "data: [DONE]\n\n",
      ].join(""),{status:200,headers:{"content-type":"text/event-stream"}});
    });
    const response=await POST(new Request("https://freerouter.test/v1/chat/completions",{
      method:"POST",headers:{"content-type":"application/json"},
      body:JSON.stringify({model:"matilda/matilda",messages:[{role:"user",content:"Return JSON."}],response_format:{type:"json_object"},stream:true}),
    }));
    const reader=response.body!.getReader();let output="";
    while(true){const item=await reader.read();if(item.done)break;output+=new TextDecoder().decode(item.value);}
    expect(response.status).toBe(200);
    const event=output.split(/\r?\n/).find((line)=>line.startsWith("data: {"));
    expect(JSON.parse(event!.slice(6)).choices[0].delta.content).toBe('{"ok":true}');
    expect(output).toContain("data: [DONE]");
    expect(mocks.upstreamChat).toHaveBeenCalledTimes(1);
  });

  it("uses the outer Responses permission for a trusted adapter request",async()=>{
    mocks.consumeInternalClient.mockReturnValueOnce({_id:"responses-only-client",allowJevRouting:false});
    mocks.upstreamChat.mockResolvedValue(new Response([
      `data: ${JSON.stringify({choices:[{index:0,delta:{content:"FR_OK"},finish_reason:null}]})}\n\n`,
      `data: ${JSON.stringify({choices:[{index:0,delta:{},finish_reason:"stop"}]})}\n\n`,
      "data: [DONE]\n\n",
    ].join(""),{status:200,headers:{"content-type":"text/event-stream"}}));
    const response=await POST(new Request("https://freerouter.test/v1/chat/completions",{
      method:"POST",headers:{"content-type":"application/json"},
      body:JSON.stringify({model:"google/gemini-3.6-flash",messages:[{role:"user",content:"Reply FR_OK"}],stream:false}),
    }));
    expect(response.status).toBe(200);
    expect(mocks.authenticateClient).not.toHaveBeenCalled();
  });

  it("returns Gemini's thought signature on a non-streaming tool call so the caller can send it back",async()=>{
    const extra={google:{thought_signature:"sig-1"}};
    mocks.upstreamChat.mockResolvedValue(new Response([
      `data: ${JSON.stringify({choices:[{index:0,delta:{tool_calls:[{index:0,id:"c1",type:"function",function:{name:"f",arguments:"{}"},extra_content:extra}]},finish_reason:null}]})}\n\n`,
      `data: ${JSON.stringify({choices:[{index:0,delta:{},finish_reason:"tool_calls"}]})}\n\n`,
      "data: [DONE]\n\n",
    ].join(""),{status:200,headers:{"content-type":"text/event-stream"}}));
    const response=await POST(new Request("https://freerouter.test/v1/chat/completions",{
      method:"POST",headers:{"content-type":"application/json"},
      body:JSON.stringify({model:"google/gemini-3.6-flash",messages:[{role:"user",content:"call f"}],tools:[{type:"function",function:{name:"f",parameters:{type:"object"}}}]}),
    }));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({choices:[{message:{tool_calls:[{id:"c1",extra_content:extra}]}}]});
  });

  it("returns a distinct quota error and Retry-After when the local ledger denies a request",async()=>{
    mocks.reserveQuota.mockResolvedValue({allowed:false,reason:"request_day",retryAfterMs:120_000});
    const response=await POST(new Request("https://freerouter.test/v1/chat/completions",{
      method:"POST",headers:{"content-type":"application/json"},
      body:JSON.stringify({model:"google/gemini-3.6-flash",messages:[{role:"user",content:"Reply briefly"}]}),
    }));
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("120");
    await expect(response.json()).resolves.toMatchObject({error:{code:"quota_exhausted"}});
    expect(mocks.upstreamChat).not.toHaveBeenCalled();
    expect(mocks.releaseAdmission).toHaveBeenCalledTimes(1);
  });

  it("releases admission when quota reservation fails before dispatch",async()=>{
    mocks.reserveQuota.mockRejectedValue(new Error("quota ledger unavailable"));
    const response=await POST(new Request("https://freerouter.test/v1/chat/completions",{
      method:"POST",headers:{"content-type":"application/json"},
      body:JSON.stringify({model:"google/gemini-3.6-flash",messages:[{role:"user",content:"Reply briefly"}],stream:true}),
    }));
    await response.text();
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    expect(mocks.upstreamChat).not.toHaveBeenCalled();
    expect(mocks.releaseAdmission).toHaveBeenCalledTimes(1);
  });

  it("streams a quota error frame when the local ledger denies before dispatch",async()=>{
    mocks.reserveQuota.mockResolvedValue({allowed:false,reason:"request_minute",retryAfterMs:30_000});
    const response=await POST(new Request("https://freerouter.test/v1/chat/completions",{
      method:"POST",headers:{"content-type":"application/json"},
      body:JSON.stringify({model:"google/gemini-3.6-flash",messages:[{role:"user",content:"Reply briefly"}],stream:true}),
    }));
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    const output=await response.text();
    expect(output).toContain('"code":"quota_exhausted"');
    expect(mocks.upstreamChat).not.toHaveBeenCalled();
  });

  it("settles a completed non-streaming reservation with its usage",async()=>{
    const reservation={id:"fr_test",target:{provider:"google",group:"default",model:"google/gemini-3.6-flash",scope:"model",limits:{rpm:5},timeZone:"UTC"},estimate:100,mode:"enforce",keys:["a","b","c","d"],resetAt:new Date(),minuteResetSeconds:60,dayResetSeconds:60,dayTtl:3600};
    mocks.reserveQuota.mockResolvedValue({allowed:true,reservation});
    mocks.upstreamChat.mockResolvedValue(new Response([
      `data: ${JSON.stringify({choices:[{index:0,delta:{content:"FR_OK"},finish_reason:null}]})}\n\n`,
      `data: ${JSON.stringify({choices:[{index:0,delta:{},finish_reason:"stop"}],usage:{prompt_tokens:2,completion_tokens:1,total_tokens:3}})}\n\n`,
      "data: [DONE]\n\n",
    ].join(""),{status:200,headers:{"content-type":"text/event-stream"}}));
    const response=await POST(new Request("https://freerouter.test/v1/chat/completions",{
      method:"POST",headers:{"content-type":"application/json"},
      body:JSON.stringify({model:"google/gemini-3.6-flash",messages:[{role:"user",content:"Reply FR_OK"}]}),
    }));
    expect(response.status).toBe(200);
    expect(mocks.settleQuota).toHaveBeenCalledWith(reservation,expect.objectContaining({outcome:"completed"}));
  });

  it("asks upstream for usage, records it, and keeps it out of streams the client did not request",async()=>{
    const findMock = vi.fn().mockReturnValue({toArray: vi.fn().mockResolvedValue([])});
    const collection={findOne:vi.fn().mockResolvedValue(null),find: findMock, updateOne:vi.fn().mockResolvedValue({}),insertOne:vi.fn().mockResolvedValue({}),deleteOne:vi.fn().mockResolvedValue({})};
    mocks.getDb.mockResolvedValue({collection:vi.fn(()=>collection)});
    mocks.upstreamChat.mockImplementation(async(_profile, _cred, body)=>new Response([
      `data: ${JSON.stringify({choices:[{index:0,delta:{content:"FR_OK"},finish_reason:null}]})}\n\n`,
      `data: ${JSON.stringify({choices:[{index:0,delta:{},finish_reason:"stop"}],usage:{prompt_tokens:2,completion_tokens:1,total_tokens:3}})}\n\n`,
      "data: [DONE]\n\n",
    ].join(""),{status:200,headers:{"content-type":"text/event-stream"}}));
    const response=await POST(new Request("https://freerouter.test/v1/chat/completions",{
      method:"POST",headers:{"content-type":"application/json"},
      body:JSON.stringify({model:"google/gemini-3.6-flash",messages:[{role:"user",content:"Reply FR_OK"}],stream:true}),
    }));
    const text=await response.text();
    expect(mocks.upstreamChat.mock.calls[0][2].stream_options).toEqual({include_usage:true});
    expect(text).toContain("FR_OK");
    expect(text).not.toContain("usage");
    expect(collection.updateOne).toHaveBeenCalledWith(
      {requestId:expect.any(String)},
      expect.objectContaining({$set:expect.objectContaining({status:"completed",tokens:{read:2,write:1,cacheRead:null,cacheWrite:null}})}),
    );
  });

  it("returns usage in a JSON completion only when the client asked for it",async()=>{
    mocks.upstreamChat.mockImplementation(async()=>new Response([
      `data: ${JSON.stringify({choices:[{index:0,delta:{content:"FR_OK"},finish_reason:null}]})}\n\n`,
      `data: ${JSON.stringify({choices:[{index:0,delta:{},finish_reason:"stop"}],usage:{prompt_tokens:2,completion_tokens:1,total_tokens:3}})}\n\n`,
      "data: [DONE]\n\n",
    ].join(""),{status:200,headers:{"content-type":"text/event-stream"}}));
    const send=(extra:Record<string,unknown>)=>POST(new Request("https://freerouter.test/v1/chat/completions",{
      method:"POST",headers:{"content-type":"application/json"},
      body:JSON.stringify({model:"google/gemini-3.6-flash",messages:[{role:"user",content:"Reply FR_OK"}],...extra}),
    }));
    const quiet=await (await send({})).json();
    expect(quiet).not.toHaveProperty("usage");
    const reported=await (await send({stream_options:{include_usage:true}})).json();
    expect(reported.usage).toEqual({prompt_tokens:2,completion_tokens:1,total_tokens:3});
  });

  it("stops credential rotation and records a shared breaker after a model 503",async()=>{
    mocks.getProviderCredentials.mockReturnValue([
      {provider:"google",slot:1,secret:"key-1",fingerprint:"fingerprint-1"},
      {provider:"google",slot:2,secret:"key-2",fingerprint:"fingerprint-2"},
      {provider:"google",slot:3,secret:"key-3",fingerprint:"fingerprint-3"},
    ]);
    const updates=vi.fn().mockResolvedValue({});
    const findMock = vi.fn().mockReturnValue({toArray: vi.fn().mockResolvedValue([])});
    const collection={findOne:vi.fn().mockResolvedValue(null),find: findMock, updateOne:updates,insertOne:vi.fn().mockResolvedValue({}),deleteOne:vi.fn().mockResolvedValue({})};
    mocks.getDb.mockResolvedValue({collection:vi.fn(()=>collection)});
    mocks.upstreamChat.mockResolvedValue(new Response(JSON.stringify({error:{message:"model experiencing high demand"}}),{status:503}));
    const response=await POST(new Request("https://freerouter.test/v1/chat/completions",{
      method:"POST",headers:{"content-type":"application/json"},
      body:JSON.stringify({model:"google/gemini-3.6-flash",messages:[{role:"user",content:"Reply briefly"}]}),
    }));
    expect(response.status).toBe(503);
    expect(mocks.upstreamChat).toHaveBeenCalledTimes(1);
    expect(updates).toHaveBeenCalledWith(
      {provider:"google",model:"gemini-3.6-flash"},
      expect.any(Array),
      {upsert:true},
    );
  });
});

describe("Chat Completions model and key rotation",()=>{
  const google=(slot:number)=>({provider:"google",slot,secret:`key-${slot}`,fingerprint:`fingerprint-${slot}`});
  const FIVE=["google/gemini-3.6-flash","google/gemini-3.5-flash","google/gemini-3.5-flash-lite","google/gemini-3.1-flash-lite","google/gemini-3.1-flash-lite-preview"];
  const sse=()=>new Response([
    `data: ${JSON.stringify({choices:[{index:0,delta:{content:"FR_OK"},finish_reason:null}]})}\n\n`,
    `data: ${JSON.stringify({choices:[{index:0,delta:{},finish_reason:"stop"}]})}\n\n`,
    "data: [DONE]\n\n",
  ].join(""),{status:200,headers:{"content-type":"text/event-stream"}});
  const limited=()=>new Response(JSON.stringify({error:{message:"rate limited",code:"RESOURCE_EXHAUSTED"}}),{status:429});
  const busy=()=>new Response(JSON.stringify({error:{message:"model experiencing high demand"}}),{status:503});

  function route(outcomes:Record<string,(slot:number)=>Response>){
    mocks.upstreamChat.mockImplementation(async(profile:any,credential:any)=>{
      const outcome=outcomes[profile.id];
      if(!outcome) throw new Error(`unexpected model ${profile.id}`);
      return outcome(credential.slot);
    });
  }
  const attempts=()=>mocks.upstreamChat.mock.calls.map((args:any[])=>`${args[0].id}#${args[1].slot}`);
  const post=(body:Record<string,unknown>)=>POST(new Request("https://freerouter.test/v1/chat/completions",{
    method:"POST",headers:{"content-type":"application/json"},
    body:JSON.stringify({messages:[{role:"user",content:"Reply FR_OK"}],...body}),
  }));

  beforeEach(()=>{
    vi.clearAllMocks();
    mocks.upstreamChat.mockReset();
    const findMock = vi.fn().mockReturnValue({toArray: vi.fn().mockResolvedValue([])});
    const collection={findOne:vi.fn().mockResolvedValue(null),find: findMock, updateOne:vi.fn().mockResolvedValue({}),insertOne:vi.fn().mockResolvedValue({}),deleteOne:vi.fn().mockResolvedValue({})};
    mocks.getDb.mockResolvedValue({collection:vi.fn(()=>collection)});
    mocks.authenticateClient.mockResolvedValue({key:{_id:"client-test",allowJevRouting:false}});
    mocks.consumeInternalClient.mockReturnValue(undefined);
    mocks.getProviderCredentials.mockReturnValue([google(1),google(2),google(3)]);
    mocks.checkAdmission.mockResolvedValue({allowed:true});
    mocks.releaseAdmission.mockResolvedValue(undefined);
    mocks.reserveQuota.mockResolvedValue({allowed:true});
    mocks.settleQuota.mockResolvedValue(true);
  });
  afterEach(()=>vi.restoreAllMocks());

  it("moves to the next alias model only after every key on the first model is rate-limited (stream)",async()=>{
    const previous=ALIASES["fr-code"];
    ALIASES["fr-code"]=[FIVE[0],FIVE[1]];
    try {
      route({[FIVE[0]]:()=>limited(),[FIVE[1]]:()=>sse()});
      const response=await post({model:"fr-code",stream:true});
      const output=await response.text();
      expect(output).toContain("FR_OK");
      expect(output).toContain("data: [DONE]");
      const tried=attempts();
      expect(tried).toHaveLength(4);
      expect(tried.slice(0,3).map(a=>a.split("#")[1]).sort()).toEqual(["1","2","3"]);
      expect(tried.slice(0,3).every(a=>a.startsWith(`${FIVE[0]}#`))).toBe(true);
      expect(tried[3].startsWith(`${FIVE[1]}#`)).toBe(true);
    } finally { ALIASES["fr-code"]=previous; }
  });

  it("moves to the next alias model only after every key on the first model is rate-limited (JSON)",async()=>{
    const previous=ALIASES["fr-code"];
    ALIASES["fr-code"]=[FIVE[0],FIVE[1]];
    try {
      route({[FIVE[0]]:()=>limited(),[FIVE[1]]:()=>sse()});
      const response=await post({model:"fr-code"});
      expect(response.status).toBe(200);
      expect(response.headers.get("x-freerouter-resolved-model")).toBe(FIVE[1]);
      await expect(response.json()).resolves.toMatchObject({choices:[{message:{content:"FR_OK"}}]});
      expect(attempts()).toHaveLength(4);
    } finally { ALIASES["fr-code"]=previous; }
  });

  it("does not stop after three models fail, so a fourth model can still answer",async()=>{
    const previous=ALIASES["fr-code"];
    ALIASES["fr-code"]=FIVE.slice(0,4);
    try {
      route({[FIVE[0]]:()=>limited(),[FIVE[1]]:()=>limited(),[FIVE[2]]:()=>limited(),[FIVE[3]]:()=>sse()});
      const output=await (await post({model:"fr-code",stream:true})).text();
      expect(output).toContain("FR_OK");
      expect(attempts()).toHaveLength(10);
      expect(attempts()[9].startsWith(`${FIVE[3]}#`)).toBe(true);
    } finally { ALIASES["fr-code"]=previous; }
  });

  it("uses a 503 model verdict to skip that model's other keys and move on",async()=>{
    const previous=ALIASES["fr-code"];
    ALIASES["fr-code"]=[FIVE[0],FIVE[1]];
    try {
      route({[FIVE[0]]:()=>busy(),[FIVE[1]]:()=>sse()});
      const output=await (await post({model:"fr-code",stream:true})).text();
      expect(output).toContain("FR_OK");
      const tried=attempts();
      expect(tried).toHaveLength(2);
      expect(tried[0].startsWith(`${FIVE[0]}#`)).toBe(true);
      expect(tried[1].startsWith(`${FIVE[1]}#`)).toBe(true);
    } finally { ALIASES["fr-code"]=previous; }
  });

  it("caps total upstream calls for a streamed alias that is fully rate-limited",async()=>{
    const previous=ALIASES["fr-code"];
    ALIASES["fr-code"]=FIVE;
    try {
      route(Object.fromEntries(FIVE.map(id=>[id,()=>limited()])));
      const output=await (await post({model:"fr-code",stream:true})).text();
      expect(output).toContain('"code":"rate_limit_exceeded"');
      expect(output).not.toContain("data: [DONE]");
      expect(attempts()).toHaveLength(12);
    } finally { ALIASES["fr-code"]=previous; }
  });

  it("caps total upstream calls for a JSON alias that is fully rate-limited",async()=>{
    const previous=ALIASES["fr-code"];
    ALIASES["fr-code"]=FIVE;
    try {
      route(Object.fromEntries(FIVE.map(id=>[id,()=>limited()])));
      const response=await post({model:"fr-code"});
      expect(response.status).toBe(429);
      expect(attempts()).toHaveLength(12);
    } finally { ALIASES["fr-code"]=previous; }
  });

  it("rotates across keys on a pinned model after a transport error (stream)",async()=>{
    mocks.upstreamChat.mockRejectedValueOnce(new TypeError("fetch failed")).mockImplementation(async()=>sse());
    const output=await (await post({model:"google/gemini-3.6-flash",stream:true})).text();
    expect(output).toContain("FR_OK");
    expect(mocks.upstreamChat).toHaveBeenCalledTimes(2);
    expect(new Set(attempts().map(a=>a.split("#")[0]))).toEqual(new Set(["google/gemini-3.6-flash"]));
  });

  it("rotates across keys on a pinned model after a transport error (JSON)",async()=>{
    mocks.upstreamChat.mockRejectedValueOnce(new TypeError("fetch failed")).mockImplementation(async()=>sse());
    const response=await post({model:"google/gemini-3.6-flash"});
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({choices:[{message:{content:"FR_OK"}}]});
    expect(mocks.upstreamChat).toHaveBeenCalledTimes(2);
  });

  it("tries every key on a pinned model but never switches to another model",async()=>{
    route({"google/gemini-3.6-flash":()=>limited()});
    const response=await post({model:"google/gemini-3.6-flash"});
    expect(response.status).toBe(429);
    expect(attempts()).toHaveLength(3);
    expect(attempts().map(a=>a.split("#")[1]).sort()).toEqual(["1","2","3"]);
    expect(attempts().every(a=>a.startsWith("google/gemini-3.6-flash#"))).toBe(true);
  });
});
