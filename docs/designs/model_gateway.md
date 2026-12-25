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

## Choosing a provider: `alias/model`

Each provider has an **alias**: a slug of its label, set when it is added and kept across renames
(`accounts[].alias`). New or changed labels are limited to 40 letters, digits, `.`, `_` and `-`
(starting and ending with a letter or digit), so a new provider's alias is its lowercased label. A
label can't match another provider's label or alias, ignoring case. Older labels are accepted
until renamed. `alias/model` goes to that provider only, with no failover, and the provider
receives `model` verbatim, even when it contains `/` or `@` (`cloudflare/@cf/meta/llama-3.1-8b-instruct`).
Only the first segment is checked, and it counts only when it matches a configured alias; otherwise
the whole string is a plain model id (`anthropic/claude-sonnet-4`). A provider alias therefore
shadows any model-id vendor prefix equal to it. A plain id still means any provider that lists it.

`GET /models` for a model listed by several providers:

| Key | Listed as |
|---|---|
| Unrestricted | one `alias/model` per provider |
| Allows the plain id | `model` |
| Allows `alias/model` entries | those entries |

A model listed by one provider stays `model` unless the key only allows its qualified name.
Allowing `model` also allows every `alias/model`; allowing `alias/model` does not allow `model`.
A route's name grants the route only: a model sharing it is listed and allowed as `alias/model`.
`alias/` names can't be used in a `models` fallback list, nor can a qualified request carry one.
Pooling two providers is what routes are for.

Deleting a provider leaves its entries in key allowlists (removing them could empty a list, which
means "all models"). A later provider with the same alias is covered by them.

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
