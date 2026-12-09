export type EndpointDoc = {
  method: "GET" | "POST" | "DELETE";
  path: string;
  title: string;
  description: string;
  auth: "client" | "admin";
  scope?: "chat" | "responses" | "decisions" | "embeddings" | "rerank" | "documents" | "audio" | "images" | "translation" | "search" | "extract" | "video" | "moderation" | "chat/responses";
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
  decisions: [
    { method: "GET", path: "/v1/models?type=decision", title: "Discover decision models", description: "Lists Jev decision models available to the configured TypeSafe account, and the OpenRouter decision models this key may use.", auth: "client", scope: "decisions" },
    { method: "GET", path: "/v1/systemone/models", title: "Native Jev models", description: "Returns TypeSafe’s native model discovery response.", auth: "client", scope: "decisions" },
    { method: "POST", path: "/v1/decisions", title: "OpenAI Decisions adapter", description: "Maps OpenAI decision questions and evidence to Jev System One, or to OpenRouter's Decisions API for perplexity/pplx-decider-v1.3:free and perplexity/pplx-decider-flash-v1.3:free. Typed answers and fractional scores are preserved.", auth: "client", scope: "decisions" },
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
  translation: [
    { method: "POST", path: "/v1/translations", title: "Translate text", description: "Translates text between languages using open-source LibreTranslate API.", auth: "client", scope: "translation" },
  ] satisfies EndpointDoc[],
  search: [
    { method: "POST", path: "/v1/search", title: "Google Search", description: "Performs web search queries with Serper API and returns organic search results.", auth: "client", scope: "search" },
  ] satisfies EndpointDoc[],
  extract: [
    { method: "POST", path: "/v1/extract", title: "Extract webpage content", description: "Extracts clean LLM-ready text/markdown from any webpage URL using Jina Reader.", auth: "client", scope: "extract" },
  ] satisfies EndpointDoc[],
  video: [
    { method: "POST", path: "/v1/video/generations", title: "Text to video", description: "Generates videos from text prompts using Kling AI model.", auth: "client", scope: "video" },
  ] satisfies EndpointDoc[],
  moderation: [
    { method: "POST", path: "/v1/moderations", title: "Content moderation", description: "Checks text for profanity, personal data, and safety violations using Sightengine.", auth: "client", scope: "moderation" },
  ] satisfies EndpointDoc[],
} as const;

export const DOCUMENTED_EMBEDDING_POLICY = {
  autoRouted: false,
  modelRequired: true,
  discoveryPath: "/v1/models?type=embedding",
  endpointPath: "/v1/embeddings",
} as const;
