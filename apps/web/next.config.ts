import type { NextConfig } from "next";

const apiUrl = process.env.API_INTERNAL_URL ?? "http://127.0.0.1:4000";

const config: NextConfig = {
  output: "standalone",
  // The shared package ships TypeScript source.
  transpilePackages: ["@tem/shared"],
  poweredByHeader: false,
  // Never ship source maps to browsers.
  productionBrowserSourceMaps: false,
  // Security headers for pages and static files. /api answers carry the API's own headers.
  async headers() {
    return [
      {
        source: "/((?!api/).*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
          // Internal company app: keep it out of search engines.
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
          // Camera for receipt photos; nothing else.
          { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()" },
        ],
      },
    ];
  },
  // The browser only ever talks to this origin; /api/* is proxied to the Fastify service,
  // so the session cookie stays first-party and no CORS setup is needed.
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${apiUrl}/:path*` }];
  },
};

export default config;
