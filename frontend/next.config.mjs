/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // the editor API, same-origin so the preview can drive page clips (iframes) frame by frame
  async rewrites() {
    return [{source: "/editor-api/:path*", destination: "http://127.0.0.1:8001/api/editor/:path*"}];
  }
};

export default nextConfig;

