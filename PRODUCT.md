# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Indie developers and small teams running shared data infrastructure for multiple projects on one VPS or local Linux machine, optionally connecting local Obelisk nodes to a gateway node for remote reachability.

Their primary job in the console is deploying, inspecting, backing up, and connecting shared data services—plus monitoring node health, GitHub blueprint sync, and peer connectivity—without maintaining per-project databases or ad-hoc Compose stacks.

## Product Purpose

Obelisk is a single-node middleware appliance (platform always on: k3s, Kong, controller, encrypted GitHub blueprint, S3-compatible backups; data services enabled lazily). It concentrates shared Postgres, Redis, RustFS (S3), MySQL, MongoDB, Qdrant, SearXNG, Browserless, and Redpanda on one Linux box while keeping apps hosted elsewhere (Vercel, Railway, or a developer laptop).

Success means an operator can install in minutes, enable only the services they need, connect apps with native endpoints, recover reliably from backups or their encrypted blueprint, and manage peered local nodes through the gateway without idle RAM waste.

## Positioning

- **Lazy data services:** Only enabled services run, avoiding idle RAM burn on small hosts.
- **Encrypted GitHub blueprint:** Durable, diffable, portable configuration tied to the operator's GitHub account rather than trapped in a single disk or backup bucket.
- **Gateway + peer mesh:** A `gateway` node can proxy peer admin consoles and tunnel traffic over yamux/Tailscale to reach `local` Obelisk nodes without exposing databases to the public internet.
- **Single-node simplicity:** Not an app host, CI runner, or multi-node HA cluster—focused middleware without Docker Compose sprawl.

## Operating Context

- Primary interface is the Next.js admin console (`web/admin`), used on desktop browsers and as an installable mobile PWA.
- Companion surfaces include the `obelisk` CLI (bootstrap, status, admin allow-list, lifecycle) and native client endpoints (`postgresql://`, `redis://`, S3 HTTP via Kong, nginx TLS/SNI native edge on port 9443 for VPS).
- Authentication uses GitHub OAuth gated by an allow-list; blueprint decryption uses a passphrase held by the operator.
- Operators inspect and switch between the **Admin console** (main/gateway node) and **Peer console** (proxied local peer nodes).

## Capabilities and Constraints

- **Deployment roles & profiles must stay distinct:**
  - `profile: vps` runs public HTTP via Kong (`9080`) and native TLS/SNI edge (`9443`); Tailscale is skipped.
  - `deployment.role: local` makes Tailscale optional for internet reachability (Cloudflare Tunnel is also optional where configured).
  - `deployment.role: gateway` requires Tailscale for mesh backhaul to local peers.
- **Console identity:** Clear separation between **Admin console** (main/gateway) and **Peer console** (proxied peer node, including peer ID).
- **No fabricated claims:** Do not invent uptime SLAs, benchmarks, pricing, or multi-node HA guarantees.
- **Target host floor:** 4 vCPU, 8 GB RAM, Ubuntu LTS (`linux/amd64` or `linux/arm64`).
- **Existing spec source:** Approved design specs live under `docs/designs/`.

## Brand Commitments

- Name: **Obelisk**
- Logo asset: `web/admin/public/brand/obelisk-logo.svg`
- Console labels: **Admin console** (main/gateway) vs **Peer console** (proxied peer).

## Evidence on Hand

- Product overview & architecture: `README.md`
- Approved specifications: `docs/designs/`
- Runbooks: `docs/runbooks/`
- Admin console source: `web/admin/` (Next.js 16, React 19, Tailwind CSS v4, shadcn/ui, Radix, Framer Motion, Recharts)
- No customer testimonials or marketing benchmarks are present in the repo and must not be fabricated.

## Product Principles

1. **Lazy by default:** Show and start only what the operator enables; make resource state and idle vs active obvious.
2. **Durability is visible:** Always reflect true GitHub blueprint sync health and backup state—never mask a blocking GitHub error as healthy or "new appliance."
3. **Explicit topology:** Operators must always know whether they are viewing the Admin console or a Peer console, and whether a node is `local`, `vps`, or `gateway`.
4. **Native-first ergonomics:** Optimize around copyable native connection strings, clear endpoints, and low-click operational paths.
5. **Safe destructive flows:** Guard restores, disconnects, and state-changing actions clearly.

## Accessibility & Inclusion

- Target WCAG AA contrast across light and dark modes.
- Respect `prefers-reduced-motion` (`MotionConfig reducedMotion="user"` is used in the shell).
- Support both desktop and mobile (PWA-installable) viewports cleanly.
