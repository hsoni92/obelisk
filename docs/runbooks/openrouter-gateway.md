# Model Gateway (formerly LLM / OpenRouter gateway)

One OpenAI-style API over every configured provider. The contract is in
[model_gateway.md](../designs/model_gateway.md).

## Endpoints

Base URL `{origin}/ai/v1`; `/v1`, `/llm/v1` and `/openrouter/api/v1` also work. `model` is a route name or a provider's model id.

| Capability | Endpoint |
|---|---|
| Chat | `/chat/completions`, `/completions`, `/responses`, `/messages` |
| Embeddings | `/embeddings` |
| Images | `/images/generations` |
| Speech | `/audio/speech` |
| Transcription | `/audio/transcriptions` (JSON or file upload) |
| Video | `/videos`, `/videos/{id}`, `/videos/{id}/content` |
| Rerank | `/rerank` |
| Decisions | `/decisions` |
| Batches | `/batches`, `/batches/{id}`, `/results`, `/cancel` |

```bash
curl https://<vps>/ai/v1/decisions -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
  -d '{"model":"triage","state":"My card was charged twice.","questions":{"billing":{"type":"noul","instructions":"Is this about billing?"}}}'
```

- `GET /models` lists routes and every provider's models with a `capability`; filter with `?capability=decisions`.
- Errors are `{"error":{"message","type","code"}}`. A provider's own error body is passed through.
- A direct model id goes only to providers that list it.
- Video and batch ids are gateway ids. Only the access key that created a job can read it, and it stays on the provider that runs it. Jobs can't be listed. The signing secret is `model-gateway-jobs.key` in the credentials directory; deleting it invalidates outstanding ids.
- Bodies are limited to 100 MB. File uploads (multipart) are accepted only on `/audio/transcriptions` and `/videos`.
- A batch counts as the capability of the endpoint it runs. Model-restricted keys can't name an external batch input (`input`, `input_file_id`).
- `/responses` and `/messages` work only on providers that support them. There is no files API, and OpenAI-style file-based batches aren't translated.

## Enable

1. Admin UI → **Exposure** → **Model Gateway**.
2. Create an **access key**, then add one or more **providers**:
   - **OpenRouter** — key validated via `GET /api/v1/key`.
   - **OpenAI-compatible** (OpenAI, Groq, Together, Fireworks, DeepSeek, vLLM, Ollama, Azure…) — needs a **Base URL** such as `https://api.openai.com/v1`; the key is stored but not validated upstream.
   - **Duplicate keys are rejected** (stored fingerprint in `obelisk.yaml`).
3. Turn **Enable gateway** on.
   - To rename a provider or replace its key, use the pencil on its row. Routes and access keys keep working. The URL can't be changed; add a new provider instead.
4. Point clients at `{origin}/ai/v1` (OpenAI `base_url`) with the access key as `api_key`. The bare `{origin}/v1`, the older `{origin}/llm/v1`, `{origin}/openrouter/api/v1` and the controller's `/api/v1/*` also work.

A request whose `model` is not a route name goes to `alias/model`'s provider, or for a plain id is round-robined across the enabled providers that list it (all of them if none is known to). Providers in `obelisk.yaml` are `openrouter_gateway.accounts[]` with optional `kind` (`openrouter` | `openai_compat`) and `base_url`; existing accounts default to OpenRouter.

## Routes

A route is a model name you define (e.g. `free-chat`) with one **capability** and ordered fallback tiers of `provider + model` targets. It only serves that capability's endpoint. Create one in **Model Gateway → Routes → Add route**, then send `"model": "free-chat"`.

- **Embeddings** routes must use the same model on every target, because vectors from different models aren't comparable.
- **Speech** targets can set a `voice` that replaces the requested one.
- **Images, speech and transcription** move on only after a clear rejection (401, 402, 429, or a connection that was never made), never after a timeout or 5xx that might already have billed. **Video and batches** choose a target at submission and stay there.
- A route also moves on from a 400 that says the model or parameter is unsupported. No setting is ever silently dropped.

