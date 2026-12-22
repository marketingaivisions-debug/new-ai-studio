import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The preview builder (lib/preview/build.ts) runs esbuild's own program, so it stays a normal package
  serverExternalPackages: ['esbuild'],
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'www.google.com',
      },
    ],
  },
};

export default nextConfig;
