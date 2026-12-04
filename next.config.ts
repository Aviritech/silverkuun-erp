import type { NextConfig } from "next";

const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Reads the text inside uploaded PDFs for the document search; loaded by Node as-is rather than bundled.
  serverExternalPackages: ["unpdf"],
  experimental: {
    // KYC documents are uploaded through server actions; allow up to the 10 MB file limit plus form overhead.
    serverActions: { bodySizeLimit: "11mb" },
  },
  // Member top ups became Member inflows: old links keep working.
  async redirects() {
    return [
      { source: "/accounts/top-ups", destination: "/accounts/inflows", permanent: true },
      { source: "/administration/top-ups", destination: "/administration/inflows", permanent: true },
    ];
  },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // The sign-up link's token is in the address: never send it on as a referrer, and keep the page out of search.
      {
        source: "/join/:path*",
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
          { key: "Cache-Control", value: "no-store" },
        ],
      },
    ];
  },
};

export default nextConfig;
