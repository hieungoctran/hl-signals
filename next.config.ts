import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Dev server only allows localhost by default; also allow 127.0.0.1 and LAN IPs
  // (e.g. opening the site from a phone on the same Wi-Fi).
  allowedDevOrigins: ["127.0.0.1", "192.168.*.*", "10.*.*.*"],
  cacheComponents: true,
  // The dashboard moved under /app when the landing page took over "/".
  async redirects() {
    return [
      { source: "/stocks", destination: "/app/stocks", permanent: true },
      { source: "/traders", destination: "/app/traders", permanent: true },
      { source: "/coin/:coin", destination: "/app/coin/:coin", permanent: true },
      { source: "/trader/:address", destination: "/app/trader/:address", permanent: true },
    ];
  },
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
