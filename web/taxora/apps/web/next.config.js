/** @type {import('next').NextConfig} */
module.exports = {
  reactStrictMode: true,
  async rewrites() {
    return [{ source: '/api/backend/:path*', destination: `${process.env.API_URL ?? 'http://localhost:4000'}/api/v1/:path*` }];
  },
};
