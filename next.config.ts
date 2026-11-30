// next.config.ts
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
    allowedDevOrigins: ["*.trycloudflare.com"],
    devIndicators: false,
    outputFileTracingIncludes: {
        "/api/orcamentos": ["./lib/orcamentos/assets/**/*"],
    }
};

export default nextConfig;