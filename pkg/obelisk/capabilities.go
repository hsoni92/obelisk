package obelisk

import "strings"

// Capabilities of the model gateway. A route serves exactly one.
const (
	CapabilityChat          = "chat"
	CapabilityEmbeddings    = "embeddings"
	CapabilityImages        = "images"
	CapabilitySpeech        = "speech"
	CapabilityTranscription = "transcription"
	CapabilityVideo         = "video"
	CapabilityRerank        = "rerank"
	CapabilityDecisions     = "decisions"
)

// Capabilities lists every capability in display order.
var Capabilities = []string{
	CapabilityChat, CapabilityEmbeddings, CapabilityImages, CapabilitySpeech,
	CapabilityTranscription, CapabilityVideo, CapabilityRerank, CapabilityDecisions,
}

// IsCapability reports whether c is a known capability.
func IsCapability(c string) bool {
	for _, known := range Capabilities {
		if c == known {
			return true
		}
	}
	return false
}

// ModelBaseName is a model id without vendor prefix or ":variant", for comparing the same model
// across providers.
func ModelBaseName(model string) string {
	model, _, _ = strings.Cut(model[strings.LastIndex(model, "/")+1:], ":")
	return strings.ToLower(model)
}

// InferCapability guesses what a model does from what a provider says about it. outputs is the
// declared output modalities. "" means unknown, which is allowed anywhere.
func InferCapability(id string, outputs []string) string {
	has := func(want string) bool {
		for _, o := range outputs {
			if o == want {
				return true
			}
		}
		return false
	}
	switch {
	case has("decisions"):
		return CapabilityDecisions
	case has("embeddings"):
		return CapabilityEmbeddings
	case has("rerank"):
		return CapabilityRerank
	case has("transcription"):
		return CapabilityTranscription
	case has("speech"):
		return CapabilitySpeech
	case has("text"):
		return CapabilityChat
	case has("video"):
		return CapabilityVideo
	case has("image"):
		return CapabilityImages
	}
	name := ModelBaseName(id)
	for _, hint := range []struct{ fragment, capability string }{
		{"embed", CapabilityEmbeddings},
		{"rerank", CapabilityRerank},
		{"whisper", CapabilityTranscription},
		{"transcribe", CapabilityTranscription},
		{"tts", CapabilitySpeech},
		{"dall-e", CapabilityImages},
		{"gpt-image", CapabilityImages},
	} {
		if strings.Contains(name, hint.fragment) {
			return hint.capability
		}
	}
	return ""
}
