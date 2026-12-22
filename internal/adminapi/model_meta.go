package adminapi

import (
	"encoding/json"
	"errors"
	"strconv"
	"strings"

	"github.com/hsoni92/obelisk/pkg/obelisk"
)

// parseModelList reads an OpenAI-style {"data": [...]} listing, or a bare array. There is no
// standard for the metadata, so items are read field by field and all of it is optional.
func parseModelList(body []byte) ([]catalogModel, error) {
	var doc struct {
		Data []map[string]any `json:"data"`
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
	out := make([]catalogModel, 0, len(doc.Data))
	seen := make(map[string]bool, len(doc.Data))
	for _, item := range doc.Data {
		if m := parseModel(item); m.ID != "" && !seen[m.ID] {
			seen[m.ID] = true
			out = append(out, m)
		}
	}
	return out, nil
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
