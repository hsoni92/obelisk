/** What a model or route does. Mirrors the server's capability list. */
export const CAPABILITIES = [
  { id: "chat", label: "Chat", endpoint: "/chat/completions" },
  { id: "embeddings", label: "Embeddings", endpoint: "/embeddings" },
  { id: "images", label: "Images", endpoint: "/images/generations" },
  { id: "speech", label: "Speech", endpoint: "/audio/speech" },
  { id: "transcription", label: "Transcription", endpoint: "/audio/transcriptions" },
  { id: "video", label: "Video", endpoint: "/videos" },
  { id: "rerank", label: "Rerank", endpoint: "/rerank" },
  { id: "decisions", label: "Decisions", endpoint: "/decisions" },
] as const;

export function capabilityLabel(id?: string): string {
  return CAPABILITIES.find((c) => c.id === (id || "chat"))?.label ?? id ?? "Chat";
}
