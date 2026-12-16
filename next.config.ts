import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["@prisma/client"],
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "no-referrer" },
          // Restrict embedding and base URLs without interfering with Next
          // hydration. A script policy needs a separately tested nonce rollout.
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'; object-src 'none'; base-uri 'self'" },
        ],
      },
      ...["/invite/:path*", "/login/:path*", "/link/:path*", "/api/v1/files/:path*"].map((source) => ({
        source,
        headers: [{ key: "Cache-Control", value: "private, no-store" }],
      })),
    ];
  },
  experimental: {
    // Document/OCR uploads flow through server actions; the default 1 MB body
    // cap rejects real contracts and scans. Match the 15 MB ceiling the
    // external proof-upload path already enforces (link/[token]/actions.ts).
    serverActions: {
      bodySizeLimit: "15mb",
    },
  },
};

export default nextConfig;
