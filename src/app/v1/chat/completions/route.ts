import { randomUUID } from "node:crypto";
import { getDb } from "@/lib/db";
import { authenticateClient, consumeInternalClient } from "@/lib/auth/client";
import { ALIASES, MODEL_BY_ID, type ModelProfile } from "@/lib/models/catalog";
import { INTERNAL_ALIASES } from "@/lib/models/internal-aliases";
import { getProviderCredentials } from "@/lib/providers/credentials";
import { buildProviderChatBody, ProviderRequestError, translateChatRequest, upstreamChat, upstreamIdleMs, type CanonicalChat } from "@/lib/providers/openai";
import { checkAdmission, releaseAdmission } from "@/lib/coordination";
import { getKv, useDailyBudgets } from "@/lib/coordination";
import { callSystemOne } from "@/lib/jev";
import { hashClientKey } from "@/lib/crypto";
import { normalizeChatEvent,parseSseData } from "@/lib/providers/sse";
import Ajv from "ajv";
import { jsonError, readJson } from "@/lib/http";
import { clearModelOverload, isPersistedModelCoolingDown, modelQuotaCooldownMs, recordModelOverload, recordModelQuotaCooldown } from "@/lib/models/overload-breaker";
import { applyVerdict, classifyUpstream, isDegradedFunction, summarizeFailures, upstreamRetryAfter, type UpstreamVerdict } from "@/lib/failures";
import { quotaFailure, quotaVerdict, reserveQuota, settleQuota, type QuotaReservation } from "@/lib/quota/ledger";
import { estimateOutputReserve, estimatePromptTokens, resolveUsage } from "@/lib/quota/estimate";
import { tokenCounts } from "@/lib/usage/tokens";
import { RequestValidationError } from "@/lib/validation";
import { JEV_DAILY_LIMIT } from "@/lib/jev-limit";
export const runtime = "nodejs";
export const maxDuration = 300;
// Upper bound on real upstream calls per client request. Cooled-down or
// unavailable bindings are skipped before dispatch and do not count here.
const MAX_UPSTREAM_ATTEMPTS = 12;
const NON_STREAM_BUDGET_MS = 250_000;
const ajv=new Ajv({allErrors:true,strict:false,allowUnionTypes:true});
function resolveCandidates(id: string, category="code", internalAliases?: Record<string,string[]>): ModelProfile[] { const alias=id==="fr-auto"?`fr-${category}`:id;const ids = ALIASES[alias] || internalAliases?.[alias] || [id]; return ids.map(x => MODEL_BY_ID.get(x)).filter((x): x is ModelProfile => Boolean(x && x.status === "ready" && x.text === "passed")); }
async function classifyAuto(body:CanonicalChat,keyId:string,allowed:boolean) {
  const fallback=body.messages.some((m:any)=>Array.isArray(m?.content)&&m.content.some((p:any)=>p?.type==="image_url"))?"vision":body.reasoning_effort==="high"?"quality":body.reasoning_effort==="low"||body.reasoning_effort==="minimal"?"fast":"code";
  if(!allowed)return fallback;
  try { const db=await getDb();const settings=await db.collection("settings").findOne({_id:"jev-routing" as any});if(settings?.enabled!==true||settings?.acknowledged!==true)return fallback;
    const text=body.messages.filter((m:any)=>m.role==="user").map((m:any)=>typeof m.content==="string"?m.content:Array.isArray(m.content)?m.content.filter((p:any)=>p.type==="text").map((p:any)=>p.text).join(" "):"").join("\n").slice(-8192);
    const requirements={tools:Boolean(body.tools?.length),strictSchema:(body.response_format as any)?.type==="json_schema",vision:fallback==="vision",reasoning:body.reasoning_effort||"medium"};const hash=hashClientKey(`${keyId}:${text}:${JSON.stringify(requirements)}:classify-v1`);const kv=getKv();const cached=await kv.get(`fr:v1:jev:cache:${hash}`);if(typeof cached==="string"&&["fast","code","quality","vision"].includes(cached))return cached;
    if(!await useDailyBudgets([{id:`jev-total:${keyId}`,limit:JEV_DAILY_LIMIT},{id:`classifier:${keyId}`,limit:25}]))return fallback;
    const response=await callSystemOne({model:"jev-latest",state:{excerpt:text,requirements},questions:{category:{type:"choice",instructions:"Choose the best model category for this coding assistant request.",criteria:{fast:"Short, simple, low latency task",code:"General software engineering or coding task",quality:"Complex reasoning or high quality task",vision:"Task requires understanding provided images"}}}},undefined,1000);
    if(!response.ok)return fallback;const data=await response.json() as any;const answer=data.answers?.category;const category=answer?.choice;if(Number(answer?.confidence??0)<.85||!["fast","code","quality","vision"].includes(category))return fallback;await kv.set(`fr:v1:jev:cache:${hash}`,category,{ex:900});return category;
  }catch{return fallback;}
}
function supportsReasoningEffort(profile:ModelProfile,effort:string|undefined){
  // Nemotron's hosted API supports low/high; medium is already supported by
  // this integration.
  // "minimal" turns its thinking off (buildProviderChatBody sends enable_thinking: false).
  if(profile.id==="nvidia/nvidia/nemotron-3.5-super-vl-120b-a12b")return effort==="minimal"||effort==="low"||effort==="medium"||effort==="high";
  return ["nvidia/z-ai/glm-5.3-flash","nvidia/deepseek-ai/deepseek-v4.1-flash","google/gemini-3.6-flash"].includes(profile.id);
}
function supportsRequest(profile: ModelProfile, body: CanonicalChat) {
  // Some Mistral model families reject developer messages. The provider body
  // builder can translate developer-only requests, but cannot preserve the
  // priority distinction when system and developer messages both appear.
  if (profile.provider === "mistral") {
    const hasDeveloper = body.messages.some((message: any) => message?.role === "developer");
    const hasSystem = body.messages.some((message: any) => message?.role === "system");
    if (hasDeveloper && hasSystem) return false;
  }
  // Matilda rejects sampling controls and native tool fields. Fail explicitly
  // rather than silently changing a caller's semantics.
  if (profile.provider === "matilda") {
    if (body.temperature !== undefined || body.top_p !== undefined || body.stop !== undefined || body.reasoning_effort !== undefined) return false;
  }
  if (body.tools && body.tools.length && profile.tools !== "passed") return false;
  if (body.tools?.some((t:any)=>t?.function?.strict===true) && profile.schema !== "passed") return false;
  if (body.response_format && (body.response_format as any).type === "json_schema" && profile.schema !== "passed") return false;
  if (body.response_format && (body.response_format as any).type === "json_object" && profile.schema === "failed") return false;
  const hasImage = body.messages.some((m: any) => Array.isArray(m?.content) && m.content.some((p: any) => p?.type === "image_url"));
  if (hasImage && profile.vision !== "passed") return false;
  const effort = body.reasoning_effort;
  const fastAliasHint=body.model.startsWith("fr-")&&(effort==="low"||effort==="minimal")&&profile.latency==="fast";
  if (effort && effort !== "medium" && !supportsReasoningEffort(profile,effort) && !fastAliasHint) return false;
  return true;
}
function providerRequestBody(profile:ModelProfile,input:CanonicalChat,alias:boolean){const body:any={...input,model:profile.upstream,stream:true,stream_options:{...input.stream_options,include_usage:true}};const fastAliasHint=alias&&(input.reasoning_effort==="low"||input.reasoning_effort==="minimal")&&profile.latency==="fast";if(fastAliasHint&&!supportsReasoningEffort(profile,input.reasoning_effort))delete body.reasoning_effort;return body;}
function validateGenerated(input:CanonicalChat,content:string,toolCalls:any[]){
  const format=input.response_format as any;
  if(format?.type==="json_object"){try{JSON.parse(content)}catch{return "invalid_json_output"}}
  if(format?.type==="json_schema"&&format.json_schema?.strict===true){try{const valid=ajv.compile(format.json_schema.schema);if(!valid(JSON.parse(content)))return "json_schema_validation_failed"}catch{return "json_schema_validation_failed"}}
  for(const call of toolCalls){let args:any;try{args=JSON.parse(call.function.arguments)}catch{return "invalid_tool_arguments"}const declaration=(input.tools as any[]|undefined)?.find(t=>t?.function?.name===call.function.name);if(!declaration)return "unknown_tool_call";if(declaration.function.strict===true){try{const valid=ajv.compile(declaration.function.parameters);if(!valid(args))return "tool_schema_validation_failed"}catch{return "tool_schema_validation_failed"}}}
  return null;
}
function decodeSseEvent(text: string) { const data = parseSseData(text).join("\n"); if (!data || data === "[DONE]") return null; try { return JSON.parse(data); } catch { return null; } }
async function upstreamErrorCode(response:Response){try{const body=await response.clone().json() as any;if(isDegradedFunction(body))return "degraded_function";const code=body?.error?.code??body?.error?.status??body?.code;return typeof code==="string"||typeof code==="number"?String(code).replace(/[^A-Za-z0-9_.-]/g,"").slice(0,80):""}catch{return ""}}
function verdictFor(status:number|null,reason:string):UpstreamVerdict{return {status,action:"continue",reason};}

