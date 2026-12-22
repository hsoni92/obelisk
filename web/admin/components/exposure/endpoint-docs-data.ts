/** Reference for the model gateway's public API, shown in the Docs modal. See docs/designs/model_gateway.md. */

export type DocField = {
  name: string;
  type: string;
  required?: boolean;
  note: string;
};

export type EndpointDoc = {
  id: string;
  group: "Text" | "Media" | "Jobs" | "Discovery";
  title: string;
  method: "GET" | "POST";
  path: string;
  /** Capability that providers must offer; absent for endpoints that always work. */
  capability?: string;
  summary: string;
  fields: DocField[];
  /** JSON request body, or multipart form fields for uploads. */
  body?: Record<string, unknown>;
  form?: string[];
  /** JSON response; a string describes a non-JSON one. */
  response: Record<string, unknown> | string;
  notes?: string[];
};

const model: DocField = {
  name: "model",
  type: "string",
  required: true,
  note: "A route name, or a provider's model id.",
};

export const ENDPOINT_DOCS: EndpointDoc[] = [
  {
    id: "chat",
    group: "Text",
    title: "Chat completions",
    method: "POST",
    path: "/chat/completions",
    capability: "chat",
    summary: "Conversations, tool calls and structured output, in the OpenAI shape.",
    fields: [
      model,
      { name: "messages", type: "object[]", required: true, note: "{ role, content } turns." },
      { name: "stream", type: "boolean", note: "Server-sent events when true." },
      { name: "max_tokens", type: "integer", note: "Cap on the reply length." },
      { name: "temperature", type: "number", note: "Sampling randomness." },
      { name: "tools", type: "object[]", note: "Functions the model may call." },
      { name: "response_format", type: "object", note: "Ask for JSON or a JSON schema." },
    ],
    body: {
      model: "smart-chat",
      messages: [{ role: "user", content: "Say hello in French." }],
      max_tokens: 100,
    },
    response: {
      id: "gen-123",
      object: "chat.completion",
      model: "openai/gpt-4o-mini",
      choices: [
        { index: 0, message: { role: "assistant", content: "Bonjour !" }, finish_reason: "stop" },
      ],
      usage: { prompt_tokens: 13, completion_tokens: 4, total_tokens: 17 },
    },
    notes: [
      "/completions, /responses and /messages are also accepted, on providers that support them.",
    ],
  },
  {
    id: "decisions",
    group: "Text",
    title: "Decisions",
    method: "POST",
    path: "/decisions",
    capability: "decisions",
    summary: "Typed answers with probabilities about a piece of state, instead of free text.",
    fields: [
      model,
      { name: "state", type: "string | object | array", note: "What the questions are about. Accepted shapes depend on the model." },
      { name: "questions", type: "object", required: true, note: "Your names mapped to { type, instructions, criteria? }. Types include noul (yes/no probability), choice, score and multi_choice." },
    ],
    body: {
      model: "triage",
      state: "My card was charged twice.",
      questions: {
        billing: { type: "noul", instructions: "Is this about billing?" },
        team: {
          type: "choice",
          instructions: "Which team should handle this?",
          criteria: { billing: "Charges and refunds", technical: "Bugs and outages" },
        },
      },
    },
    response: {
      id: "gen-dec-123",
      model: "typesafe/jev-1.14",
      answers: {
        billing: { type: "noul", noul: 0.98 },
        team: { type: "choice", choice: "billing", probabilities: { billing: 0.97, technical: 0.03 } },
      },
      usage: { input_tokens: 128, output_tokens: 0, cost: 0.0000384 },
    },
    notes: ["Which question types work depends on the model."],
  },
  {
    id: "embeddings",
    group: "Text",
    title: "Embeddings",
    method: "POST",
    path: "/embeddings",
    capability: "embeddings",
    summary: "Turns text into vectors for search and similarity.",
    fields: [
      model,
      { name: "input", type: "string | string[]", required: true, note: "Text to embed." },
      { name: "dimensions", type: "integer", note: "Shorter vectors, on models that allow it." },
      { name: "encoding_format", type: "\"float\" | \"base64\"", note: "How vectors are returned." },
    ],
    body: { model: "search-embed", input: ["first text", "second text"] },
    response: {
      object: "list",
      data: [
        { object: "embedding", index: 0, embedding: [0.0023, -0.0091, 0.0154] },
        { object: "embedding", index: 1, embedding: [-0.0042, 0.0118, 0.0007] },
      ],
      model: "openai/text-embedding-3-small",
      usage: { prompt_tokens: 4, total_tokens: 4 },
    },
    notes: ["An embeddings route uses one model on every target, so vectors stay comparable."],
  },
  {
    id: "rerank",
    group: "Text",
    title: "Rerank",
    method: "POST",
    path: "/rerank",
    capability: "rerank",
    summary: "Orders documents by how relevant they are to a query.",
    fields: [
      model,
      { name: "query", type: "string", required: true, note: "What you are looking for." },
      { name: "documents", type: "string[]", required: true, note: "Candidates to order." },
      { name: "top_n", type: "integer", note: "Return only the best n." },
    ],
    body: { model: "sort", query: "fruit", documents: ["car", "apple"], top_n: 1 },
    response: {
      id: "gen-rerank-123",
      model: "cohere/rerank-v3.5",
      results: [{ index: 1, relevance_score: 0.94, document: { text: "apple" } }],
      usage: { total_tokens: 6 },
    },
  },
  {
    id: "images",
    group: "Media",
    title: "Image generation",
    method: "POST",
    path: "/images/generations",
    capability: "images",
    summary: "Creates images from a prompt.",
    fields: [
      model,
      { name: "prompt", type: "string", required: true, note: "What to draw." },
      { name: "n", type: "integer", note: "Number of images." },
      { name: "size", type: "string", note: "Such as 1024x1024." },
      { name: "quality", type: "string", note: "auto, low, medium or high." },
      { name: "response_format", type: "\"b64_json\" | \"url\"", note: "Support varies by model." },
    ],
    body: { model: "thumbnails", prompt: "A lighthouse at dusk", n: 1, size: "1024x1024" },
    response: {
      created: 1797940000,
      data: [{ b64_json: "iVBORw0KGgoAAAANSUhEUg…", media_type: "image/png" }],
      usage: { prompt_tokens: 8, completion_tokens: 0, total_tokens: 8, cost: 0.02 },
    },
    notes: ["Not repeated after a timeout or server error, which could bill twice."],
  },
  {
    id: "speech",
    group: "Media",
    title: "Text to speech",
    method: "POST",
    path: "/audio/speech",
    capability: "speech",
    summary: "Reads text aloud and returns the audio.",
    fields: [
      model,
      { name: "input", type: "string", required: true, note: "Text to speak." },
      { name: "voice", type: "string", note: "Voice names differ per model. A route can override it per target." },
      { name: "response_format", type: "\"mp3\" | \"wav\" | \"pcm\"", note: "Audio format." },
      { name: "speed", type: "number", note: "Playback speed." },
    ],
    body: { model: "say", input: "Hello from Obelisk.", voice: "alloy", response_format: "mp3" },
    response: "Audio bytes (Content-Type: audio/mpeg for mp3). Save them with curl --output speech.mp3.",
  },
  {
    id: "transcription",
    group: "Media",
    title: "Transcription",
    method: "POST",
    path: "/audio/transcriptions",
    capability: "transcription",
    summary: "Turns recorded speech into text. Send a file upload, or base64 JSON.",
    fields: [
      model,
      { name: "file", type: "file", required: true, note: "Multipart upload. The JSON form uses input_audio: { data, format }." },
      { name: "language", type: "string", note: "ISO code, such as en." },
      { name: "response_format", type: "\"json\" | \"verbose_json\"", note: "verbose_json adds timestamps." },
    ],
    form: ["model=hear", "file=@meeting.mp3"],
    response: { text: "Hello from Obelisk.", usage: { seconds: 2.1, cost: 0.0004 } },
    notes: ["Uploads and other request bodies are limited to 100 MB."],
  },
  {
    id: "videos",
    group: "Jobs",
    title: "Create a video",
    method: "POST",
    path: "/videos",
    capability: "video",
    summary: "Starts a video job and returns its id immediately.",
    fields: [
      model,
      { name: "prompt", type: "string", note: "What should happen in the video." },
      { name: "duration", type: "integer", note: "Seconds." },
      { name: "resolution", type: "string", note: "Such as 720p." },
      { name: "aspect_ratio", type: "string", note: "Such as 16:9." },
    ],
    body: { model: "clip", prompt: "Waves at sunrise", duration: 5, resolution: "720p" },
    response: { id: "obk-job_…", status: "pending", polling_url: "/ai/v1/videos/obk-job_…" },
    notes: ["The id is readable only with the access key that created it."],
  },
  {
    id: "video-status",
    group: "Jobs",
    title: "Video status and file",
    method: "GET",
    path: "/videos/{id}",
    capability: "video",
    summary: "Poll until completed, then download from /videos/{id}/content.",
    fields: [{ name: "id", type: "path", required: true, note: "The id returned when the job was created." }],
    response: {
      id: "obk-job_…",
      status: "completed",
      unsigned_urls: ["/ai/v1/videos/obk-job_…/content?index=0"],
      usage: { cost: 0.25 },
    },
    notes: ["status is pending, in_progress, completed, failed, cancelled or expired."],
  },
  {
    id: "batches",
    group: "Jobs",
    title: "Batches",
    method: "POST",
    path: "/batches",
    summary: "Many requests processed later, sent inline.",
    fields: [
      model,
      { name: "endpoint", type: "string", required: true, note: "Such as /v1/chat/completions." },
      { name: "requests", type: "object[]", required: true, note: "{ custom_id, body } items." },
    ],
    body: {
      model: "openai/gpt-4o-mini",
      endpoint: "/v1/chat/completions",
      requests: [{ custom_id: "1", body: { messages: [{ role: "user", content: "Hi" }] } }],
    },
    response: { id: "obk-job_…", object: "batch", status: "validating" },
    notes: [
      "Then: GET /batches/{id}, GET /batches/{id}/results, POST /batches/{id}/cancel.",
      "Needs a provider that takes inline requests. OpenAI's file-based batches aren't translated.",
    ],
  },
  {
    id: "models",
    group: "Discovery",
    title: "List models",
    method: "GET",
    path: "/models",
    summary: "Your routes and every provider's models that this key may use.",
    fields: [{ name: "capability", type: "query", note: "Filter, for example ?capability=decisions." }],
    response: {
      object: "list",
      data: [
        { id: "triage", object: "model", owned_by: "obelisk", capability: "decisions" },
        { id: "openai/gpt-4o-mini", object: "model", capability: "chat" },
      ],
    },
  },
];
