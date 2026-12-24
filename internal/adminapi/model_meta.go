package adminapi

import (
	"encoding/json"
	"errors"
	"strconv"
	"strings"

	"github.com/hsoni92/obelisk/pkg/obelisk"
)

// parseModelList reads an OpenAI-style {"data": [...]} listing, a Cloudflare Workers AI
// {"result": [...]} listing, or a bare array. There is no standard for the metadata, so
// items are read field by field and all of it is optional.
func parseModelList(body []byte) ([]catalogModel, error) {
	var doc struct {
		Data   []map[string]any `json:"data"`
		Result []map[string]any `json:"result"`
	}
	var err error
	if strings.HasPrefix(strings.TrimSpace(string(body)), "[") {
		err = json.Unmarshal(body, &doc.Data)
	} else {
		err = json.Unmarshal(body, &doc)
	}
	if err != nil {
		return nil, errors.New("not an OpenAI-compatible /models response")
	}
	items := doc.Data
	cloudflare := false
	if len(items) == 0 && len(doc.Result) > 0 {
		items = doc.Result
		cloudflare = true
	}
	out := make([]catalogModel, 0, len(items))
	seen := make(map[string]bool, len(items))
	for _, item := range items {
		var m catalogModel
		if cloudflare {
			m = parseCloudflareModel(item)
		} else {
			m = parseModel(item)
		}
		if m.ID != "" && !seen[m.ID] {
			seen[m.ID] = true
			out = append(out, m)
		}
	}
	return out, nil
}

// parseCloudflareModel maps a Cloudflare Workers AI /ai/models/search entry into catalogModel.
// Cloudflare uses "name" (e.g. "@cf/meta/llama-3.1-8b-instruct") as the model identifier,
// "task" for capability metadata, and "properties" (array of {property_id, value} or map).
func parseCloudflareModel(item map[string]any) catalogModel {
	str := func(v any) string { s, _ := v.(string); return strings.TrimSpace(s) }
	object := func(v any) map[string]any { o, _ := v.(map[string]any); return o }
	number := func(v any) (float64, bool) {
		switch n := v.(type) {
		case float64:
			return n, true
		case string:
			f, err := strconv.ParseFloat(n, 64)
			return f, err == nil
		}
		return 0, false
	}

	id := str(item["name"])
	if id == "" {
		id = str(item["id"])
	}
	m := catalogModel{
		ID:      id,
		Name:    id,
		OwnedBy: "cloudflare",
	}
	if v, _, ok := strings.Cut(id, "/"); ok && v != "" {
		// e.g. "@cf/meta/llama-3.1-8b-instruct" -> "meta"
		rest := strings.TrimPrefix(id, v+"/")
		if owner, _, ok2 := strings.Cut(rest, "/"); ok2 && owner != "" {
			m.OwnedBy = owner
		}
	}

	// Properties may be a map or a list of {"property_id": ..., "value": ...}.
	props := object(item["properties"])
	if props == nil {
		if list, ok := item["properties"].([]any); ok {
			props = make(map[string]any, len(list))
			for _, e := range list {
				o := object(e)
				if k := str(o["property_id"]); k != "" {
					props[k] = o["value"]
				}
			}
		}
	}
	if n, ok := number(props["context_window"]); ok && n > 0 {
		m.ContextLength = int64(n)
	} else if n, ok := number(props["context_length"]); ok && n > 0 {
		m.ContextLength = int64(n)
	}
	if n, ok := number(props["max_output"]); ok && n > 0 {
		m.MaxOutput = int64(n)
	} else if n, ok := number(props["max_output_tokens"]); ok && n > 0 {
		m.MaxOutput = int64(n)
	}
	if props["vision"] == true || str(props["vision"]) == "true" {
		m.Vision = true
	}
	if prices, ok := props["price"].([]any); ok {
		for _, p := range prices {
			po := object(p)
			unit := strings.ToLower(str(po["unit"]))
			if n, ok := number(po["price"]); ok && n >= 0 {
				if strings.Contains(unit, "input") {
					v := n
					m.InputPrice = &v
				} else if strings.Contains(unit, "output") {
					v := n
					m.OutputPrice = &v
				}
			}
		}
	}

	desc := strings.ToLower(str(item["description"]))
	hasOutputCost := m.OutputPrice != nil && *m.OutputPrice > 0
	isDecision := strings.Contains(strings.ToLower(id), "decision") ||
		(strings.Contains(desc, "decision") && !hasOutputCost)

	task := object(item["task"])
	taskName := strings.ToLower(str(task["name"]))
	switch {
	case isDecision:
		m.Capability = obelisk.CapabilityDecisions
	case taskName == "text generation" || taskName == "image-to-text":
		m.Capability = obelisk.CapabilityChat
	case taskName == "text embeddings" || taskName == "multimodal embeddings":
		m.Capability = obelisk.CapabilityEmbeddings
	case taskName == "text-to-image":
		m.Capability = obelisk.CapabilityImages
	case taskName == "automatic speech recognition":
		m.Capability = obelisk.CapabilityTranscription
	case taskName == "text-to-speech":
		m.Capability = obelisk.CapabilitySpeech
	default:
		// e.g. @cf/baai/bge-reranker-base is listed under Text Classification by Cloudflare.
		m.Capability = obelisk.InferCapability(m.ID, nil)
	}
	return m
}