```yaml
openrouter_gateway:
  routes:
    - name: free-chat
      tiers:
        - strategy: round_robin        # or priority (listed order)
          targets:
            - {account_id: or-1, model: openrouter/free}
            - {account_id: or-2, model: openrouter/free}
        - strategy: priority
          targets:
            - {account_id: or-3, model: llama-3.3-70b-versatile}
```

- **Order:** ready targets are tried tier by tier. Targets that are cooling down go last, so they are only tried when nothing else is left. Disabled or removed providers are skipped.
- **Retried:** 401, 402, 404, 408, 413, 429, 500, 502, 503, 504 and transport errors. Other 4xx errors are returned to the client. Each target is tried at most once, and no new attempt starts after 2 minutes. Nothing is retried once a response is being returned.
- **Cooldown scope:** in a route, 429, 5xx and timeouts cool only that provider and model; 401, 402 and network errors cool the whole provider. 404 and 413 don't cool anything.
- **Compatibility is yours to ensure:** the gateway doesn't know which targets support tools, images, embeddings or a given context size. A 400 is not retried.
- **Duplicate work:** a retry after a timeout can run (and bill) a request twice.
- **Paid models** are used only if you add them as targets.
- **Response headers:** `X-Obelisk-Route`, `X-Obelisk-Target` (`providerId/model`) and `X-Obelisk-Attempts`. The **Recent calls** dialog shows every attempt.
- **Names:** letters, digits, `.`, `_`, `:`, `-`; no `/`. A new route can't differ from an existing one only in case or `. _ : -`. A route shadows a direct model of the same name. Provider labels are also restricted (letters, digits, `.`, `_`, `-`) and can't reuse another provider's label or alias; access key names must be unique (case-insensitive).
- A route request can't include a `models` fallback list (`400`).

### Routes and access keys

Allowing a route on a restricted key grants **all of its targets**; the targets don't need to be in the allowlist. Saving a route that would give a restricted key new targets asks for confirmation first. `GET /models` lists the routes a key may use ahead of the upstream models.

Deleting a route leaves its name in key allowlists; it is then treated as a direct model id.

## Failover and cooldown

An attempt on **401, 402, 429, 500, 502, 503, 504** or a transport error moves on to the next provider (each provider is tried at most once per request, streaming included because no bytes are sent yet). A failing provider is then skipped for a cooldown: `Retry-After` (max 10 min, default 30 s) on 429, 60 s on 401/402, 10 s on 5xx/network. If every provider is cooling, they are tried anyway.

## Activity (last 1h, 6h or 24h)

The **Activity** pane on the Exposure page is one table, so it stays the same size however many providers you add.

- **View by** Route, Provider or Model regroups the chart, table and recent calls together. The choice and time range are remembered in the browser.
- Opening a row focuses the pane on it and shows its breakdown: a route's targets by tier, a provider's models, or a model's providers. In the route view, a target's share is its share of answered requests.
- Rows with problems sort first; rows with no traffic collapse into one line. A banner names any provider that is unhealthy or cooling down.
- **Requests served** (totals and routes) counts what clients saw, so a failover that succeeded is not a failure. **Success** (providers and models) counts every upstream attempt. 4xx client errors don't count against provider health.
- Per-model rows are keyed by the **requested** model, with the models that actually **answered** nested under it (so a router like `openrouter/free` breaks down into the real models; dated snapshots of the requested id are not listed separately). Failed calls have no answering model and count only on the requested row.
- Data comes from `GET /api/v1/openrouter/metrics?window=1|6|24` (admin API).
- Aggregated in memory in 5-minute buckets and appended to hourly JSONL files in `<credentials dir>/llm-metrics/` (about 100–200 bytes per call, files older than 24h are deleted, window is rebuilt on restart). No prompt content is stored. Calls recorded before retries were tracked count each attempt as a request until they age out.
- Latency percentiles are histogram-approximate (upper bucket bound). Token counts are read from the upstream `usage` field (including the final SSE chunk); they are zero when the provider does not report usage for streams.
- Health: **unhealthy** ≥5% provider-side errors, **degraded** ≥1% errors or p95 ≥15 s. Routes are judged on failed requests, not failed attempts.

