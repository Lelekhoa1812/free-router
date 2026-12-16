export type EndpointDoc = {
  method: "GET" | "POST" | "DELETE";
  path: string;
  title: string;
  description: string;
  auth: "client" | "admin";
  scope?: "chat" | "responses" | "decisions" | "embeddings" | "rerank" | "documents" | "audio" | "images" | "extract" | "moderation" | "translation" | "search" | "chat/responses";
};

export const ENDPOINT_DOCS = {
  llm: [
    { method: "GET", path: "/v1/models", title: "List allowed models", description: "Lists chat models and, when this key has the embeddings scope, explicit vector models too.", auth: "client", scope: "chat/responses" },
    { method: "GET", path: "/v1/models/{model}", title: "Retrieve a model", description: "Returns one model record using its family scope. URL-encode provider-qualified IDs that contain slashes.", auth: "client", scope: "chat/responses" },
    { method: "POST", path: "/v1/chat/completions", title: "Chat Completions", description: "OpenAI-compatible chat. FreeRouter requests upstream streaming and can forward SSE or assemble a JSON response.", auth: "client", scope: "chat" },
    { method: "POST", path: "/v1/responses", title: "Responses", description: "OpenAI Responses input and output items, streaming events, and optional 24-hour previous_response_id state.", auth: "client", scope: "responses" },
    { method: "GET", path: "/v1/responses/{id}", title: "Retrieve response", description: "Retrieves a stored response owned by this API key.", auth: "client", scope: "responses" },
    { method: "GET", path: "/v1/responses/{id}/input_items", title: "List input items", description: "Lists stored input items with cursor pagination.", auth: "client", scope: "responses" },
    { method: "DELETE", path: "/v1/responses/{id}", title: "Delete response", description: "Deletes this key’s stored response resource.", auth: "client", scope: "responses" },
  ] satisfies EndpointDoc[],
  humanizer: [
    { method: "POST", path: "/v1/humanizer", title: "Humanizer", description: "An OpenAI chat completion written to a human-writing style guide. Set humanizer.mode to respond (answer the request) or rewrite (edit the text you send), and optionally humanizer.voice_sample to match your own voice. Streams like chat; tools and response_format are refused.", auth: "client", scope: "chat" },
    { method: "GET", path: "/v1/models?type=humanizer", title: "Discover humanizer models", description: "Lists fr-humanizer and the models it may use, in the order it tries them. Small, code-only and short-context models are left out.", auth: "client", scope: "chat" },
  ] satisfies EndpointDoc[],
  decisions: [
    { method: "GET", path: "/v1/models?type=decision", title: "Discover decision models", description: "Lists Jev decision models available to the configured TypeSafe account, the OpenRouter decision models, fr-decider, and the chat models that can answer decisions.", auth: "client", scope: "decisions" },
    { method: "GET", path: "/v1/systemone/models", title: "Native Jev models", description: "Returns TypeSafe’s native model discovery response.", auth: "client", scope: "decisions" },
    { method: "POST", path: "/v1/decisions", title: "OpenAI Decisions adapter", description: "Maps OpenAI decision questions and evidence to Jev System One, to OpenRouter's Decisions API for perplexity/pplx-decider-v1.3:free and perplexity/pplx-decider-flash-v1.3:free, or to a free chat model with a strict answer schema for fr-decider and the chat decider models (at most 40 questions). Typed answers and fractional scores are preserved.", auth: "client", scope: "decisions" },
    { method: "POST", path: "/v1/systemone", title: "Native System One", description: "Passes the native TypeSafe state and named questions contract through FreeRouter.", auth: "client", scope: "decisions" },
  ] satisfies EndpointDoc[],
  embeddings: [
    { method: "GET", path: "/v1/models?type=embedding", title: "Discover embedding models", description: "Lists credential-available, certified embedding model IDs permitted for this key.", auth: "client", scope: "embeddings" },
    { method: "POST", path: "/v1/embeddings", title: "Create embeddings", description: "OpenAI-compatible vector embeddings for a specifically named, certified embedding model.", auth: "client", scope: "embeddings" },
  ] satisfies EndpointDoc[],
  retrieval: [
    { method: "GET", path: "/v1/models?type=rerank", title: "Discover rerank models", description: "Lists rerank model IDs that have a healthy NVIDIA credential and that this key may use.", auth: "client", scope: "rerank" },
    { method: "POST", path: "/v1/rerank", title: "Rerank documents", description: "Scores passages against a query with one named reranking model and returns them ordered by relevance.", auth: "client", scope: "rerank" },
    { method: "GET", path: "/v1/models?type=document", title: "Discover document models", description: "Lists document parsing model IDs that have a healthy NVIDIA credential and that this key may use.", auth: "client", scope: "documents" },
    { method: "POST", path: "/v1/documents/parse", title: "Parse a document page", description: "Extracts Markdown with layout tokens from one PNG or JPEG page uploaded as multipart form data.", auth: "client", scope: "documents" },
  ] satisfies EndpointDoc[],
  ocr: [
    { method: "POST", path: "/v1/documents/ocr", title: "Read a document", description: "Reads one PDF of up to 30 pages, or one PNG or JPEG page, with a named OCR model and returns Markdown for each page. Pages that could not be read are listed with a reason.", auth: "client", scope: "documents" },
  ] satisfies EndpointDoc[],
  images: [
    { method: "GET", path: "/v1/models?type=image", title: "Discover image models", description: "Lists the Cloudflare Workers AI image models this key may use: FLUX.1 Schnell, FLUX.2 Klein 9B and FLUX.2 Dev.", auth: "client", scope: "images" },
    { method: "POST", path: "/v1/images/generations", title: "Generate an image", description: "Renders one image on one named Workers AI model and returns it as base64 JPEG in data[0].b64_json. Send steps for FLUX.1 Schnell, or size for the FLUX.2 models.", auth: "client", scope: "images" },
  ] satisfies EndpointDoc[],
  audio: [
    { method: "POST", path: "/v1/audio/speech", title: "Text to speech", description: "Streams Fish Audio speech for one named speech model as MP3, WAV, Opus, or PCM. Audio starts playing as it is generated.", auth: "client", scope: "audio" },
    { method: "POST", path: "/v1/audio/transcriptions", title: "Speech to text", description: "Transcribes one uploaded audio file (up to 4 MiB) with a named transcription model and returns plain text.", auth: "client", scope: "audio" },
  ] satisfies EndpointDoc[],
  moderation: [
    { method: "GET", path: "/v1/models?type=moderation", title: "Discover moderation models", description: "Lists the Sightengine text moderation model this key may use. It appears only while a Sightengine slot with an API user is healthy.", auth: "client", scope: "moderation" },
    { method: "POST", path: "/v1/moderations", title: "Check text", description: "Checks one text or up to 16 texts against twelve rule categories with Sightengine. Each result reports a boolean per category, the matched words with their character positions, and flagged, which only harm categories set.", auth: "client", scope: "moderation" },
  ] satisfies EndpointDoc[],
  extract: [
    { method: "GET", path: "/v1/models?type=extract", title: "Discover extract models", description: "Lists the keyless Jina Reader model. It needs no Providers slot, so it is listed for any key with the extract scope.", auth: "client", scope: "extract" },
    { method: "POST", path: "/v1/extract", title: "Read a public page", description: "Fetches one public http or https URL through Jina Reader and returns its main content as Markdown with the page title. Private and local addresses are refused.", auth: "client", scope: "extract" },
  ] satisfies EndpointDoc[],
  translation: [
    { method: "GET", path: "/v1/models?type=translation", title: "Discover translation models", description: "Lists the keyless MyMemory translation model. It needs no Providers slot, so it is listed for any key with the translation scope.", auth: "client", scope: "translation" },
    { method: "POST", path: "/v1/translations", title: "Translate text", description: "Translates one text or up to eight texts of at most 500 characters each from a source to a target language with MyMemory. The free quota is shared across the gateway and resets daily.", auth: "client", scope: "translation" },
  ] satisfies EndpointDoc[],
  research: [
    { method: "POST", path: "/v1/research", title: "Deep research", description: "Plans sub-questions, searches Exa, Tavily or Firecrawl, reads the top pages through the free Reader, takes quote-checked notes, checks coverage, and returns a cited report with sources, coverage, stop decisions and usage. depth (quick, standard or deep), max_sources (1–60) and stream (SSE progress with a final result event) control the run. Needs the search and chat scopes; a decision model (Jev) may veto an early stop when configured and allowed for the key.", auth: "client", scope: "search" },
  ] satisfies EndpointDoc[],
  search: [
    { method: "GET", path: "/v1/models?type=search", title: "Discover search models", description: "Lists the search models this key may use (Exa, Tavily, Firecrawl). Each appears only while a slot of its provider can serve.", auth: "client", scope: "search" },
    { method: "POST", path: "/v1/search", title: "Search the web", description: "Runs one web search with the model you name (exa/search, tavily/search or firecrawl/search) and returns up to ten results with titles, URLs, dates where the provider has them and, on request, highlights or page text. read_results (0–5) also reads the top pages in full through the free Reader, for any provider; that needs the extract scope too.", auth: "client", scope: "search" },
  ] satisfies EndpointDoc[],
} as const;

export const DOCUMENTED_EMBEDDING_POLICY = {
  autoRouted: false,
  modelRequired: true,
  discoveryPath: "/v1/models?type=embedding",
  endpointPath: "/v1/embeddings",
} as const;