// parseModel understands the OpenRouter shape and the common variations of it.
func parseModel(item map[string]any) catalogModel {
	str := func(v any) string { s, _ := v.(string); return strings.TrimSpace(s) }
	object := func(v any) map[string]any { o, _ := v.(map[string]any); return o }
	number := func(v any) (float64, bool) {
		switch n := v.(type) {
		case float64:
			return n, true
		case string:
			f, err := strconv.ParseFloat(n, 64)
			return f, err == nil
		}
		return 0, false
	}
	count := func(values ...any) int64 {
		for _, v := range values {
			if n, ok := number(v); ok && n > 0 {
				return int64(n)
			}
		}
		return 0
	}
	has := func(v any, want string) bool {
		list, _ := v.([]any)
		for _, e := range list {
			if str(e) == want {
				return true
			}
		}
		return false
	}

	m := catalogModel{ID: str(item["id"]), Name: str(item["name"]), OwnedBy: str(item["owned_by"])}
	if m.Name == "" {
		m.Name = str(item["display_name"])
	}
	if m.Name == "" {
		m.Name = m.ID
	}
	top := object(item["top_provider"])
	m.ContextLength = count(item["context_length"], item["context_window"], item["max_context_length"])
	m.MaxOutput = count(item["max_output_tokens"], item["max_completion_tokens"], top["max_completion_tokens"])

	// OpenRouter prices per token under prompt/completion; others per million under
	// input/output. A negative price means "varies" (router models).
	pricing := object(item["pricing"])
	price := func(perToken, perMillion string) *float64 {
		n, ok := number(pricing[perToken])
		if ok {
			n *= 1e6
		} else {
			n, ok = number(pricing[perMillion])
		}
		if !ok || n < 0 {
			return nil
		}
		return &n
	}
	m.InputPrice = price("prompt", "input")
	m.OutputPrice = price("completion", "output")

	m.Access = str(item["access"])
	m.Free = m.Access == "free" ||
		(m.InputPrice != nil && m.OutputPrice != nil && *m.InputPrice == 0 && *m.OutputPrice == 0)
	architecture := object(item["architecture"])
	var outputs []string
	list, _ := architecture["output_modalities"].([]any)
	for _, o := range list {
		outputs = append(outputs, str(o))
	}
	m.Capability = obelisk.InferCapability(m.ID, outputs)
	m.Vision = item["vision"] == true || has(architecture["input_modalities"], "image")
	m.Tools = has(item["supported_parameters"], "tools")

	ration := object(item["ration"])
	if remaining, ok := number(ration["remainingUsd"]); ok {
		weekly, _ := number(ration["usdPerWeek"])
		m.Quota = &modelQuota{
			WeeklyUSD: weekly, RemainingUSD: remaining,
			TokensLeft: count(ration["approxTokensLeft"]), ResetsAt: str(ration["resetsAt"]),
		}
	}
	return m
}
