import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // Allow images from Indian news sites for og:image
  images: {
    remotePatterns: [
      { protocol: 'https', hostname: '*.ndtv.com' },
      { protocol: 'https', hostname: '*.indiatoday.in' },
      { protocol: 'https', hostname: '*.timesofindia.com' },
      { protocol: 'https', hostname: '*.hindustantimes.com' },
      { protocol: 'https', hostname: '*.indianexpress.com' },
    ],
  },
};

export default nextConfig;
