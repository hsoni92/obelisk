# Secrets Vault — OpenBao-Compatible HTTP Surfaces

* **Date:** 2026-12-23
* **Status:** Implemented (v1 KV v2 shim + token lookup + admin UI docs)
* **Reference:** [OpenBao Docs](https://openbao.org/docs/)

## Problem

External services, CI runners, and k3s clusters cannot assume the `obelisk` binary is installed on the consumer machine. Every integration surface must work **purely over HTTP/TLS or tailnet** using standard protocols and tools that already exist in the ecosystem.

## Design

Alongside Obelisk's native `/v1/projects/{project}/environments/{env}/...` routes, the vault HTTP server exposes a lightweight **OpenBao KV v2 compatibility shim** and **token introspection endpoints**.

### Authentication

Both header conventions are accepted on all external vault endpoints:

* `Authorization: Bearer <obk_vault_token>`
* `X-Vault-Token: <obk_vault_token>`

### Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/v1/projects/{project}/environments/{env}/env` | Export all secrets as `.env` (`text/plain`). Add `?format=json` for a flat JSON map. |
| `GET` | `/v1/secret/data/{project}/{env}` | KV v2 read of all secrets in an environment (`data.data` map). Ideal for ESO `dataFrom.extract`. |
| `GET` | `/v1/secret/data/{project}/{env}/{name}` | KV v2 read of a single secret (`data.data.value` + `data.metadata`). |
| `POST`/`PUT` | `/v1/secret/data/{project}/{env}/{name}` | KV v2 write (accepts `{ "data": { "value": "..." } }` or `{ "value": "..." }`). |
| `DELETE` | `/v1/secret/data/{project}/{env}/{name}` | Delete a single secret. |
| `GET` | `/v1/secret/metadata/{project}/{env}` (or trailing `/`, `?list=true`) | List secret key names (`data.keys`). |
| `GET` | `/v1/auth/token/lookup-self` | Token metadata lookup for ESO / Vault SDK compatibility. |
| `POST` | `/v1/auth/token/renew-self` | Token renew stub (returns current token metadata). |

### Borrowed vs. Intentionally Skipped from OpenBao

* **Borrowed:** KV v2 response envelope, `X-Vault-Token` header, `auth/token/lookup-self` & `renew-self`, flat JSON export, copy-paste ESO/k3s integration docs in the admin UI.
* **Skipped:** Integrated Raft/HA clustering, Shamir seal/unseal (Obelisk already uses blueprint passphrase unlock + `vault.snap.enc` mirror), full dynamic PKI/SSH/DB secret engines.
* **Next planned slices:** `secret_versions` history table, `auth/kubernetes/login` (ServiceAccount JWT exchange), `auth/approle/login` with response wrapping, signed change webhooks.

## k3s / External Secrets Operator (ESO)

```yaml
apiVersion: external-secrets.io/v1beta1
kind: ClusterSecretStore
metadata:
  name: obelisk-vault
spec:
  provider:
    vault:
      server: "https://<your-obelisk-vault-url>"
      path: "secret"
      version: "v2"
      auth:
        tokenSecretRef:
          name: obelisk-vault-token
          namespace: external-secrets
          key: token
```

```yaml
apiVersion: external-secrets.io/v1beta1
kind: ExternalSecret
metadata:
  name: my-app-env
  namespace: default
spec:
  refreshInterval: 1m
  secretStoreRef:
    name: obelisk-vault
    kind: ClusterSecretStore
  target:
    name: my-app-env
  dataFrom:
    - extract:
        key: "<project>/<env>"
```
