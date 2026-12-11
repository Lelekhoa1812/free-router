"use client";

import { useEffect, useMemo, useState } from "react";
import { Activity, ArrowUpRight, Feather, AudioLines, BookOpen, Check, Clipboard, Code2, Cpu, ExternalLink, FileText, Globe, Image as ImageIcon, KeyRound, Languages, Layers3, MessageSquareText, Mic, Search, ShieldCheck, Sparkles, Waypoints } from "lucide-react";
import { DOCUMENTED_EMBEDDING_POLICY, ENDPOINT_DOCS, type EndpointDoc } from "@/lib/endpoints-docs";
import { EMBEDDING_MODELS } from "@/lib/models/embedding-catalog";
import { DOCUMENT_MODELS, RERANK_MODELS } from "@/lib/models/retrieval-catalog";
import { SPEECH_MODELS, TRANSCRIPTION_MODELS } from "@/lib/models/audio-catalog";
import { OCR_MODELS } from "@/lib/models/ocr-catalog";
import { IMAGE_MODELS } from "@/lib/models/image-catalog";
import { MODERATION_MODELS } from "@/lib/models/moderation-catalog";
import { EXTRACT_MODELS } from "@/lib/models/extract-catalog";
import { TRANSLATION_MODELS } from "@/lib/models/translation-catalog";
import { SEARCH_MODELS } from "@/lib/models/search-catalog";

type Section = "llm" | "humanizer" | "decisions" | "embeddings" | "retrieval" | "audio" | "images" | "ocr" | "moderation" | "extract" | "translation" | "search";
type Language = "curl" | "typescript" | "python";