function streamChatResponse(args:{request:Request;rid:string;input:CanonicalChat;keyId:string;candidates:ModelProfile[];alias:boolean;db:Awaited<ReturnType<typeof getDb>>;promptTokens:number}) {
  const {request,rid,input,keyId,candidates,alias,db,promptTokens}=args;
  const encoder=new TextEncoder();
  const strict=Boolean((input.response_format as any)?.type==="json_object"||(input.response_format as any)?.type==="json_schema"&&(input.response_format as any)?.json_schema?.strict===true||(input.tools as any[]|undefined)?.some(t=>t.function?.strict===true));
  const aborter=new AbortController();
  let activeReader:ReadableStreamDefaultReader<Uint8Array>|undefined;
  let activeScopes:string[]|undefined;
  let activeLease:string|undefined;
  let heartbeat:ReturnType<typeof setInterval>|undefined;
  let deadline:ReturnType<typeof setTimeout>|undefined;
  let cancelled=false;
  let activeQuota:QuotaReservation|undefined;
  let attemptUsage:any;
  let attemptContent="";
  let attemptTools:any;
  let attemptOutcome:"completed"|"failed"|"cancelled"|"pre_dispatch"="failed";
  const onRequestAbort=()=>aborter.abort(request.signal.reason);
  request.signal.addEventListener("abort",onRequestAbort,{once:true});
  if(request.signal.aborted)onRequestAbort();
  const headers=new Headers({"content-type":"text/event-stream; charset=utf-8","cache-control":"no-store, no-transform",connection:"keep-alive","x-request-id":rid});
  if(!alias)headers.set("x-freerouter-resolved-model",candidates[0].id);
  const stream=new ReadableStream<Uint8Array>({
    start(controller){
      let closed=false;
      const write=(value:string)=>{if(!closed&&!cancelled)controller.enqueue(encoder.encode(value))};
      const close=()=>{if(closed||cancelled)return;closed=true;if(heartbeat)clearInterval(heartbeat);if(deadline)clearTimeout(deadline);request.signal.removeEventListener("abort",onRequestAbort);controller.close()};
      const failFrame=(message:string,code:string)=>write(`data: ${JSON.stringify({error:{message,type:"server_error",code,request_id:rid}})}\n\n`);
      write(": freerouter connected\n\n");
      heartbeat=setInterval(()=>write(": freerouter keepalive\n\n"),10000);
      deadline=setTimeout(()=>aborter.abort(new Error("gateway_deadline")),275000);
      void (async()=>{
        const failures:UpstreamVerdict[]=[];
        let dispatched=0;
        let semanticDelivered=false;
        let finalStatus="pending";
        // Bookkeeping runs in order behind the reply. Awaited in line, it held the first token back by about ten database
        // trips, 3 to 5 seconds on every request (measured from Codoptic, 26 Dec 2026). It finishes before the stream closes.
        let bookkeeping:Promise<unknown>=Promise.resolve();
        const later=(write:()=>Promise<unknown>)=>{bookkeeping=bookkeeping.then(write).catch(()=>undefined)};
        try {
          later(()=>db.collection("requests").updateOne({requestId:rid},{$setOnInsert:{requestId:rid,keyId,requestedModel:input.model,status:"admitted",createdAt:new Date(),expiresAt:new Date(Date.now()+7*86400000),alias}}, {upsert:true}));
          for(const profile of candidates){
            const triedFrom=failures.length;
            if(dispatched>=MAX_UPSTREAM_ATTEMPTS||aborter.signal.aborted)break;
            // One trip for everything the choice of credential needs.
            const [cooling, credentials, healthRows, bindingRows] = await Promise.all([
              isPersistedModelCoolingDown(db,profile.provider,profile.upstream),
              getProviderCredentials(profile.provider),
              db.collection<any>("credential_health").find({provider: profile.provider}).toArray(),
              db.collection<any>("model_bindings").find({provider: profile.provider, model: profile.upstream}).toArray()
            ]);
            if(cooling){failures.push(verdictFor(503,"503:model_overload_cooldown"));continue;}
            if(!credentials.length)continue;
            const healthMap = new Map(healthRows.map(h => [h.fingerprint, h]));
            const bindingMap = new Map(bindingRows.map(b => [b.fingerprint, b]));
            
            const ranked = credentials.map(c => {
              const binding = bindingMap.get(c.fingerprint);
              const health = healthMap.get(c.fingerprint);
              return {c, rank: binding?.status==="healthy"?0:health?.authStatus==="healthy"?1:2};
            });
            const ordered=[0,1,2].flatMap(rank=>{const group=ranked.filter(x=>x.rank===rank).map(x=>x.c);if(!group.length)return[];const start=(Date.now()+profile.id.length+rank)%group.length;return [...group.slice(start),...group.slice(0,start)]});
            
            // Hoist request body building outside credential loop
            const baseBody = providerRequestBody(profile, input, alias);
            
            const triedProfileFrom=dispatched;
            for(const credential of ordered){
              if(dispatched>=MAX_UPSTREAM_ATTEMPTS||aborter.signal.aborted)break;
              // Checked just above for the first attempt; a failed attempt may have opened the breaker since.
              if(dispatched>triedProfileFrom&&await isPersistedModelCoolingDown(db,profile.provider,profile.upstream)){failures.push(verdictFor(503,"503:model_overload_cooldown"));break;}
              const lease=`${rid}:${profile.id}:${credential.slot}`;
              const scopes=["global",`client:${keyId}`,`provider:${profile.provider}:account:${credential.slot}`,`binding:${profile.id}:${credential.slot}`];
              let attemptIndex = dispatched;
              try{
                const health = healthMap.get(credential.fingerprint);
                if(health&&(health.paused===true||health.authStatus==="invalid"||(health.cooldownUntil&&new Date(health.cooldownUntil)>new Date())))continue;
                const binding = bindingMap.get(credential.fingerprint);
                if(binding?.status==="unavailable"||(binding?.cooldownUntil&&new Date(binding.cooldownUntil)>new Date())||((input.response_format as any)?.type==="json_schema"&&binding?.schemaStatus==="failed")||(input.tools as any[]|undefined)?.some(t=>t.function?.strict===true&&binding?.schemaStatus==="failed"))continue;
                const admission=await checkAdmission(scopes,lease);
                if(!admission.allowed){failures.push(verdictFor(429,"429:admission_denied"));continue;}
                activeScopes=scopes;activeLease=lease;
                const quota=await reserveQuota({profile,slot:credential.slot,estimate:promptTokens+estimateOutputReserve(input,profile),attemptId:lease});
                if(!quota.allowed){failures.push(quotaVerdict(quota.reason,quota.retryAfterMs));await releaseAdmission(scopes,lease);activeScopes=undefined;activeLease=undefined;continue;}
                activeQuota=quota.reservation;attemptUsage=undefined;attemptContent="";attemptTools=undefined;attemptOutcome="failed";
                dispatched++;
                attemptIndex = dispatched - 1;
                const slot=credential.slot,dispatchedAt=new Date();
                later(()=>db.collection<any>("requests").updateOne({requestId:rid},{$push:{attempts:{model:profile.id,provider:profile.provider,credentialSlot:slot,status:"dispatched",startedAt:dispatchedAt}},$set:{status:"connecting",model:profile.id,provider:profile.provider,credentialSlot:slot}} as any));
                const body = baseBody;
                const requestStartedAt=new Date();
                const upstream=await upstreamChat(profile,credential,body,aborter.signal);
                if(!upstream.ok||!upstream.body){
                  const verdict=classifyUpstream({status:upstream.status,providerCode:await upstreamErrorCode(upstream),retryAfter:await upstreamRetryAfter(upstream)});
                  attemptOutcome="pre_dispatch";
                  failures.push(verdict);
                  later(()=>db.collection("requests").updateOne({requestId:rid},{$set:{[`attempts.${attemptIndex}.status`]:"failed",[`attempts.${attemptIndex}.failure`]:verdict.reason}}));
                  await releaseAdmission(scopes,lease);activeScopes=undefined;activeLease=undefined;
                  // An earlier attempt's queued "healthy" must not land after this verdict and hide it.
                  await bookkeeping;
                  await applyVerdict(db,verdict,{provider:profile.provider,model:profile.upstream,fingerprint:credential.fingerprint});
                  if(verdict.overload)await recordModelOverload(db,profile.provider,profile.upstream);
                  if(verdict.action!=="continue")break;
                  continue;
                }
                const headersAt=new Date();
                later(()=>db.collection("credential_health").updateOne({provider:profile.provider,fingerprint:credential.fingerprint},{$set:{authStatus:"healthy",lastSuccessAt:new Date(),lastSuccessModel:profile.upstream}},{upsert:true}));
                later(()=>db.collection("model_bindings").updateOne({provider:profile.provider,model:profile.upstream,fingerprint:credential.fingerprint},{$set:{status:"healthy",lastSuccessAt:new Date()},$unset:{cooldownUntil:"",reason:""}},{upsert:true}));
                later(()=>clearModelOverload(db,profile.provider,profile.upstream,requestStartedAt));
                later(()=>db.collection("requests").updateOne({requestId:rid},{$set:{status:"streaming",[`attempts.${attemptIndex}.status`]:"streaming",[`attempts.${attemptIndex}.headersAt`]:headersAt}}));
                activeReader=upstream.body.getReader();
                const decoder=new TextDecoder();let buffer="",doneSent=false,semantic=false,roleSent=false,bufferedBytes=0,sawToolCall=false;
                const toolIndex=new Map<string,number>(),toolCallId=new Map<string,string>(),toolIds=new Map<number,Set<string>>(),finished=new Set<number>();
                const protocolState={toolIndex,toolCallId,toolIds,finished};
                const buffered:any[]=[];
                let content="";const toolCalls=new Map<number,any>();let terminalFinish:string|undefined;
                const parseEvent=(raw:string):boolean=>{
                  if(raw.trimStart().startsWith(":"))return false;
                  const data=parseSseData(raw).join("\n");if(!data)return false;
                  if(data==="[DONE]"){doneSent=true;return true;}
                  let event:any;try{event=JSON.parse(data)}catch{throw new Error("upstream_protocol_error")}
                  if(event?.usage)attemptUsage=event.usage;
                  const normalized=normalizeChatEvent(event,profile.id,protocolState,input.stream_options?.include_usage===true) as any;
                  if(!normalized)return false;
                  const visibleChoices=[];
                  for(const choice of normalized.choices||[]){
                    const delta=choice.delta||{};delete delta.reasoning_content;delete delta.reasoning;
                    if(typeof delta.content==="string"){attemptContent+=delta.content;if(strict)content+=delta.content;}
                    for(const call of delta.tool_calls||[]){sawToolCall=true;if(strict){const prior=toolCalls.get(call.index)||{id:call.id,type:"function",function:{name:"",arguments:""}};if(call.id)prior.id=call.id;if(call.function?.name)prior.function.name+=call.function.name;if(call.function?.arguments)prior.function.arguments+=call.function.arguments;toolCalls.set(call.index,prior);}}
                    if(choice.finish_reason)terminalFinish=choice.finish_reason;
                    if(Object.keys(delta).length||choice.finish_reason)visibleChoices.push({...choice,delta});
                  }
                  const cleaned={...normalized,...(Array.isArray(normalized.choices)?{choices:visibleChoices}:{})};
                  if(input.stream_options?.include_usage!==true)delete cleaned.usage;
                  const meaningful=visibleChoices.some((c:any)=>{const d=c.delta||{};return (typeof d.content==="string"&&d.content.length>0)||(d.tool_calls?.length>0)||typeof d.refusal==="string";});
                  if(meaningful)semantic=true;
                  if(strict){
                    if(semantic||visibleChoices.length||cleaned.usage){const eventSize=encoder.encode(JSON.stringify(cleaned)).byteLength;bufferedBytes+=eventSize;if(bufferedBytes>8*1024*1024)throw new Error("structured_output_too_large");buffered.push(cleaned);}
                  }else if(semantic){
                    if(!roleSent){write(`data: ${JSON.stringify({id:cleaned.id||`chatcmpl-${rid}`,object:"chat.completion.chunk",created:cleaned.created||Math.floor(Date.now()/1000),model:profile.id,choices:[{index:0,delta:{role:"assistant"},finish_reason:null}]})}\n\n`);roleSent=true;}
                    if(visibleChoices.length||cleaned.usage)write(`data: ${JSON.stringify(cleaned)}\n\n`);
                    semanticDelivered=true;
                  }
                  return false;
                };
                while(!doneSent){
                  // Before any content has reached the caller, a stream that sends nothing for upstreamIdleMs() is dropped and the next candidate tried.
                  let idleTimer:ReturnType<typeof setTimeout>|undefined;
                  const next=semanticDelivered?activeReader.read():Promise.race([activeReader.read(),new Promise<never>((_,reject)=>{idleTimer=setTimeout(()=>reject(new Error("upstream_stream_idle")),upstreamIdleMs())})]);
                  const {done,value}=await next.finally(()=>{if(idleTimer)clearTimeout(idleTimer)});if(done)break;
                  buffer+=decoder.decode(value,{stream:true});if(buffer.length>4*1024*1024)throw new Error("upstream_event_too_large");const parts=buffer.split(/\r?\n\r?\n/);buffer=parts.pop()||"";
                  for(const part of parts)parseEvent(part);
                  if(doneSent)break;
                }
                buffer+=decoder.decode();if(buffer.trim())parseEvent(buffer);
                const assembledTools=[...toolCalls.values()];attemptTools=assembledTools;
                const invalid=strict?validateGenerated(input,content,assembledTools):null;
                if(invalid){
                  attemptOutcome="failed";
                  failures.push(verdictFor(200,invalid));await db.collection("model_bindings").updateOne({provider:profile.provider,model:profile.upstream,fingerprint:credential.fingerprint},{$set:{schemaStatus:"failed",schemaFailure:invalid,checkedAt:new Date()}},{upsert:true});
                  later(()=>db.collection("requests").updateOne({requestId:rid},{$set:{[`attempts.${attemptIndex}.status`]:"invalid_output",[`attempts.${attemptIndex}.failure`]:invalid}}));
                  await releaseAdmission(scopes,lease);activeScopes=undefined;activeLease=undefined;continue;
                }
                if(!doneSent||!semantic){
                  attemptOutcome="failed";
                  const reason=!doneSent?"incomplete_upstream_stream":"empty_upstream_output";failures.push(verdictFor(null,reason));
                  later(()=>db.collection("requests").updateOne({requestId:rid},{$set:{[`attempts.${attemptIndex}.status`]:"failed",[`attempts.${attemptIndex}.failure`]:reason}}));
                  await releaseAdmission(scopes,lease);activeScopes=undefined;activeLease=undefined;
                  if(semanticDelivered){failFrame("Upstream stream ended before completion","incomplete_upstream_stream");finalStatus="failed";break;}
                  continue;
                }
                if(strict){for(const event of buffered)write(`data: ${JSON.stringify(event)}\n\n`);semanticDelivered=true;}
                if(!terminalFinish&&semanticDelivered)write(`data: ${JSON.stringify({id:`chatcmpl-${rid}`,object:"chat.completion.chunk",created:Math.floor(Date.now()/1000),model:profile.id,choices:[{index:0,delta:{},finish_reason:sawToolCall?"tool_calls":"stop"}]})}\n\n`);
                write("data: [DONE]\n\n");
                attemptOutcome="completed";
                later(()=>db.collection("requests").updateOne({requestId:rid},{$set:{status:"completed",resolvedModel:profile.id,completedAt:new Date(),tokens:tokenCounts(attemptUsage)??null,[`attempts.${attemptIndex}.status`]:"completed"}}));
                finalStatus="completed";break;
              }catch(error){
                attemptOutcome=aborter.signal.aborted?"cancelled":"failed";
                if(activeScopes&&activeLease){await releaseAdmission(activeScopes,activeLease).catch(()=>undefined);activeScopes=undefined;activeLease=undefined;}
                if(aborter.signal.aborted){failures.push(verdictFor(null,"aborted"));break;}
                const reason=error instanceof Error?error.message:"upstream_error";failures.push(verdictFor(null,reason));
                if(reason==="upstream_stream_idle")await recordModelOverload(db,profile.provider,profile.upstream).catch(()=>undefined);
                if(semanticDelivered){failFrame("Upstream stream failed",reason==="upstream_protocol_error"?reason:"upstream_stream_error");finalStatus="failed";break;}
                later(()=>db.collection("requests").updateOne({requestId:rid},{$set:{status:"retrying",[`attempts.${attemptIndex}.status`]:"failed",[`attempts.${attemptIndex}.failure`]:reason}}));
              }finally{
                if(activeReader){await activeReader.cancel().catch(()=>undefined);activeReader=undefined;}
                if(activeQuota){const usage=attemptUsage||attemptContent||attemptTools?.length?resolveUsage(attemptUsage,promptTokens,attemptContent,attemptTools):undefined;await settleQuota(activeQuota,{outcome:attemptOutcome,usage}).catch(()=>undefined);activeQuota=undefined;}
                if(activeScopes&&activeLease){await releaseAdmission(activeScopes,activeLease).catch(()=>undefined);activeScopes=undefined;activeLease=undefined;}
              }
            }
            if(!semanticDelivered){const quotaMs=modelQuotaCooldownMs(failures.slice(triedFrom));if(quotaMs)await recordModelQuotaCooldown(db,profile.provider,profile.upstream,quotaMs).catch(()=>undefined);}
            if(!alias||semanticDelivered)break;
          }
          if(finalStatus!=="completed"&&finalStatus!=="failed"){
            const quota=quotaFailure(failures);
            const summary=quota?{status:429,message:"Gateway quota is exhausted",code:"quota_exhausted"}:summarizeFailures(failures,dispatched);
            failFrame(quota?"Gateway quota is exhausted":summary.status===429?"Upstream quota is temporarily exhausted":"No eligible upstream produced a complete response",summary.code);
          }
          later(()=>db.collection("requests").updateOne({requestId:rid},{$set:{status:finalStatus,completedAt:new Date(),failureStatuses:failures.map(f=>f.reason),dispatchedAttempts:dispatched}}));
        }catch(error){
          const reason=error instanceof Error?error.message:"gateway_stream_error";
          if(!aborter.signal.aborted)failFrame("Gateway could not complete the request",reason==="gateway_deadline"?"gateway_timeout":"gateway_stream_error");
          later(()=>db.collection("requests").updateOne({requestId:rid},{$set:{status:"failed",completedAt:new Date(),failureStatuses:[reason],dispatchedAttempts:dispatched}}));
        }finally{await bookkeeping;close();}
      })();
    },
    async cancel(){cancelled=true;aborter.abort(new Error("client_disconnected"));if(heartbeat)clearInterval(heartbeat);if(deadline)clearTimeout(deadline);request.signal.removeEventListener("abort",onRequestAbort);await activeReader?.cancel().catch(()=>undefined);if(activeQuota){const usage=attemptUsage||attemptContent||attemptTools?.length?resolveUsage(attemptUsage,promptTokens,attemptContent,attemptTools):undefined;await settleQuota(activeQuota,{outcome:"cancelled",usage}).catch(()=>undefined);activeQuota=undefined;}if(activeScopes&&activeLease)await releaseAdmission(activeScopes,activeLease).catch(()=>undefined);},
  });
  return new Response(stream,{headers});
}
export async function POST(request: Request) {
  // Caller correlation headers must never become the accounting identity.
  const rid = `fr_${randomUUID()}`;
  let input: CanonicalChat;
  try { input = translateChatRequest(await readJson(request)); } catch (e) {
    if (e instanceof RequestValidationError) return jsonError(400, e.message, e.kind === "unsupported_parameter" ? "unsupported_parameter" : "invalid_request", rid, e.param);
    const m = e instanceof Error ? e.message : "Invalid request";
    return jsonError(m === "body_too_large" ? 413 : m === "unsupported_content_type"||m==="unsupported_encoding" ? 415 : 400, m, "invalid_request", rid);
  }
  const internalClient = consumeInternalClient(request);
  const auth = internalClient ? { key: internalClient } : await authenticateClient(request, "chat", input.model);
  if ("error" in auth) return jsonError(auth.error === "invalid_api_key" ? 401 : 403, auth.error === "invalid_api_key" ? "Invalid API key" : "API key cannot access this request", String(auth.error), rid);
  const alias = input.model.startsWith("fr-"); const category=input.model==="fr-auto"?await classifyAuto(input,String(auth.key._id),auth.key.allowJevRouting!==false):"code"; const declared = resolveCandidates(input.model,category,internalClient?INTERNAL_ALIASES:undefined); let candidates = declared.filter(p => supportsRequest(p,input));
  if (!candidates.length) return declared.length ? jsonError(400, "The selected model does not support one or more requested capabilities", "unsupported_capability", rid) : jsonError(404, "Unknown or unavailable model", "model_not_found", rid);
  // A candidate that cannot take this request (Matilda's 16,000-character message limit) is dropped from the chain;
  // the request is refused only when no candidate can take it. Refusing it outright made fr-quality reject every
  // long prompt although Matilda is tenth in its chain.
  let refusal: ProviderRequestError | undefined;
  candidates = candidates.filter((profile) => {
    try { buildProviderChatBody(profile, input); return true; }
    catch (error) { if (error instanceof ProviderRequestError) { refusal ??= error; return false; } return true; }
  });
  if (!candidates.length && refusal) return jsonError(refusal.status, refusal.message, refusal.code, rid);
  const failures: UpstreamVerdict[] = [];
  const db = await getDb();
  const promptTokens=estimatePromptTokens(input.messages,input.tools);
  if(input.stream===true)return streamChatResponse({request,rid,input,keyId:String(auth.key._id),candidates,alias,db,promptTokens});
  let dispatched = 0;
  const budgetEndsAt = Date.now() + NON_STREAM_BUDGET_MS;
  for (const profile of candidates) {
    const triedFrom = failures.length;
    if(dispatched>=MAX_UPSTREAM_ATTEMPTS||Date.now()>budgetEndsAt||request.signal.aborted)break;
    if(await isPersistedModelCoolingDown(db,profile.provider,profile.upstream)){failures.push(verdictFor(503,"503:model_overload_cooldown"));continue;}
    const credentials = await getProviderCredentials(profile.provider);
    if (!credentials.length) continue;
    
    // Bulk fetch credential health and model bindings - eliminates N+1 queries
    const fingerprints = credentials.map(c => c.fingerprint);
    const [healthRows, bindingRows] = await Promise.all([
      db.collection<any>("credential_health").find({provider: profile.provider, fingerprint: {$in: fingerprints}}).toArray(),
      db.collection<any>("model_bindings").find({provider: profile.provider, model: profile.upstream, fingerprint: {$in: fingerprints}}).toArray()
    ]);
    const healthMap = new Map(healthRows.map(h => [h.fingerprint, h]));
    const bindingMap = new Map(bindingRows.map(b => [b.fingerprint, b]));
    
    const ranked = credentials.map(c => {
      const binding = bindingMap.get(c.fingerprint);
      const health = healthMap.get(c.fingerprint);
      return {c, rank: binding?.status==="healthy"?0:health?.authStatus==="healthy"?1:2, binding: bindingMap.get(c.fingerprint)};
    });
    const ordered=[0,1,2].flatMap(rank=>{const group=ranked.filter(x=>x.rank===rank).map(x=>x.c);if(!group.length)return[];const start=(Date.now()+profile.id.length+rank)%group.length;return [...group.slice(start),...group.slice(0,start)]});
    
    // Hoist request body building outside credential loop
    const baseBody = providerRequestBody(profile, input, alias);
    
    for (const credential of ordered) {
      if(dispatched>=MAX_UPSTREAM_ATTEMPTS||Date.now()>budgetEndsAt||request.signal.aborted)break;
      if(await isPersistedModelCoolingDown(db,profile.provider,profile.upstream)){failures.push(verdictFor(503,"503:model_overload_cooldown"));break;}
      const lease = `${rid}:${profile.id}:${credential.slot}`;
      const scopes=[`global`, `client:${auth.key._id}`, `provider:${profile.provider}:account:${credential.slot}`, `binding:${profile.id}:${credential.slot}`];
      let admitted = false;
      let quotaReservation: QuotaReservation | undefined;
      let attemptUsage: any;
      let attemptContent = "";
      let attemptTools: any;
      let attemptOutcome: "completed" | "failed" | "cancelled" | "pre_dispatch" = "failed";
      try {
        const health = healthMap.get(credential.fingerprint);
        if(health&&(health.paused===true||health.authStatus==="invalid"||(health.cooldownUntil&&new Date(health.cooldownUntil)>new Date())))continue;
        const binding = bindingMap.get(credential.fingerprint);
        if(binding?.status==="unavailable"||(binding?.cooldownUntil&&new Date(binding.cooldownUntil)>new Date())||((input.response_format as any)?.type==="json_schema"&&binding?.schemaStatus==="failed")||(input.tools as any[]|undefined)?.some(t=>t.function?.strict===true&&binding?.schemaStatus==="failed"))continue;
        const admission = await checkAdmission(scopes, lease);
        if (!admission.allowed) continue; admitted = true;
        const quota = await reserveQuota({profile,slot:credential.slot,estimate:promptTokens+estimateOutputReserve(input,profile),attemptId:lease});
        if (!quota.allowed) { failures.push(quotaVerdict(quota.reason,quota.retryAfterMs)); continue; }
        quotaReservation = quota.reservation;
        const body = baseBody;
        dispatched++;
        const requestStartedAt=new Date();
        const upstream = await upstreamChat(profile, credential, body, request.signal);
        if (!upstream.ok || !upstream.body) {
          const verdict=classifyUpstream({status:upstream.status,providerCode:await upstreamErrorCode(upstream),retryAfter:await upstreamRetryAfter(upstream)});
          attemptOutcome="pre_dispatch";
          failures.push(verdict);await releaseAdmission(scopes,lease);
          await applyVerdict(db,verdict,{provider:profile.provider,model:profile.upstream,fingerprint:credential.fingerprint});
          if(verdict.overload)await recordModelOverload(db,profile.provider,profile.upstream);
          if(verdict.action!=="continue")break;
          continue;
        }
        await db.collection("credential_health").updateOne({provider:profile.provider,fingerprint:credential.fingerprint},{$set:{authStatus:"healthy",lastSuccessAt:new Date(),lastSuccessModel:profile.upstream}},{upsert:true});await db.collection("model_bindings").updateOne({provider:profile.provider,model:profile.upstream,fingerprint:credential.fingerprint},{$set:{status:"healthy",lastSuccessAt:new Date()},$unset:{cooldownUntil:"",reason:""}},{upsert:true});
        await clearModelOverload(db,profile.provider,profile.upstream,requestStartedAt);
        const record = { requestId: rid, keyId: String(auth.key._id), requestedModel: input.model, model: profile.id, provider: profile.provider, credentialSlot: credential.slot, status: "streaming", createdAt: new Date(), expiresAt:new Date(Date.now()+7*86400000), alias };
        void db.collection("requests").insertOne(record).catch(() => undefined);
        const reader = upstream.body.getReader(); const decoder = new TextDecoder(); let buffer = ""; const events: unknown[] = [];
        while (true) { const { done, value } = await reader.read(); if (done) break; buffer += decoder.decode(value, { stream: true }); const chunks = buffer.split(/\r?\n\r?\n/); buffer = chunks.pop() || ""; for (const chunk of chunks) { const event = decodeSseEvent(chunk); if (event) events.push(event); } }
        buffer+=decoder.decode();if(buffer.trim()){const event=decodeSseEvent(buffer);if(event)events.push(event)}
        const streamState={toolIndex:new Map<string,number>(),toolCallId:new Map<string,string>(),toolIds:new Map<number,Set<string>>(),finished:new Set<number>()};const normalized=events.map(e=>normalizeChatEvent(e,profile.id,streamState,true)).filter(Boolean);
        const first = normalized[0] as Record<string, unknown> | undefined; const last = normalized.at(-1) as Record<string, unknown> | undefined;
        const content = normalized.map(e => (e as any)?.choices?.[0]?.delta?.content || "").join("");
        const toolCalls = new Map<number, any>();
        for (const event of normalized as any[]) for (const call of event.choices?.[0]?.delta?.tool_calls || []) { const prior = toolCalls.get(call.index) || { id: call.id, type: "function", function: { name: "", arguments: "" } }; if (call.id) prior.id = call.id; if (call.function?.name) prior.function.name += call.function.name; if (call.function?.arguments) prior.function.arguments += call.function.arguments; if (call.extra_content) prior.extra_content = call.extra_content; toolCalls.set(call.index, prior); }
        await releaseAdmission(scopes, lease); const usage=(normalized as any[]).map(e=>e?.usage).filter(Boolean).at(-1); await db?.collection("requests").updateOne({ requestId: rid }, { $set: { status: "completed", completedAt: new Date(), tokens: tokenCounts(usage) ?? null } });
        const finish=(normalized as any[]).map(e=>e?.choices?.[0]?.finish_reason).filter(Boolean).at(-1);const toolList=[...toolCalls.values()];attemptTools=toolList;const invalid=validateGenerated(input,content,toolList);
        attemptUsage=usage;attemptContent=content;
        if(invalid){attemptOutcome="failed";failures.push(verdictFor(200,invalid));await db.collection("model_bindings").updateOne({provider:profile.provider,model:profile.upstream,fingerprint:credential.fingerprint},{$set:{schemaStatus:"failed",schemaFailure:invalid,checkedAt:new Date()}},{upsert:true});continue;}
        if((input.response_format as any)?.type==="json_schema"||(input.tools as any[]|undefined)?.some(t=>t.function?.strict===true))await db.collection("model_bindings").updateOne({provider:profile.provider,model:profile.upstream,fingerprint:credential.fingerprint},{$set:{schemaStatus:"passed",schemaCheckedAt:new Date()},$unset:{schemaFailure:""}},{upsert:true});
        const choices = [{ index: 0, message: { role: "assistant", content: content || null, ...(toolCalls.size ? { tool_calls: [...toolCalls.values()] } : {}) }, finish_reason: finish || (toolCalls.size ? "tool_calls" : "stop") }];
        attemptOutcome="completed";
        return Response.json({ id: (first as any)?.id || `chatcmpl-${rid}`, object: "chat.completion", created: (first as any)?.created || Math.floor(Date.now()/1000), model: input.model, choices, ...(usage&&input.stream_options?.include_usage===true?{usage}:{}) }, { headers: { "cache-control": "no-store", "x-request-id": rid, "x-freerouter-resolved-model": profile.id } });
      } catch (e) { attemptOutcome=request.signal.aborted?"cancelled":"failed"; if (admitted) await releaseAdmission(scopes, lease).catch(() => undefined); failures.push(verdictFor(null,e instanceof Error ? e.name : "error")); }
      finally {
        if (admitted) { await releaseAdmission(scopes, lease).catch(() => undefined); admitted = false; }
        if (quotaReservation) { const usage=attemptUsage||attemptContent||attemptTools?.length?resolveUsage(attemptUsage,promptTokens,attemptContent,attemptTools):undefined; await settleQuota(quotaReservation,{outcome:attemptOutcome,usage}).catch(()=>undefined); quotaReservation=undefined; }
      }
    }
    const quotaMs = modelQuotaCooldownMs(failures.slice(triedFrom));
    if (quotaMs) await recordModelQuotaCooldown(db, profile.provider, profile.upstream, quotaMs).catch(() => undefined);
    if (!alias) break;
  }
  void db.collection("requests").insertOne({requestId:rid,keyId:String(auth.key._id),requestedModel:input.model,status:"failed",failureStatuses:failures.map(f=>f.reason),dispatchedAttempts:dispatched,createdAt:new Date(),expiresAt:new Date(Date.now()+7*86400000)}).catch(()=>undefined);
  const quota=quotaFailure(failures);
  if(quota)return jsonError(429,"Gateway quota is exhausted","quota_exhausted",rid,null,Math.ceil((quota.retryAfterMs??60000)/1000));
  const summary=summarizeFailures(failures,dispatched);
  return jsonError(summary.status,summary.message,summary.code,rid);
}
