// next.config.ts
// Deployment trigger: 2026-12-21.
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
    allowedDevOrigins: ["*.trycloudflare.com"],
    devIndicators: false,
    outputFileTracingIncludes: {
        "/api/orcamentos": ["./lib/orcamentos/assets/**/*"],
    }
};

export default nextConfig;