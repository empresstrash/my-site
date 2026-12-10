import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  turbopack: {
    root: process.cwd(),
  },
  serverExternalPackages: ["@livekit/rtc-node", "@livekit/rtc-ffi-bindings"],
  async rewrites() {
    return [
      { source: "/kidpix/img/:path*", destination: "https://kidpix.app/img/:path*" },
      { source: "/kidpix/sndmp3/:path*", destination: "https://kidpix.app/sndmp3/:path*" },
      { source: "/kidpix/static/:path*", destination: "https://kidpix.app/static/:path*" },
    ];
  },
};

export default nextConfig;
