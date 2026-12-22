# Model Gateway

* **Status:** Approved for implementation (2026-12-22)
* **Supersedes:** the routing and API surface of [openrouter-gateway.md](./openrouter-gateway.md)

## Problem

The gateway only forwarded text endpoints, and OpenRouter lists only text models unless asked for
all of them. Decision, image, speech, transcription, video, rerank and embedding models were
unreachable or invisible.

## Contract

One base URL (`{origin}/ai/v1`), one access key, and `model` is either a **route** or a provider's
model id. `/llm/v1` and `/openrouter/api/v1` remain as aliases.

| Capability | Endpoint | Shape |
|---|---|---|
| chat | `POST /chat/completions` (also `/completions`, `/responses`, `/messages`) | OpenAI |
| embeddings | `POST /embeddings` | OpenAI |
| images | `POST /images/generations` | OpenAI |
| speech | `POST /audio/speech` | OpenAI |
| transcription | `POST /audio/transcriptions` (JSON or multipart) | OpenAI |
| video | `POST /videos`, `GET /videos/{id}`, `GET /videos/{id}/content` | OpenAI paths, OpenRouter fields |
| rerank | `POST /rerank` | Cohere style |
| decisions | `POST /decisions` | OpenRouter |
| batches | `POST /batches`, `GET /batches/{id}[/results]`, `POST .../cancel`, `DELETE` | OpenRouter (inline requests) |

`GET /models` returns the union of every provider's models plus routes, each with `capability`;
`?capability=` filters it. Errors are `{"error":{"message","type","code"}}`.

`/responses` and `/messages` are forwarded to providers that support them; chat formats are not
translated into each other.

## Adapters

Request and response fields are forwarded unchanged. A per-provider-kind adapter maps the gateway
path to the upstream path (today only OpenRouter differs: `/images/generations` → `/images`).
Unknown fields pass through; the gateway never drops one to make a call succeed.

## Routes

A route is a name, a capability, ordered tiers and a per-tier strategy. A route only serves its
capability's endpoints.

* **embeddings:** every target must be the same model, since vectors from different models are not
  comparable.
* **speech:** a target may set `voice`, which replaces the request's voice.
* A route moves on when a target rejects the request as unsupported (400 naming an unsupported or
  invalid model or parameter).

## Failover by endpoint class

| Class | Retried on | Never |
|---|---|---|
| sync (chat, embeddings, rerank, decisions) | 401, 402, 429, 5xx, transport errors | other 4xx |
| media (images, speech, transcription) | 401, 402, 429, connection never made | timeouts, 5xx |
| job (video, batches) | 401, 402, 429, connection never made | timeouts, 5xx |

Routes additionally retry 404 (any class), and 408/413 for sync.

## Jobs

Job ids returned to clients are gateway ids: signed, and carrying the provider and the access key
that created the job. Follow-up calls go to that provider only, and another key gets 404. Upstream
URLs in job responses are rewritten to gateway paths. Listing jobs is not offered.

## Access keys

A key may be limited by model/route allowlist and by capability. For restricted keys, any request
field that could name another model (`models`, `plugins`, hosted tools, `fallbacks`, `preset`,
batch request bodies) is refused.

## Limits

Request bodies are capped at 100 MB; multipart is accepted only on `/audio/transcriptions` and
`/videos`. Upstream response headers are awaited for 5 minutes; Kong allows 10.

## Not included

A files API, OpenAI file-based batches, translation between chat formats, and renaming the
internal `openrouter_gateway` config key or admin API paths.
