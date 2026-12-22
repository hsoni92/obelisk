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
