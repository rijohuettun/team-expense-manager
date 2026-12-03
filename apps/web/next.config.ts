import type { NextConfig } from "next";

const apiUrl = process.env.API_INTERNAL_URL ?? "http://127.0.0.1:4000";

const config: NextConfig = {
  output: "standalone",
  // The shared package ships TypeScript source.
  transpilePackages: ["@tem/shared"],
  poweredByHeader: false,
  // The browser only ever talks to this origin; /api/* is proxied to the Fastify service,
  // so the session cookie stays first-party and no CORS setup is needed.
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${apiUrl}/:path*` }];
  },
};

export default config;
