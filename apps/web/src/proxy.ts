import { NextResponse, type NextRequest } from "next/server";

/**
 * Content-Security-Policy for every page, with a fresh nonce per request: only scripts that Next.js
 * itself put on the page run, so injected markup can't run code even if it got past React's escaping.
 * API answers (/api) carry the API's own, stricter policy.
 */
export function proxy(request: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const dev = process.env.NODE_ENV === "development";
  const https = request.headers.get("x-forwarded-proto") === "https" || request.nextUrl.protocol === "https:";

  // Receipt photos go straight to the R2 bucket and are shown from it, so its host is allowed too.
  const bucket = (() => {
    try {
      const host = process.env.S3_ENDPOINT ? new URL(process.env.S3_ENDPOINT).host : "";
      return host ? ` https://${host} https://*.${host}` : "";
    } catch {
      return "";
    }
  })();

  const csp = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    // React sets some sizes (chart bars) as inline styles; styles can't run code.
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' blob: data:${bucket}`,
    "font-src 'self'",
    `connect-src 'self'${bucket}`,
    "worker-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(https ? ["upgrade-insecure-requests"] : []),
  ].join("; ");

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", csp);
  // Browsers only honour this over https; a year, and for subdomains too.
  if (https) response.headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  return response;
}

export const config = {
  matcher: [
    {
      source: "/((?!api/|_next/static|_next/image|icons/|sw.js|manifest.webmanifest).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
