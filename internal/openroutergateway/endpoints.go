package openroutergateway

import (
	"net/http"
	"strings"

	"github.com/hsoni92/obelisk/pkg/obelisk"
)

// retryClass decides how freely a request may be sent to another target.
type retryClass int

const (
	classSync  retryClass = iota // repeating is harmless
	classMedia                   // a repeat after an unclear failure could bill twice
	classJob                     // creates a billable job
)

// endpoint is one call the gateway accepts, relative to the public /v1 base.
type endpoint struct {
	path       string
	capability string
	class      retryClass
	subpaths   bool
}

// inferenceEndpoints are the POST calls that name a model. Anything not listed is refused.
var inferenceEndpoints = []endpoint{
	{path: "/chat/completions", capability: obelisk.CapabilityChat, subpaths: true},
	{path: "/completions", capability: obelisk.CapabilityChat, subpaths: true},
	{path: "/responses", capability: obelisk.CapabilityChat},
	{path: "/messages", capability: obelisk.CapabilityChat},
	{path: "/embeddings", capability: obelisk.CapabilityEmbeddings, subpaths: true},
	{path: "/rerank", capability: obelisk.CapabilityRerank},
	{path: "/decisions", capability: obelisk.CapabilityDecisions},
	{path: "/images/generations", capability: obelisk.CapabilityImages, class: classMedia},
	{path: "/images", capability: obelisk.CapabilityImages, class: classMedia},
	{path: "/audio/speech", capability: obelisk.CapabilitySpeech, class: classMedia},
	{path: "/audio/transcriptions", capability: obelisk.CapabilityTranscription, class: classMedia},
	{path: "/videos", capability: obelisk.CapabilityVideo, class: classJob},
	// The capability of a batch is that of the endpoint it batches.
	{path: "/batches", capability: obelisk.CapabilityChat, class: classJob},
}

// findEndpoint matches a path relative to /v1.
func findEndpoint(rest string) (endpoint, bool) {
	for _, e := range inferenceEndpoints {
		if rest == e.path || (e.subpaths && strings.HasPrefix(rest, e.path+"/")) {
			return e, true
		}
	}
	return endpoint{}, false
}

// upstreamPath is the provider adapter: the gateway speaks one API, and this maps it onto the
// provider's. Bodies are OpenAI-shaped for every kind and are forwarded unchanged.
func upstreamPath(kind, rest string) string {
	openRouter := obelisk.NormalizeProviderKind(kind) == obelisk.ProviderKindOpenRouter
	switch {
	case openRouter && rest == "/images/generations":
		return "/images"
	case !openRouter && rest == "/images":
		return "/images/generations"
	}
	return rest
}

// retryable reports whether a response should move the request to the next target. Routes also
// retry statuses caused by the target the operator picked rather than by the client.
func retryable(class retryClass, routed bool, code int) bool {
	switch code {
	case http.StatusUnauthorized, http.StatusPaymentRequired, http.StatusTooManyRequests:
		return true
	case http.StatusNotFound:
		return routed
	case http.StatusRequestTimeout, http.StatusRequestEntityTooLarge:
		return routed && class == classSync
	case http.StatusInternalServerError, http.StatusBadGateway, http.StatusServiceUnavailable, http.StatusGatewayTimeout:
		return class == classSync
	}
	return false
}