Direct controller port (cluster): `http://<host>:8081/api/v1`.

Local `make dev-api` uses **:18081** by default (`OBELISK_GATEWAY_LISTEN` / `GATEWAY_LISTEN` in Makefile) so it does not clash with other services on host :8081.

`next dev` has no Kong, so `web/admin/next.config.ts` forwards `/ai`, `/llm`, `/openrouter` and `/v1` to the gateway: `http://localhost:3080/ai/v1` works locally. Set `OBELISK_GATEWAY_URL` if the gateway is not on `http://127.0.0.1:18081`.

## Limit a key to specific models

Delete a key with the trash icon on its row. It stops working immediately and can't be restored; switch it off instead to pause it. Deleting the only key stops the gateway until you add another. Mail and MCP keys work the same way.

A key can also be limited by **capability** (for example decisions only). For model-restricted keys, request fields that can name other models (`plugins`, hosted tools, `fallbacks`, `preset`, batch request bodies) are refused.

Each access key can carry a **model allowlist**. Set it in the admin UI when creating a key, or later via the **Allowed models** button on the key row.

- **Empty means all models.** A key with no selection behaves exactly as before.
- Hidden models are removed from `GET /api/v1/models` for that key, so clients never see them.
- Requests naming a hidden model (`model`, or any entry in a `models` fallback list) are refused with `403` before reaching OpenRouter. `GET /api/v1/models/{id}/endpoints` for a hidden model returns `404`, the same as an unknown model.
- Matching is exact. Allowing `openai/gpt-4o` does not allow `openai/gpt-4o:online`; allow the variant explicitly.
- For restricted keys, request bodies must spell `model` / `models` in lowercase (`400` otherwise), and are re-encoded before forwarding.
- The picker groups models by configured provider, listed with that provider's own key (`GET /api/v1/openrouter/catalog`, cached for 1 minute by the controller). A provider whose list fails shows the error in its group header.
- Each row shows what the provider reports: price in USD per 1M tokens (input / output), free or plan tier, remaining allowance, context size, max output, vision and tool support. Providers that report less show less. The route editor's model list shows the same figures.
- A model served by several providers is ticked per provider. Every model is listed as `alias/model`, one entry per provider; calls go to that provider only. The alias is shown as **Model prefix** in the provider's details. Ticking a route instead pools providers.
- A plain id saved earlier still means any provider (shown as "allowed on any provider"); untick it and tick the providers you want. See [model_gateway.md](../designs/model_gateway.md#choosing-a-provider-modelalias).
- In the picker, sections collapse one at a time or all at once, and **Selected** shows only what the key allows. Rows unticked there stay until you switch back to **All**.
- The stored allowlist lives in `openrouter.credentials.json` next to `obelisk.yaml`, as `allowed_models` on each access key.

## SDK example

```python
from openai import OpenAI

client = OpenAI(
    base_url="https://<vps>/ai/v1",
    api_key="<gateway_token>",
)
```

## Operations

- **Rotate token:** generates a new gateway token; update all clients.
- **Test:** admin **Test GET /models** hits `127.0.0.1:8081` on the controller host.
- Credentials file: `openrouter.credentials.json` beside `obelisk.yaml` (mode 0600).

## Kong

Routes `/ai`, `/llm` and `/openrouter` → controller `:8081` with `strip_path: true`, plus `/v1` with `strip_path: false`, in `kong-dbless.yaml`. Request and response buffering are off on those routes so SSE tool-call streams reach coding clients incrementally; the service keeps 10-minute read/write timeouts.