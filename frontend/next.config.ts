import type { NextConfig } from "next";

// Set at build time on Hostinger; keep requests on the frontend origin.
const apiBaseURL = (process.env.API_BASE_URL || "http://localhost:8080").replace(/\/+$/, "");

const nextConfig: NextConfig = {
  async rewrites() {
    return [
      {
        source: "/api/:path*",
        destination: `${apiBaseURL}/api/:path*`,
      },
    ];
  },
};

export default nextConfig;
