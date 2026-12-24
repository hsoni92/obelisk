import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV === "development";
const llmGatewayURL = process.env.OBELISK_GATEWAY_URL ?? "http://127.0.0.1:18081";

const nextConfig: NextConfig = {
  output: "standalone",
  // Completions routinely outlast the dev proxy's 30s default.
  experimental: isDev ? { proxyTimeout: 600_000 } : undefined,
  // Gzip in the dev proxy would buffer streamed (SSE) completions.
  compress: !isDev,
  // Kong routes these prefixes to the gateway in a deployed appliance; `next dev` has no Kong.
  async rewrites() {
    if (!isDev) return [];
    return [
      ...["ai", "llm", "openrouter"].map((prefix) => ({
        source: `/${prefix}/:path*`,
        destination: `${llmGatewayURL}/:path*`,
      })),
      // The gateway also accepts the bare /v1 alias; dev has no Kong to forward it.
      { source: "/v1/:path*", destination: `${llmGatewayURL}/v1/:path*` },
    ];
  },
  async headers() {
    return [
      {
        source: "/sw.js",
        headers: [{ key: "Cache-Control", value: "no-cache, no-store, must-revalidate" }],
      },
    ];
  },
};

export default nextConfig;
