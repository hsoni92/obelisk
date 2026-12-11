# OpenRouter gateway

## Enable

1. Admin UI → **Exposure** → **OpenRouter gateway**.
2. **Generate gateway token**, add one or more OpenRouter API keys (labels). Each key is validated via OpenRouter `GET /api/v1/key`; **duplicate keys are rejected** (stored fingerprint + upstream label / key tail in `obelisk.yaml`).
3. Turn **Enable gateway** on.
4. Point clients at `{origin}/openrouter/api/v1` with the gateway bearer token.

Direct controller port (cluster): `http://<host>:8081/api/v1`.

Local `make dev-api` uses **:18081** by default (`OBELISK_GATEWAY_LISTEN` / `GATEWAY_LISTEN` in Makefile) so it does not clash with other services on host :8081.

## Limit a key to specific models

Each access key can carry a **model allowlist**. Set it in the admin UI when creating a key, or later via the **Allowed models** button on the key row.

- **Empty means all models.** A key with no selection behaves exactly as before.
- Hidden models are removed from `GET /api/v1/models` for that key, so clients never see them.
- Requests naming a hidden model (`model`, or any entry in a `models` fallback list) are refused with `403` before reaching OpenRouter. `GET /api/v1/models/{id}/endpoints` for a hidden model returns `404`, the same as an unknown model.
- Matching is exact. Allowing `openai/gpt-4o` does not allow `openai/gpt-4o:online`; allow the variant explicitly.
- Model ids come from OpenRouter's public catalog (cached for 10 minutes by the controller). The catalog request sends no account keys.
- The stored allowlist lives in `openrouter.credentials.json` next to `obelisk.yaml`, as `allowed_models` on each access key.

## SDK example

```python
from openai import OpenAI

client = OpenAI(
    base_url="https://<vps>/openrouter/api/v1",
    api_key="<gateway_token>",
)
```

## Operations

- **Rotate token:** generates a new gateway token; update all clients.
- **Test:** admin **Test GET /models** hits `127.0.0.1:8081` on the controller host.
- Credentials file: `openrouter.credentials.json` beside `obelisk.yaml` (mode 0600).

## Kong

Route ` /openrouter` → controller `:8081` with `strip_path: true` in `kong-dbless.yaml`.