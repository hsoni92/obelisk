package adminapi

import "testing"

func TestParseModelListReadsProviderMetadata(t *testing.T) {
	// The first item is OpenRouter's shape, the second DL-New's; the rest are edge cases.
	models, err := parseModelList([]byte(`{"data":[
		{"id":"o/paid","context_length":200000,"pricing":{"prompt":"0.000002","completion":"0.00001"},
		 "top_provider":{"max_completion_tokens":8192},"architecture":{"input_modalities":["text","image"]},
		 "supported_parameters":["tools"]},
		{"id":"d/plan","context_window":1048576,"max_output_tokens":65536,"vision":false,"access":"plan",
		 "ration":{"usdPerWeek":0.5,"remainingUsd":0.25,"approxTokensLeft":11000000,"resetsAt":"2026-12-28T00:00:00.000Z"}},
		{"id":"router","pricing":{"prompt":"-1","completion":"-1"},"architecture":"unexpected"},
		{"id":"router"},
		{"id":"t/per-million","pricing":{"input":0,"output":0}}
	]}`))
	if err != nil || len(models) != 4 {
		t.Fatalf("models=%+v err=%v", models, err)
	}
	paid, plan, router, free := models[0], models[1], models[2], models[3]
	if *paid.InputPrice != 2 || *paid.OutputPrice != 10 || paid.MaxOutput != 8192 || !paid.Vision || !paid.Tools || paid.Free {
		t.Errorf("paid=%+v", paid)
	}
	if plan.ContextLength != 1048576 || plan.MaxOutput != 65536 || plan.Access != "plan" || plan.InputPrice != nil ||
		plan.Quota == nil || plan.Quota.RemainingUSD != 0.25 || plan.Quota.TokensLeft != 11000000 {
		t.Errorf("plan=%+v", plan)
	}
	if router.InputPrice != nil || router.Free || !free.Free {
		t.Errorf("router=%+v free=%+v", router, free)
	}
	if bare, err := parseModelList([]byte(`[{"id":"a"}]`)); err != nil || len(bare) != 1 {
		t.Errorf("bare=%+v err=%v", bare, err)
	}
}

func TestParseModelListCloudflare(t *testing.T) {
	body := `{
		"success": true,
		"errors": [],
		"messages": [],
		"result": [
			{
				"id": "uuid-1",
				"name": "@cf/meta/llama-3.1-8b-instruct",
				"task": {"id": "text-generation", "name": "Text Generation"},
				"properties": [
					{"property_id": "context_window", "value": "131072"},
					{"property_id": "max_output_tokens", "value": "4096"}
				]
			},
			{
				"id": "uuid-2",
				"name": "@cf/baai/bge-large-en-v1.5",
				"task": {"id": "text-embeddings", "name": "Text Embeddings"},
				"properties": {"context_length": 512}
			},
			{
				"id": "uuid-3",
				"name": "@cf/cloudflare/clef-2",
				"description": "Clef 2 is Cloudflare's most accurate multimodal decision model.",
				"task": {"id": "c329a1f9-323d-4e91-b2aa-582dd4188d34", "name": "Text Generation"},
				"properties": [
					{"property_id": "context_window", "value": "65536"},
					{"property_id": "vision", "value": "true"},
					{"property_id": "price", "value": [{"unit": "per M input tokens", "price": 0.24, "currency": "USD"}]}
				]
			}
		]
	}`
	models, err := parseModelList([]byte(body))
	if err != nil || len(models) != 3 {
		t.Fatalf("models=%+v err=%v", models, err)
	}
	if models[0].ID != "@cf/meta/llama-3.1-8b-instruct" || models[0].OwnedBy != "meta" ||
		models[0].ContextLength != 131072 || models[0].MaxOutput != 4096 {
		t.Errorf("unexpected llama model: %+v", models[0])
	}
	if models[1].ID != "@cf/baai/bge-large-en-v1.5" || models[1].Capability != "embeddings" || models[1].ContextLength != 512 {
		t.Errorf("unexpected bge model: %+v", models[1])
	}
	if models[2].Capability != "decisions" || !models[2].Vision || models[2].InputPrice == nil || *models[2].InputPrice != 0.24 || models[2].OutputPrice != nil {
		t.Errorf("unexpected clef-2 decision model: %+v", models[2])
	}
}
