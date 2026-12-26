import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The preview builder (lib/preview/build.ts) runs esbuild's own program, so it stays a normal package
  serverExternalPackages: ['esbuild'],
  // The previews' styling script: its name changes with its version, so browsers may keep it for a day
  headers: async () => [{ source: '/preview-tools/:path*', headers: [{ key: 'Cache-Control', value: 'public, max-age=86400' }] }],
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
