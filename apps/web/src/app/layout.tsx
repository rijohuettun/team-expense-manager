import type { Metadata, Viewport } from "next";
import { connection } from "next/server";
import "./globals.css";
import { Providers } from "./providers";

export const metadata: Metadata = {
  title: { default: "Team Expenses", template: "%s · Team Expenses" },
  description: "Project-wise expenses and client payments",
  applicationName: "Team Expenses",
  appleWebApp: { capable: true, title: "Team Expenses", statusBarStyle: "default" },
  icons: { icon: "/icons/icon-192.png", apple: "/icons/apple-touch-icon.png" },
};

export const viewport: Viewport = { themeColor: "#15304f", width: "device-width", initialScale: 1 };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Render per request, so each page gets the Content-Security-Policy nonce from proxy.ts.
  await connection();
  return (
    <html lang="en-IN">
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