export function EndpointsPage() {
  const [section, setSection] = useState<Section>("llm");
  const [language, setLanguage] = useState<Language>("curl");
  const [copied, setCopied] = useState("");
  const [baseUrl, setBaseUrl] = useState<string>("");
  const [loading, setLoading] = useState(true);

  // Fetch base URL from public config API
  useEffect(() => {
    async function fetchBaseUrl() {
      try {
        const response = await fetch("/api/public/config", { cache: "no-store" });
        if (response.ok) {
          const data = await response.json();
          if (data.baseUrl) {
            setBaseUrl(data.baseUrl.replace(/\/$/, "") + "/v1");
          }
        }
      } catch {
        // Ignore errors, will use empty string
      } finally {
        setLoading(false);
      }
    }
    fetchBaseUrl();
  }, []);

  // Generate examples dynamically based on baseUrl
  const examples = useMemo(() => {
    const url = baseUrl || "https://your-deployment.vercel.app/v1";
    return {
      llm: {
        curl: `curl ${url}/chat/completions -H "Authorization: Bearer \$FREEROUTER_API_KEY" -H "Content-Type: application/json" -d '{"model":"fr-code","stream":true,"messages":[{"role":"user","content":"Explain this function."}]}'`,
        typescript: `import OpenAI from "openai";

const client = new OpenAI({
  apiKey: process.env.FREEROUTER_API_KEY,
  baseURL: "${url}",
});

const stream = await client.chat.completions.create({
  model: "fr-code",
  stream: true,
  messages: [{ role: "user", content: "Explain this function." }],
});

for await (const chunk of stream) process.stdout.write(chunk.choices[0]?.delta?.content ?? "");`,
        python: `from openai import OpenAI

client = OpenAI(
    api_key="<FREEROUTER_API_KEY>",
    base_url="${url}",
)

stream = client.chat.completions.create(
    model="fr-code",
    stream=True,
    messages=[{"role": "user", "content": "Explain this function."}],
)
for chunk in stream:
    print(chunk.choices[0].delta.content or "", end="")`,
      },
      humanizer: {
        curl: `curl ${url}/humanizer -H "Authorization: Bearer \$FREEROUTER_API_KEY" -H "Content-Type: application/json" -d '{"model":"fr-humanizer","humanizer":{"mode":"rewrite"},"messages":[{"role":"user","content":"In today\u2019s fast-paced world, our new feature plays a pivotal role in enhancing productivity. I hope this helps!"}]}'`,
        typescript: `const response = await fetch("${url}/humanizer", {
  method: "POST",
  headers: {
    Authorization: "Bearer <FREEROUTER_API_KEY>",
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    model: "fr-humanizer",
    humanizer: { mode: "respond" },
    messages: [{ role: "user", content: "Tell my team the release moves to Monday because the payment API changed." }],
  }),
});
const completion = await response.json();
console.log(completion.choices[0].message.content);`,
        python: `import requests

response = requests.post(
    "${url}/humanizer",
    headers={"Authorization": "Bearer <FREEROUTER_API_KEY>"},
    json={
        "model": "fr-humanizer",
        "humanizer": {"mode": "rewrite", "voice_sample": open("my-writing.txt").read()},
        "messages": [{"role": "user", "content": open("draft.md").read()}],
    },
    timeout=300,
)
print(response.json()["choices"][0]["message"]["content"])`,
      },
      decisions: {
        curl: `curl ${url}/decisions -H "Authorization: Bearer \$FREEROUTER_API_KEY" -H "Content-Type: application/json" -d '{"model":"jev/jev-latest","input":"The user asks to refactor a TypeScript service.","questions":[{"type":"choice","name":"task","instructions":"What kind of task is this?","choices":[{"value":"code","description":"Write or change code"},{"value":"explain","description":"Explain existing code"}]}]}'`,
        typescript: `const response = await fetch("${url}/decisions", {
  method: "POST",
  headers: {
    Authorization: "Bearer <FREEROUTER_API_KEY>",
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    model: "jev/jev-latest",
    input: "The user asks to refactor a TypeScript service.",
    questions: [{ type: "choice", name: "task", instructions: "What kind of task is this?", choices: [
      { value: "code", description: "Write or change code" },
      { value: "explain", description: "Explain existing code" },
    ] }],
  }),
});
const decision = await response.json();`,
        python: `import requests

response = requests.post(
    "${url}/decisions",
    headers={"Authorization": "Bearer <FREEROUTER_API_KEY>"},
    json={
        "model": "jev/jev-latest",
        "input": "The user asks to refactor a TypeScript service.",
        "questions": [{"type": "choice", "name": "task", "instructions": "What kind of task is this?", "choices": [
            {"value": "code", "description": "Write or change code"},
            {"value": "explain", "description": "Explain existing code"},
        ]}],
    },
)
print(response.json())`,
      },
      embeddings: {
        curl: `curl ${url}/embeddings -H "Authorization: Bearer \$FREEROUTER_API_KEY" -H "Content-Type: application/json" -d '{"model":"google/gemini-embedding-2","input":["A vector represents this sentence.","A second item can be embedded in the same call."]}'`,
        typescript: `import OpenAI from "openai";

const client = new OpenAI({
  apiKey: process.env.FREEROUTER_API_KEY,
  baseURL: "${url}",
});

const result = await client.embeddings.create({
  // Choose one concrete embedding model from GET /v1/models?type=embedding.
  model: "google/gemini-embedding-2",
  input: ["A vector represents this sentence.", "A second item."],
});
console.log(result.data[0].embedding);`,
        python: `from openai import OpenAI

client = OpenAI(
    api_key="<FREEROUTER_API_KEY>",
    base_url="${url}",
)

result = client.embeddings.create(
    # Choose a concrete embedding model from GET /v1/models?type=embedding.
    model="google/gemini-embedding-2",
    input=["A vector represents this sentence.", "A second item."],
)
print(len(result.data[0].embedding), result.data[0].index)`,
      },
      retrieval: {
        curl: `curl ${url}/rerank -H "Authorization: Bearer \$FREEROUTER_API_KEY" -H "Content-Type: application/json" -d '{"model":"nvidia/nvidia/nemotron-3.5-rerank-8b","query":"Which city is the capital of France?","documents":["Lyon is a large city.","Paris is the capital of France."],"top_n":1}'`,
        typescript: `const response = await fetch("${url}/rerank", {
  method: "POST",
  headers: {
    authorization: \`Bearer \${process.env.FREEROUTER_API_KEY}\`,
    "content-type": "application/json",
  },
  body: JSON.stringify({
    // Choose one concrete rerank model from GET /v1/models?type=rerank.
    model: "nvidia/nvidia/nemotron-3.5-rerank-8b",
    query: "Which city is the capital of France?",
    documents: ["Lyon is a large city.", "Paris is the capital of France."],
    top_n: 1,
  }),
});
const { results } = await response.json();
console.log(results[0].index, results[0].relevance_score);`,
        python: `import requests

response = requests.post(
    "${url}/rerank",
    headers={"authorization": "Bearer <FREEROUTER_API_KEY>"},
    json={
        # Choose one concrete rerank model from GET /v1/models?type=rerank.
        "model": "nvidia/nvidia/nemotron-3.5-rerank-8b",
        "query": "Which city is the capital of France?",
        "documents": ["Lyon is a large city.", "Paris is the capital of France."],
        "top_n": 1,
    },
)
print(response.json()["results"][0])`,
      },
      audio: {
        curl: `curl ${url}/audio/speech -H "Authorization: Bearer \$FREEROUTER_API_KEY" -H "Content-Type: application/json" -d '{"model":"fish/s3-pro-free","input":"Hello from FreeRouter.","response_format":"mp3"}' --output speech.mp3`,
        typescript: `import OpenAI from "openai";

const client = new OpenAI({
  apiKey: process.env.FREEROUTER_API_KEY,
  baseURL: "${url}",
});

// Choose one concrete speech model from the list below.
const speech = await client.audio.speech.create({
  model: "fish/s3-pro-free",
  input: "Hello from FreeRouter.",
  response_format: "mp3",
});
await fs.promises.writeFile("speech.mp3", Buffer.from(await speech.arrayBuffer()));`,
        python: `from openai import OpenAI

client = OpenAI(
    api_key="<FREEROUTER_API_KEY>",
    base_url="${url}",
)

# Choose one concrete speech model from the list below.
speech = client.audio.speech.create(
    model="fish/s3-pro-free",
    input="Hello from FreeRouter.",
    response_format="mp3",
)
speech.write_to_file("speech.mp3")`,
      },
      audioTranscription: {
        curl: `curl ${url}/audio/transcriptions -H "Authorization: Bearer \$FREEROUTER_API_KEY" -F "model=fish/transcribe-2-pro" -F "file=@clip.mp3"`,
        typescript: `import fs from "node:fs";
import OpenAI from "openai";

const client = new OpenAI({
  apiKey: process.env.FREEROUTER_API_KEY,
  baseURL: "${url}",
});

// Choose one concrete transcription model from the list below. Uploads are limited to 4 MiB.
const transcript = await client.audio.transcriptions.create({
  model: "fish/transcribe-2-pro",
  file: fs.createReadStream("clip.mp3"),
});
console.log(transcript.text);`,
        python: `from openai import OpenAI

client = OpenAI(
    api_key="<FREEROUTER_API_KEY>",
    base_url="${url}",
)

# Choose one concrete transcription model from the list below. Uploads are limited to 4 MiB.
transcript = client.audio.transcriptions.create(
    model="fish/transcribe-2-pro",
    file=open("clip.mp3", "rb"),
)
print(transcript.text)`,
      },
      images: {
        curl: `curl ${url}/images/generations -H "Authorization: Bearer $FREEROUTER_API_KEY" -H "content-type: application/json" -d '{"model":"cloudflare/flux-1-schnell","prompt":"a red bicycle on a white background","steps":4}' | python3 -c "import sys,json,base64;open('bicycle.jpg','wb').write(base64.b64decode(json.load(sys.stdin)['data'][0]['b64_json']))"`,
        typescript: `const response = await fetch("${url}/images/generations", {
  method: "POST",
  headers: { Authorization: \`Bearer \${process.env.FREEROUTER_API_KEY}\`, "content-type": "application/json" },
  body: JSON.stringify({ model: "cloudflare/flux-2-dev", prompt: "a red bicycle on a white background", size: "512x512" }),
});
const { data } = await response.json();
const image = Buffer.from(data[0].b64_json, "base64");`,
        python: `import base64, os
import requests

response = requests.post("${url}/images/generations", headers={"Authorization": f"Bearer {os.environ['FREEROUTER_API_KEY']}"}, json={"model": "cloudflare/flux-1-schnell", "prompt": "a red bicycle on a white background", "steps": 4})
open("bicycle.jpg", "wb").write(base64.b64decode(response.json()["data"][0]["b64_json"]))`,
      },
      ocr: {
        curl: `curl ${url}/documents/ocr -H "Authorization: Bearer \$FREEROUTER_API_KEY" -F "model=chandra/ocr" -F "file=@scan.pdf"`,
        typescript: `import { readFile } from "node:fs/promises";

const form = new FormData();
form.append("model", "chandra/ocr");
form.append("file", new Blob([await readFile("scan.pdf")], { type: "application/pdf" }), "scan.pdf");

const response = await fetch("${url}/documents/ocr", {
  method: "POST",
  headers: { Authorization: \`Bearer \${process.env.FREEROUTER_API_KEY}\` },
  body: form,
});
const { markdown, pages, failed_pages } = await response.json();
console.log(markdown, failed_pages);`,
        python: `import requests

with open("scan.pdf", "rb") as file:
    response = requests.post(
        "${url}/documents/ocr",
        headers={"Authorization": "Bearer <FREEROUTER_API_KEY>"},
        data={"model": "chandra/ocr"},
        files={"file": ("scan.pdf", file, "application/pdf")},
    )
result = response.json()
print(result["markdown"], result["failed_pages"])`,
      },
      moderation: {
        curl: `curl ${url}/moderations -H "Authorization: Bearer \$FREEROUTER_API_KEY" -H "content-type: application/json" -d '{"model":"sightengine/text-rules","input":"This is a test message.","lang":"en"}'`,
        typescript: `const response = await fetch("${url}/moderations", {
  method: "POST",
  headers: { Authorization: \`Bearer \${process.env.FREEROUTER_API_KEY}\`, "content-type": "application/json" },
  body: JSON.stringify({ model: "sightengine/text-rules", input: ["First message", "Second message"], lang: "en" }),
});
const { results } = await response.json();
console.log(results.map((item) => item.flagged));`,
        python: `import requests

response = requests.post(
    "${url}/moderations",
    headers={"Authorization": "Bearer <FREEROUTER_API_KEY>"},
    json={"model": "sightengine/text-rules", "input": "This is a test message.", "lang": "en"},
)
print([item["flagged"] for item in response.json()["results"]])`,
      },
      extract: {
        curl: `curl ${url}/extract -H "Authorization: Bearer \$FREEROUTER_API_KEY" -H "content-type: application/json" -d '{"url":"https://example.com"}'`,
        typescript: `const response = await fetch("${url}/extract", {
  method: "POST",
  headers: { Authorization: \`Bearer \${process.env.FREEROUTER_API_KEY}\`, "content-type": "application/json" },
  body: JSON.stringify({ url: "https://example.com" }),
});
const { title, content } = await response.json();
console.log(title, content.slice(0, 200));`,
        python: `import requests

response = requests.post(
    "${url}/extract",
    headers={"Authorization": "Bearer <FREEROUTER_API_KEY>"},
    json={"url": "https://example.com"},
)
page = response.json()
print(page["title"], page["content"][:200])`,
      },
      translation: {
        curl: `curl ${url}/translations -H "Authorization: Bearer \$FREEROUTER_API_KEY" -H "content-type: application/json" -d '{"model":"mymemory/translate","input":"Good morning","source":"en","target":"fr"}'`,
        typescript: `const response = await fetch("${url}/translations", {
  method: "POST",
  headers: { Authorization: \`Bearer \${process.env.FREEROUTER_API_KEY}\`, "content-type": "application/json" },
  body: JSON.stringify({ model: "mymemory/translate", input: ["Good morning", "Thank you"], source: "en", target: "fr" }),
});
const { data } = await response.json();
console.log(data.map((item) => item.text));`,
        python: `import requests

response = requests.post(
    "${url}/translations",
    headers={"Authorization": "Bearer <FREEROUTER_API_KEY>"},
    json={"model": "mymemory/translate", "input": "Good morning", "source": "en", "target": "fr"},
)
print(response.json()["data"][0]["text"])`,
      },
      search: {
        curl: `# model is exa/search, tavily/search or firecrawl/search
curl ${url}/search -H "Authorization: Bearer \$FREEROUTER_API_KEY" -H "content-type: application/json" -d '{"model":"exa/search","query":"retrieval-augmented generation evaluation","num_results":5}'
curl ${url}/search -H "Authorization: Bearer \$FREEROUTER_API_KEY" -H "content-type: application/json" -d '{"model":"tavily/search","query":"retrieval-augmented generation evaluation","include_domains":["arxiv.org"],"contents":"text"}'
curl ${url}/search -H "Authorization: Bearer \$FREEROUTER_API_KEY" -H "content-type: application/json" -d '{"model":"firecrawl/search","query":"retrieval-augmented generation evaluation","contents":"none"}'
# read the top 3 pages in full through the free Reader (any model; the key also needs the extract scope)
curl ${url}/search -H "Authorization: Bearer \$FREEROUTER_API_KEY" -H "content-type: application/json" -d '{"model":"firecrawl/search","query":"retrieval-augmented generation evaluation","num_results":5,"read_results":3,"read_max_chars":8000}'`,
        typescript: `// firecrawl/search accepts contents "highlights" or "none" only; exa/search and tavily/search also accept "text".
for (const model of ["exa/search", "tavily/search", "firecrawl/search"]) {
  const response = await fetch("${url}/search", {
    method: "POST",
    headers: { Authorization: \`Bearer \${process.env.FREEROUTER_API_KEY}\`, "content-type": "application/json" },
    body: JSON.stringify({ model, query: "retrieval-augmented generation evaluation", num_results: 5, contents: "highlights" }),
  });
  const { data, usage } = await response.json(); // usage: cost_usd (Exa) or credits (Tavily, Firecrawl)
  console.log(model, data.map((item) => item.url), usage);
}

// Read the top pages in full: each result gains page.content (Markdown) or page_error.
const read = await fetch("${url}/search", {
  method: "POST",
  headers: { Authorization: \`Bearer \${process.env.FREEROUTER_API_KEY}\`, "content-type": "application/json" },
  body: JSON.stringify({ model: "tavily/search", query: "retrieval-augmented generation evaluation", read_results: 3, read_max_chars: 8000 }),
}).then((response) => response.json());
for (const item of read.data) console.log(item.url, item.page?.content.length ?? item.page_error?.code);`,
        python: `import requests

for model in ["exa/search", "tavily/search", "firecrawl/search"]:
    response = requests.post(
        "${url}/search",
        headers={"Authorization": "Bearer <FREEROUTER_API_KEY>"},
        json={"model": model, "query": "retrieval-augmented generation evaluation", "num_results": 5},
    ).json()
    print(model, [item["url"] for item in response["data"]], response["usage"])

# Read the top pages in full: each result gains page["content"] (Markdown) or page_error.
read = requests.post(
    "${url}/search",
    headers={"Authorization": "Bearer <FREEROUTER_API_KEY>"},
    json={"model": "exa/search", "query": "retrieval-augmented generation evaluation", "read_results": 3, "read_max_chars": 8000},
).json()
for item in read["data"]:
    print(item["url"], len(item["page"]["content"]) if "page" in item else item["page_error"]["code"])`,
      },
    };
  }, [baseUrl]);

  const sections = [
    { id: "llm" as Section, label: "LLM APIs", eyebrow: "OPENAI-COMPATIBLE", title: "Generate with chat or Responses", detail: "Use a routing alias for eligible chat requests, or pin a provider-qualified model when you need a specific model contract.", icon: MessageSquareText },
    { id: "humanizer" as Section, label: "Humanizer", eyebrow: "HUMAN-SOUNDING PROSE", title: "Write or rewrite text that reads as human", detail: "A chat completion with a style guide built in. It strips the patterns that make text read as machine-written and runs only on models able to follow it.", icon: Feather },
    { id: "decisions" as Section, label: "Decisions", eyebrow: "DECISION MODELS", title: "Ask a decision model to decide", detail: "Run named questions against evidence on Jev, OpenRouter's free deciders or free chat models, through OpenAI Decisions or the native TypeSafe System One contract.", icon: Waypoints },
    { id: "embeddings" as Section, label: "Embeddings", eyebrow: "VECTOR REPRESENTATIONS", title: "Embed with a named model", detail: "Embedding models are selected explicitly by model ID. This endpoint never uses fr-auto or another routing alias.", icon: Layers3 },
    { id: "retrieval" as Section, label: "Rerank & parse", eyebrow: "RETRIEVAL MODELS", title: "Rerank and parse with named models", detail: "Reranking orders candidate passages for a query. Document parsing extracts Markdown from one page image. Both take an explicit model ID and never use an alias.", icon: Layers3 },
    { id: "audio" as Section, label: "Speech & transcription", eyebrow: "AUDIO MODELS", title: "Speak and transcribe with named models", detail: "Text to speech streams audio from Fish Audio or ElevenLabs. Speech to text returns a transcript for one uploaded file. Both take an explicit model ID and never use an alias.", icon: AudioLines },
    { id: "images" as Section, label: "Images", eyebrow: "IMAGE MODELS", title: "Generate images with a named model", detail: "Image generation runs FLUX models on Cloudflare Workers AI. Each request names one model, and the image comes back as base64 JPEG.", icon: ImageIcon },
    { id: "ocr" as Section, label: "Document OCR", eyebrow: "DOCUMENT MODELS", title: "Read scanned documents with a named model", detail: "OCR reads one PDF of up to 30 pages, or one PNG or JPEG page, and returns Markdown for each page. Pages that could not be read are reported with their page numbers.", icon: FileText },
    { id: "moderation" as Section, label: "Text moderation", eyebrow: "RULE-BASED MODERATION", title: "Check text with a named moderation model", detail: "Sightengine's rule model checks text for profanity, personal data, links, drugs, weapons, violence, self-harm, extremism, spam and more. Each match names its category and position.", icon: ShieldCheck },
    { id: "extract" as Section, label: "Web extract", eyebrow: "KEYLESS READER", title: "Read a public page as Markdown", detail: "Jina Reader fetches a public URL and returns its main content. It needs no key, so the route is free and shares Reader's per-minute limit.", icon: Globe },
    { id: "translation" as Section, label: "Translation", eyebrow: "KEYLESS TRANSLATION", title: "Translate text with a named model", detail: "MyMemory translates short texts between two named languages. It needs no key, so the route is free and every caller shares the gateway's daily character quota.", icon: Languages },
    { id: "search" as Section, label: "Web search", eyebrow: "WEB SEARCH", title: "Search the web with a named model", detail: "Exa, Tavily and Firecrawl return ranked web pages for a query. Each search spends part of a slot's free monthly balance at that provider.", icon: Search },
  ];

  const current = sections.find((item) => item.id === section)!;
  const Icon = current.icon;

  async function copy(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(label);
      window.setTimeout(() => setCopied(""), 1600);
    } catch {
      setCopied("Copy unavailable");
    }
  }

  return <div className="endpoints-page">
    <section className="endpoints-hero">
      <div className="endpoints-hero-copy">
        <span className="endpoints-eyebrow"><BookOpen size={13}/> API REFERENCE <span className="endpoints-eyebrow-dot"/> VERSION 1</span>
        <h1>One gateway.<br/><span>Four API surfaces.</span></h1>
        <p>Connect an OpenAI SDK or Cursor once, then use chat and Responses models, Jev decisions, explicit vector embeddings, and named reranking or document parsing with the same FreeRouter key.</p>
        <div className="endpoints-base-url"><div><small>BASE URL</small><code>{baseUrl || "https://your-deployment.vercel.app/v1"}</code></div><button className="endpoints-copy" onClick={() => void copy(baseUrl || "https://your-deployment.vercel.app/v1", "Base URL copied")} aria-label="Copy base URL"><Clipboard size={14}/></button></div>
      </div>
      <div className="endpoints-hero-visual" aria-hidden="true"><div className="api-orbit orbit-one"/><div className="api-orbit orbit-two"/><div className="api-core"><Cpu size={24}/></div><span className="api-node node-chat"><MessageSquareText size={15}/></span><span className="api-node node-jev"><Waypoints size={15}/></span><span className="api-node node-vector"><Layers3 size={15}/></span><span className="api-orbit-label label-chat">GENERATE</span><span className="api-orbit-label label-jev">DECIDE</span><span className="api-orbit-label label-vector">EMBED</span></div>
    </section>

    <div className="endpoints-content-grid">
      <aside className="endpoints-rail" aria-label="Endpoint documentation sections">
        <span className="endpoints-rail-label">REFERENCE</span>
        {sections.map(({ id, label, icon: ItemIcon }) => <button key={id} onClick={() => { setSection(id); setLanguage("curl"); }} className={`endpoint-rail-link ${id === section ? "active" : ""}`} aria-current={id === section ? "page" : undefined}><ItemIcon size={16}/><span>{label}</span><ArrowUpRight size={13}/></button>)}
        <div className="endpoints-rail-divider"/><a className="endpoint-rail-link external" href="https://platform.openai.com/docs/api-reference" target="_blank" rel="noreferrer"><ExternalLink size={15}/><span>OpenAI API reference</span></a>
        <div className="endpoints-auth-card"><KeyRound size={15}/><b>One client key</b><p>Send a generated key as a bearer token. Provider secrets stay server-side.</p></div>
      </aside>

      <main className="endpoints-main">
        <div className="endpoint-section-heading"><div className="endpoint-section-icon"><Icon size={18}/></div><div><span className="endpoints-eyebrow">{current.eyebrow}</span><h2>{current.title}</h2><p>{current.detail}</p></div></div>

        {section === "llm" && <div className="endpoint-note endpoint-note-blue"><Sparkles size={15}/><span><b>Cursor-ready:</b> set the OpenAI base URL to your deployment plus <code>/v1</code>, then select <code>fr-auto</code> or <code>fr-code</code>. Cursor's own Auto selector is separate. Chat and Responses use ordinary OpenAI-compatible request shapes.</span></div>}
        {section === "humanizer" && <div className="endpoint-note endpoint-note-green"><Feather size={15}/><span><b>Same key as chat:</b> the humanizer needs the <code>chat</code> scope. <code>fr-humanizer</code> tries the eligible models in order and fails over; name one from <code>GET /v1/models?type=humanizer</code> to pin it. The style guide is adapted from the MIT-licensed <a href="https://github.com/blader/humanizer" target="_blank" rel="noreferrer">blader/humanizer</a> skill.</span></div>}
        {section === "decisions" && <div className="endpoint-note endpoint-note-violet"><Waypoints size={15}/><span>Decision models are discovered separately from chat models. Jev and the OpenRouter models <code>perplexity/pplx-decider-v1.3:free</code> and <code>perplexity/pplx-decider-flash-v1.3:free</code> are served by the same route, and the OpenRouter ones take the <code>:free</code> slug only. <code>fr-decider</code> and the chat decider models answer on free chat models with a strict JSON schema, up to 40 questions a request. Decision requests do not stream; send <code>stream:false</code> or omit the field. The optional internal classifier is used only by <code>fr-auto</code> and never replaces the LLM answer.</span></div>}
        {section === "retrieval" && <div className="endpoint-note endpoint-note-green"><Layers3 size={15}/><span><b>Explicit model selection:</b> there is no retrieval alias or automatic routing. Each request names one rerank or parse model. Documents over the model's pair window are rejected unless <code>truncate</code> is set to <code>END</code>.</span></div>}
        {section === "images" && <div className="endpoint-note endpoint-note-violet"><ImageIcon size={15}/><span><b>Explicit model selection:</b> there is no image alias or automatic routing. Cloudflare Workers AI tokens and account IDs are configured on the Providers page. Each account has a daily Workers AI allowance, and a slot that runs out is skipped for an hour.</span></div>}
        {section === "ocr" && <div className="endpoint-note endpoint-note-blue"><FileText size={15}/><span><b>Explicit model selection:</b> there is no OCR alias or automatic routing. OCR runs on Chandra pipelines saved in Datalab, one per Providers slot. A PDF longer than 30 pages is rejected with HTTP 413; split it and send the parts.</span></div>}
        {section === "moderation" && <div className="endpoint-note endpoint-note-violet"><ShieldCheck size={15}/><span><b>Explicit model selection:</b> there is no moderation alias. Sightengine API users and secrets are configured on the Providers page, one pair per slot. Each 1,000 characters of text is one Sightengine operation, and the free plan allows 2,000 operations a month and 500 a day, for non-commercial use.</span></div>}
        {section === "moderation" && !MODERATION_MODELS.some((model) => model.status === "ready") && <div className="endpoint-note endpoint-note-amber"><ShieldCheck size={15}/><span><b>Not enabled yet:</b> <code>sightengine/text-rules</code> returns 404 model_not_found until its live probe passes. The examples below show the request it will accept.</span></div>}
        {section === "extract" && <div className="endpoint-note endpoint-note-green"><Globe size={15}/><span><b>No key needed:</b> Reader is called without a key because keys bill tokens. Reader allows 20 requests a minute across the gateway, so a busy moment returns 429 with Retry-After.</span></div>}
        {section === "translation" && <div className="endpoint-note endpoint-note-green"><Languages size={15}/><span><b>No key needed:</b> MyMemory is called without a key. Anonymous use allows 5,000 characters a day for the whole gateway (50,000 when the operator sets a contact email), so a used-up day returns 429 <code>provider_quota_exhausted</code> with Retry-After.</span></div>}
        {section === "translation" && !TRANSLATION_MODELS.some((model) => model.status === "ready") && <div className="endpoint-note endpoint-note-amber"><Languages size={15}/><span><b>Not enabled yet:</b> <code>mymemory/translate</code> returns 404 model_not_found until its live probe passes. The examples below show the request it will accept.</span></div>}
        {section === "search" && <div className="endpoint-note endpoint-note-violet"><Search size={15}/><span><b>Explicit model selection:</b> there is no search alias. Keys are configured on the Providers page, one per slot. Exa's free Starter plan gives each account $10 a month (about $0.007 a search). Tavily&apos;s free plan gives 1,000 credits a month (one per search). Firecrawl&apos;s free plan gives 1,000 credits a month (two per search, links and excerpts only).</span></div>}
        {section === "search" && !SEARCH_MODELS.some((model) => model.status === "ready") && <div className="endpoint-note endpoint-note-amber"><Search size={15}/><span><b>Not enabled yet:</b> a search model returns 404 model_not_found until a key for its provider is saved and healthy. The examples below show the request it will accept.</span></div>}
        {section === "audio" && <div className="endpoint-note endpoint-note-blue"><AudioLines size={15}/><span><b>Explicit model selection:</b> there is no audio alias or automatic routing. Fish Audio and ElevenLabs keys are configured on the Providers page. <code>fish/s3-pro-free</code> speech needs no account credit. ElevenLabs speech draws on the plan's monthly characters and transcription on its credits. WAV output is available from Fish only.</span></div>}
        {section === "embeddings" && <div className="endpoint-note endpoint-note-green"><Layers3 size={15}/><span><b>Explicit model selection:</b> {DOCUMENTED_EMBEDDING_POLICY.autoRouted ? "This endpoint supports automatic routing." : "there is no embedding alias or automatic model routing."} Request one concrete embedding model ID from <code>{DOCUMENTED_EMBEDDING_POLICY.discoveryPath}</code>. Chat aliases such as <code>fr-auto</code> are not embedding models.</span></div>}

        <div className="endpoint-list-heading"><div><span className="endpoints-eyebrow">ENDPOINT DIRECTORY</span><h3>{section === "llm" ? "Chat & Responses" : section === "humanizer" ? "Humanizer" : section === "decisions" ? "Decisions" : section === "retrieval" ? "Rerank & document parsing" : section === "audio" ? "Speech & transcription" : section === "images" ? "Image generation" : section === "ocr" ? "Document OCR" : section === "moderation" ? "Text moderation" : section === "extract" ? "Web extract" : section === "translation" ? "Translation" : section === "search" ? "Web search" : "Vector embeddings"}</h3></div><span className="endpoint-count">{ENDPOINT_DOCS[section].length} routes</span></div>
        <div className="endpoint-directory">{ENDPOINT_DOCS[section].map((endpoint) => <EndpointRow key={`${endpoint.method} ${endpoint.path}`} endpoint={endpoint} onCopy={copy} copied={copied}/>)}</div>

        <section className="endpoint-example panel">
          <div className="endpoint-example-head"><div><span className="endpoints-eyebrow">QUICKSTART</span><h3>{section === "llm" ? "Stream a chat completion" : section === "humanizer" ? "Rewrite text so it reads as human" : section === "decisions" ? "Create a decision" : section === "retrieval" ? "Rank passages for a query" : section === "audio" ? "Generate speech" : section === "images" ? "Generate an image" : section === "ocr" ? "Read a document" : section === "moderation" ? "Check a text" : section === "extract" ? "Read a page" : section === "translation" ? "Translate a text" : section === "search" ? "Search the web" : "Create a vector"}</h3></div><div className="endpoint-language-tabs" role="tablist" aria-label="Example language">{(["curl", "typescript", "python"] as const).map((lang) => <button key={lang} role="tab" aria-selected={language === lang} className={language === lang ? "active" : ""} onClick={() => setLanguage(lang)}>{lang === "typescript" ? "TypeScript" : lang === "python" ? "Python" : "cURL"}</button>)}</div></div>
          <div className="endpoint-code-wrap"><pre><code>{examples[section][language]}</code></pre><button className="endpoint-code-copy" onClick={() => void copy(examples[section][language], "Example copied")} aria-label="Copy example">{copied === "Example copied" ? <Check size={14}/> : <Clipboard size={14}/>}<span>{copied === "Example copied" ? "Copied" : "Copy"}</span></button></div>
        </section>

        {section === "audio" && <section className="endpoint-example panel">
          <div className="endpoint-example-head"><div><span className="endpoints-eyebrow">QUICKSTART</span><h3>Transcribe an audio file</h3></div><div className="endpoint-language-tabs" role="tablist" aria-label="Transcription example language">{(["curl", "typescript", "python"] as const).map((lang) => <button key={lang} role="tab" aria-selected={language === lang} className={language === lang ? "active" : ""} onClick={() => setLanguage(lang)}>{lang === "typescript" ? "TypeScript" : lang === "python" ? "Python" : "cURL"}</button>)}</div></div>
          <div className="endpoint-code-wrap"><pre><code>{examples.audioTranscription[language]}</code></pre><button className="endpoint-code-copy" onClick={() => void copy(examples.audioTranscription[language], "Transcription example copied")} aria-label="Copy transcription example">{copied === "Transcription example copied" ? <Check size={14} /> : <Clipboard size={14} />}<span>{copied === "Transcription example copied" ? "Copied" : "Copy"}</span></button></div>
        </section>}

        <section className="endpoint-contract-grid">
          {section === "llm" ? <>
            <ContractCard icon={<Activity size={15}/>} title="Streaming & retries" body="FreeRouter streams from providers even when the client asks for a JSON response. SSE failures stay failures; fallback is allowed only before semantic output reaches the client." />
            <ContractCard icon={<Code2 size={15}/>} title="Tools & structured output" body="Function calls are returned for your client to execute. FreeRouter never runs your functions. Tool and strict-schema support depends on the certified model binding." />
            <ContractCard icon={<Layers3 size={15}/>} title="Responses state" body="previous_response_id is key-scoped and available for 24 hours. Set store:false for stateless requests; hosted tools, audio, files, and background mode are not supported." />
          </> : section === "images" ? <>
            <ContractCard icon={<ImageIcon size={15}/>} title="Explicit model selection" body="Each request names one image model: cloudflare/flux-1-schnell, cloudflare/flux-2-klein-9b or cloudflare/flux-2-dev. There is no image alias or automatic routing." />
            <ContractCard icon={<Code2 size={15}/>} title="Parameters by model" body="FLUX.1 Schnell takes steps from 1 to 8 and renders 1024x1024. The FLUX.2 models take size as WIDTHxHEIGHT, with each side from 256 to 1920 in steps of 16. n must be 1, and response_format must be b64_json." />
            <ContractCard icon={<Activity size={15}/>} title="Output & key rotation" body="The image is returned as base64 JPEG in data[0].b64_json. Requests rotate across healthy Cloudflare slots. A token that Cloudflare refuses from the gateway's network is marked invalid, and x-freerouter-account-slot names the slot that served the request." />
          </> : section === "ocr" ? <>
            <ContractCard icon={<FileText size={15}/>} title="Documents and pages" body="Send one multipart file: a PDF of up to 30 pages, or one PNG or JPEG page, at most 4 MiB. Pages are numbered from 1 in the response, and the full Markdown joins them with a blank line between pages." />
            <ContractCard icon={<Layers3 size={15}/>} title="Partial results" body="A page Datalab drops or does not return is listed in failed_pages with a reason, and the readable pages are still returned with HTTP 200. Only a document with no readable page fails, with HTTP 502." />
            <ContractCard icon={<Activity size={15}/>} title="Key rotation & credit" body="Requests rotate across healthy Chandra slots. A slot whose Datalab account is out of credit is skipped for an hour; x-freerouter-account-slot names the slot that served the request. Each Datalab run is billed per page." />
          </> : section === "audio" ? <>
            <ContractCard icon={<AudioLines size={15}/>} title="Explicit audio models" body="Speech and transcription take one concrete model ID. fish/s3-pro-free synthesizes speech without account credit. ElevenLabs models (elevenlabs/eleven_v3, elevenlabs/eleven_flash_v2_5, elevenlabs/scribe_v2) use the plan characters of each key. A paid model returns 503 when no key with credit is available." />
            <ContractCard icon={<Mic size={15}/>} title="Streaming & uploads" body="Speech responses stream audio as it is generated, with Content-Type set by format (mp3, wav, opus, pcm). Input is at most 4,096 characters. Transcription takes one multipart file of at most 4 MiB and returns plain text without speaker markers." />
            <ContractCard icon={<Activity size={15}/>} title="Key rotation & failover" body="Requests rotate across healthy Fish key slots and skip keys with no credit for the chosen model. x-freerouter-account-slot names the slot that served the request; it never reveals a key. Once audio has started, a provider failure ends the stream rather than restarting it." />
          </> : section === "moderation" ? <>
            <ContractCard icon={<ShieldCheck size={15}/>} title="Rule categories" body="Each result reports a boolean per category (null if Sightengine did not check it) and matches with the matched text, its type, its intensity where Sightengine gives one, and inclusive character positions. flagged is set by harm categories only: personal data, links and medicine names are reported without flagging. The rule model returns no scores." />
            <ContractCard icon={<Code2 size={15}/>} title="Inputs & language" body="Send one string or up to 16 strings, each at most 10,000 characters. lang takes up to five of Sightengine's 18 supported ISO 639-1 codes and defaults to en. Unknown fields are rejected." />
            <ContractCard icon={<Activity size={15}/>} title="Key rotation & limits" body="Requests rotate across healthy Sightengine slots, paced at one call a second per account across all requests. A throttled slot is skipped for its Retry-After; a slot out of daily operations is skipped until midnight UTC." />
          </> : section === "extract" ? <>
            <ContractCard icon={<Globe size={15}/>} title="Public pages only" body="Send one absolute http or https URL without credentials, on a standard web port. Localhost, private, link-local and reserved addresses are refused before any call. Reader fetches the page, so this check is defence in depth." />
            <ContractCard icon={<FileText size={15}/>} title="Markdown output" body="The response carries the final URL after redirects, the page title and description, and the main content as Markdown, plus Reader's warning when the page came from a cached snapshot. A page that answers 400 or above returns 422 target_http_error. Content longer than one million characters is cut and marked truncated." />
            <ContractCard icon={<Activity size={15}/>} title="Shared free limit" body="Reader allows 20 requests a minute without a key, shared across the gateway. A 429 from Reader returns with Retry-After. FreeRouter does not cache pages." />
          </> : section === "translation" ? <>
            <ContractCard icon={<Languages size={15}/>} title="Named languages" body="source and target take two- or three-letter ISO 639 codes such as en or ja, or a region such as pt-BR, and must differ. Automatic detection is not supported. An unsupported language returns 400 invalid_language." />
            <ContractCard icon={<Code2 size={15}/>} title="Inputs & output" body="Send one string or up to eight strings, each at most 500 characters (counted as Unicode code points). Each result carries the translated text and MyMemory's match score from 0 to 1. usage.characters counts the characters sent." />
            <ContractCard icon={<Activity size={15}/>} title="Shared daily quota" body="All callers share the gateway's MyMemory quota. When MyMemory reports it used up, FreeRouter stops calling it and returns 429 provider_quota_exhausted with Retry-After until it resets." />
          </> : section === "search" ? <>
            <ContractCard icon={<Search size={15}/>} title="Query & filters" body="Send a query of up to 2,000 characters and up to 10 results. include_domains or exclude_domains (not both) take up to 20 bare domains; start_published_date and end_published_date take ISO 8601 dates." />
            <ContractCard icon={<FileText size={15}/>} title="Results" body="Each result carries its title, URL, published date and author where the provider knows them (Firecrawl returns neither). contents chooses highlights (the default), page text of up to 4,000 characters (Exa and Tavily only; firecrawl/search returns 400 unsupported_parameter), or none for links only. usage reports cost_usd for Exa (an estimate, not an invoice) or credits for Tavily and Firecrawl." />
            <ContractCard icon={<Activity size={15}/>} title="Key rotation & balance" body="Requests rotate across healthy slots of the model's provider. A slot whose free balance is used up is skipped until it renews; a rejected key is marked invalid. A query the provider refuses is returned at once without failover." />
          </> : section === "humanizer" ? <>
            <ContractCard icon={<Feather size={15}/>} title="Two modes" body="respond (the default) answers the request in plain human prose. rewrite treats your last message as text to edit: facts, names, numbers, quotes and code stay as they are, and text with no tells comes back unchanged." />
            <ContractCard icon={<Code2 size={15}/>} title="Chat contract" body="The body is an OpenAI chat completion plus an optional humanizer object (mode, voice_sample of up to 8,000 characters). stream, temperature and the output limit work as in chat. tools, tool_choice, response_format and n above 1 return 400." />
            <ContractCard icon={<Layers3 size={15}/>} title="Eligible models" body="Ready chat models with at least 32k context and 4k output, minus small (8B, 20B, 4B, 3B active) and code-only models. A model outside the list returns 400 model_not_eligible with the reason." />
          </> : section === "decisions" ? <>
            <ContractCard icon={<Waypoints size={15}/>} title="Two wire contracts" body="Use /v1/decisions for OpenAI's ordered question format, or /v1/systemone for TypeSafe's native state and named questions. The same FreeRouter key works for both." />
            <ContractCard icon={<Activity size={15}/>} title="Credits & streaming" body="Jev calls consume the existing TypeSafe account credits; OpenRouter deciders and chat deciders use free quota. Decisions never stream; stream:true is rejected." />
            <ContractCard icon={<Code2 size={15}/>} title="Typed answers" body="Choice values preserve string and boolean types. Score answers preserve fractional expected-level values and confidence separately." />
          </> : <>
            <ContractCard icon={<Layers3 size={15}/>} title="Available model IDs" body="The certified catalog below lists every model FreeRouter can serve. Discovery is filtered by configured healthy credentials and this key's model policy. Use GET /v1/models?type=embedding for models available to you now." />
            <ContractCard icon={<Code2 size={15}/>} title="Inputs & model options" body="Send a non-empty text string or batch of strings. dimensions and encoding_format are supported where the selected provider allows them. NVIDIA models can require input_type=query or passage. Provider-specific modality, truncation, and quantized-vector extensions are not exposed in FreeRouter v1." />
            <ContractCard icon={<Activity size={15}/>} title="Vectors & consistency" body="The response contains indexed embedding objects and reported usage where supplied. Record the model ID and vector size with your index, and use the same model for document and query vectors." />
          </>}
        </section>

        {section === "retrieval" && <section className="endpoint-embedding-inventory" aria-label="Retrieval models"><div className="endpoint-inventory-heading"><div><span className="endpoints-eyebrow">MODEL-SPECIFIC ROUTES</span><h3>Retrieval models</h3><p>Exact IDs only. Discover the subset your key may use with <code>GET /v1/models?type=rerank</code> or <code>type=document</code>.</p></div><span>{RERANK_MODELS.length + DOCUMENT_MODELS.length} models</span></div><div className="endpoint-embedding-grid">{[...RERANK_MODELS, ...DOCUMENT_MODELS].filter((model) => model.status === "ready").map((model) => <article className="endpoint-embedding-model" key={model.id}><div><b>{model.label}</b><span className={`endpoint-provider-tag provider-${model.provider}`}>{model.provider}</span></div><code>{model.id}</code><p>{"maxPairTokens" in model ? `Rerank · ${model.maxPairTokens}-token pair window` : `Document parse · up to ${model.maxOutputTokens} output tokens`}</p></article>)}</div></section>}
        {section === "images" && <section className="endpoint-embedding-inventory" aria-label="Image models"><div className="endpoint-inventory-heading"><div><span className="endpoints-eyebrow">MODEL-SPECIFIC ROUTES</span><h3>Image models</h3><p>Exact IDs only. Each model runs on the Cloudflare slots that hold a valid token and account ID.</p></div><span>{IMAGE_MODELS.filter((model) => model.status === "ready").length} models</span></div><div className="endpoint-embedding-grid">{IMAGE_MODELS.filter((model) => model.status === "ready").map((model) => <article className="endpoint-embedding-model" key={model.id}><div><b>{model.label}</b><span className="endpoint-provider-tag provider-cloudflare">cloudflare</span></div><code>{model.id}</code><p>{model.input === "json" ? "steps from 1 to 8 · renders 1024x1024" : "size up to 1920 pixels a side · multipart"}</p></article>)}</div></section>}
        {section === "ocr" && <section className="endpoint-embedding-inventory" aria-label="OCR models"><div className="endpoint-inventory-heading"><div><span className="endpoints-eyebrow">MODEL-SPECIFIC ROUTES</span><h3>OCR models</h3><p>Exact IDs only. Each model reads through the Chandra slots whose Datalab pipeline is saved and whose version is published.</p></div><span>{OCR_MODELS.filter((model) => model.status === "ready").length} models</span></div><div className="endpoint-embedding-grid">{OCR_MODELS.filter((model) => model.status === "ready").map((model) => <article className="endpoint-embedding-model" key={model.id}><div><b>{model.label}</b><span className={`endpoint-provider-tag provider-${model.provider}`}>{model.provider}</span></div><code>{model.id}</code><p>{`Up to ${model.maxPages} pages per request · account credit`}</p></article>)}</div></section>}
        {section === "audio" && <section className="endpoint-embedding-inventory" aria-label="Audio models"><div className="endpoint-inventory-heading"><div><span className="endpoints-eyebrow">MODEL-SPECIFIC ROUTES</span><h3>Audio models</h3><p>Exact IDs only. Speech and transcription are enabled when a Fish Audio key with the matching credit is configured.</p></div><span>{SPEECH_MODELS.length + TRANSCRIPTION_MODELS.length} models</span></div><div className="endpoint-embedding-grid">{[...SPEECH_MODELS, ...TRANSCRIPTION_MODELS].filter((model) => model.status === "ready").map((model) => <article className="endpoint-embedding-model" key={model.id}><div><b>{model.label}</b><span className={`endpoint-provider-tag provider-${model.provider}`}>{model.provider}</span></div><code>{model.id}</code><p>{model.kind === "speech" ? `Speech · ${model.tier === "free" ? "free tier, no account credit" : model.provider === "elevenlabs" ? "plan characters" : "account credit"}` : model.provider === "elevenlabs" ? "Transcription · plan credits" : "Transcription · account credit"}</p></article>)}</div><p className="endpoint-inventory-footnote">Audio models are not listed by GET /v1/models; use the IDs above.</p></section>}
        {section === "embeddings" && <section className="endpoint-embedding-inventory" aria-label="Certified embedding models"><div className="endpoint-inventory-heading"><div><span className="endpoints-eyebrow">MODEL-SPECIFIC ROUTES</span><h3>Certified embedding models</h3><p>Exact IDs only. Current endpoint availability depends on healthy provider credentials.</p></div><span>{EMBEDDING_MODELS.filter((model) => model.status === "ready").length} models</span></div><div className="endpoint-embedding-grid">{EMBEDDING_MODELS.filter((model) => model.status === "ready").map((model) => <article className="endpoint-embedding-model" key={model.id}><div><b>{model.label}</b><span className={`endpoint-provider-tag provider-${model.provider}`}>{model.provider}</span></div><code>{model.id}</code><p>{model.dimensions.minimum === model.dimensions.maximum ? `${model.dimensions.default} dimensions` : `${model.dimensions.minimum}–${model.dimensions.maximum} dimensions`}{model.inputType === "required" ? " · query or passage required" : model.inputType === "optional" ? " · query/passage optional" : " · text input"}</p></article>)}</div><p className="endpoint-inventory-footnote">Nemotron VL entries currently accept text only through FreeRouter. Choose the same model and retrieval mode for indexed passages and search queries.</p></section>}

        {section === "moderation" && <section className="endpoint-embedding-inventory" aria-label="Moderation models"><div className="endpoint-inventory-heading"><div><span className="endpoints-eyebrow">MODEL-SPECIFIC ROUTES</span><h3>Moderation models</h3><p>Exact IDs only. The model is listed while a Sightengine slot with an API user is healthy.</p></div><span>{MODERATION_MODELS.filter((model) => model.status === "ready").length} models</span></div>{!MODERATION_MODELS.some((model) => model.status === "ready") && <p className="muted">No moderation model is enabled yet. <code>sightengine/text-rules</code> is listed here once its live probe passes.</p>}<div className="endpoint-embedding-grid">{MODERATION_MODELS.filter((model) => model.status === "ready").map((model) => <article className="endpoint-embedding-model" key={model.id}><div><b>{model.label}</b><span className="endpoint-provider-tag provider-sightengine">sightengine</span></div><code>{model.id}</code><p>Twelve rule categories · one operation per 1,000 characters</p></article>)}</div></section>}
        {section === "extract" && <section className="endpoint-embedding-inventory" aria-label="Extract models"><div className="endpoint-inventory-heading"><div><span className="endpoints-eyebrow">MODEL-SPECIFIC ROUTES</span><h3>Extract models</h3><p>Exact IDs only. Reader needs no key, so no Providers slot is required.</p></div><span>{EXTRACT_MODELS.filter((model) => model.status === "ready").length} models</span></div><div className="endpoint-embedding-grid">{EXTRACT_MODELS.filter((model) => model.status === "ready").map((model) => <article className="endpoint-embedding-model" key={model.id}><div><b>{model.label}</b><span className="endpoint-provider-tag provider-jina">jina</span></div><code>{model.id}</code><p>Public http and https pages · content up to 1,000,000 characters</p></article>)}</div></section>}
        {section === "translation" && <section className="endpoint-embedding-inventory" aria-label="Translation models"><div className="endpoint-inventory-heading"><div><span className="endpoints-eyebrow">MODEL-SPECIFIC ROUTES</span><h3>Translation models</h3><p>Exact IDs only. MyMemory needs no key, so no Providers slot is required.</p></div><span>{TRANSLATION_MODELS.filter((model) => model.status === "ready").length} models</span></div><div className="endpoint-embedding-grid">{TRANSLATION_MODELS.filter((model) => model.status === "ready").map((model) => <article className="endpoint-embedding-model" key={model.id}><div><b>{model.label}</b><span className="endpoint-provider-tag provider-mymemory">mymemory</span></div><code>{model.id}</code><p>Up to 8 texts of 500 characters · keyless daily quota</p></article>)}</div></section>}
        {section === "search" && <section className="endpoint-embedding-inventory" aria-label="Search models"><div className="endpoint-inventory-heading"><div><span className="endpoints-eyebrow">MODEL-SPECIFIC ROUTES</span><h3>Search models</h3><p>Exact IDs only. A model is listed while a slot of its provider can serve.</p></div><span>{SEARCH_MODELS.filter((model) => model.status === "ready").length} models</span></div><div className="endpoint-embedding-grid">{SEARCH_MODELS.filter((model) => model.status === "ready").map((model) => <article className="endpoint-embedding-model" key={model.id}><div><b>{model.label}</b><span className={`endpoint-provider-tag provider-${model.provider}`}>{model.provider}</span></div><code>{model.id}</code><p>{model.provider === "firecrawl" ? "Up to 10 results · highlights or links only" : "Up to 10 results · highlights or page text"}</p></article>)}</div></section>}
        <section className="endpoint-errors panel"><div><span className="endpoints-eyebrow">COMMON BEHAVIOR</span><h3>Authentication, limits & errors</h3></div><div className="endpoint-error-content"><div><b>Bearer authentication</b><p>All public API routes require <code>Authorization: Bearer sk-fr-…</code>. Dashboard login cookies do not authorize API calls. Responses are <code>Cache-Control: no-store</code>.</p></div><div><b>Request limits</b><p>JSON request bodies are limited to 4 MiB. Output allowance defaults to 8,192 tokens and is bounded by the selected model profile. Quota limits return HTTP 429 with <code>Retry-After</code>.</p></div><div><b>Stable error envelope</b><p>Errors include an OpenAI-style <code>error</code> object with a stable code and request ID. Expect 400 invalid input, 401 invalid key, 403 scope/model denial, 404 unknown model/resource, 429 quota, 502 invalid upstream output, or 503 unavailable service.</p></div></div></section>
        <footer className="endpoint-footer"><span>FreeRouter API · v1</span><span>Use <code>GET /v1/models</code> to discover the models allowed for your key.</span><a href="https://github.com/Lelekhoa1812/free-router/blob/main/docs/API_CONTRACTS.md" target="_blank" rel="noreferrer">Full API contract <ExternalLink size={12}/></a>{section === "embeddings" && <a href="https://github.com/Lelekhoa1812/free-router/blob/main/docs/EMBEDDINGS.md" target="_blank" rel="noreferrer">Provider probe report <ExternalLink size={12}/></a>}</footer>
      </main>
    </div>
  </div>;
}

function EndpointRow({ endpoint, onCopy, copied }: { endpoint: EndpointDoc; onCopy: (text: string, label: string) => Promise<void>; copied: string }) {
  return <article className="endpoint-row"><span className={`endpoint-method method-${endpoint.method.toLowerCase()}`}>{endpoint.method}</span><div className="endpoint-row-main"><div className="endpoint-route-title"><code>{endpoint.path}</code><button aria-label={`Copy ${endpoint.path}`} onClick={() => void onCopy(endpoint.path, `${endpoint.path} copied`)}>{copied === `${endpoint.path} copied` ? <Check size={12}/> : <Clipboard size={12}/>}</button></div><b>{endpoint.title}</b><p>{endpoint.description}</p></div><span className="endpoint-auth-label">{endpoint.auth === "client" ? `${endpoint.scope ?? "API"} scope` : "Admin"}</span></article>;
}

function ContractCard({ icon, title, body }: { icon: React.ReactNode; title: string; body: string }) {
  return <article className="endpoint-contract-card"><span>{icon}</span><div><b>{title}</b><p>{body}</p></div></article>;
}